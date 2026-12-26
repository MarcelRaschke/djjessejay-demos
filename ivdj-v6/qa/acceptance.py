#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""Portable evidence tools for iVDJ phases 53, 55 and 56."""
import argparse
import hashlib
import json
import math
import subprocess
import tempfile
import time
from pathlib import Path
from urllib.parse import urlsplit

TASKS = {"navigation", "local_audio", "sequencer", "sync", "collaboration", "stems", "privacy"}
MATRIX = {("NVDA", "Firefox"), ("VoiceOver", "Safari")}


def sha256(file):
    with open(file, "rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def percentile(samples, pct):
    if not samples:
        raise ValueError("Leere Stichprobe")
    return sorted(samples)[math.ceil(len(samples) * pct) - 1]


def validate_screenreader(evidence, commit):
    if evidence.get("commit") != commit:
        raise ValueError("Screenreader-Protokoll gehört nicht zum Prüfcommit")
    sessions = evidence.get("sessions")
    if not isinstance(sessions, list) or len(sessions) != len(MATRIX):
        raise ValueError("Beide realen Screenreader-Sitzungen sind erforderlich")
    actual = set()
    for session in sessions:
        pair = (session.get("screenreader"), session.get("browser"))
        if pair not in MATRIX or pair in actual:
            raise ValueError("Unerwartete/doppelte Screenreader-Browser-Kombination")
        actual.add(pair)
        for field in ("screenreader_version", "browser_version", "os_version", "reviewer", "tested_at", "evidence"):
            if not isinstance(session.get(field), str) or not session[field].strip():
                raise ValueError("Fehlendes Feld: " + field)
        tasks = session.get("tasks")
        if not isinstance(tasks, dict) or set(tasks) != TASKS:
            raise ValueError("Nicht alle Kernaufgaben abgedeckt")
        for key, result in tasks.items():
            if result.get("status") != "pass" or not str(result.get("observed", "")).strip():
                raise ValueError("Kernaufgabe nicht bestätigt: " + key)
        findings = session.get("findings")
        if not isinstance(findings, list):
            raise ValueError("Befundliste fehlt")
        for finding in findings:
            severity = finding.get("severity")
            if severity not in {"blocker", "major", "minor"}:
                raise ValueError("Unbekannter Schweregrad")
            if severity == "blocker" and not (
                finding.get("retested_commit") == commit and
                finding.get("retest_result") == "pass" and finding.get("issue")
            ):
                raise ValueError("Nicht nachgetesteter Blocker")


def package(repo, commit, output):
    resolved = subprocess.check_output(
        ["git", "-C", repo, "rev-parse", "--verify", "--end-of-options", f"{commit}^{{commit}}"], text=True,
    ).strip()
    def build(path):
        env = {"PATH": "/usr/bin:/bin", "TZ": "UTC", "LC_ALL": "C"}
        subprocess.run(
            ["git", "-C", repo, "-c", "core.autocrlf=false", "archive",
             "--format=zip", "-9", "--prefix=ivdj-release/", "-o", path, resolved, "ivdj-v6"],
            check=True, env=env,
        )
    with tempfile.TemporaryDirectory() as scratch:
        first, second = [Path(scratch) / name for name in ("first.zip", "second.zip")]
        build(first)
        build(second)
        digest = sha256(first)
        if digest != sha256(second):
            raise ValueError("ZIP-Builds stimmen nicht überein")
        Path(output).write_bytes(first.read_bytes())
    return {"commit": resolved, "sha256": digest, "releaseSigned": False, "reproducibility": "two-local-builds"}


def local_browser(args):
    from playwright.sync_api import sync_playwright
    target = urlsplit(args.url)
    if target.scheme not in {"http", "https"} or target.hostname not in {"localhost", "127.0.0.1", "::1"}:
        raise ValueError("QA nur auf lokalem iVDJ/Compose-Endpunkt")
    if target.username or target.password:
        raise ValueError("Keine Anmeldedaten in der Prüf-URL")
    with sync_playwright() as p:
        # Ohne Nutzergeste startet sonst kein AudioContext im automatisierten Browser.
        browser = p.chromium.launch(executable_path=args.chromium,
                                    args=["--autoplay-policy=no-user-gesture-required"])
        def new_context(**options):
            context = browser.new_context(service_workers="block", **options)
            def guard(route):
                parsed = urlsplit(route.request.url)
                if parsed.scheme in {"http", "https"} and parsed.netloc != target.netloc:
                    route.abort()
                else:
                    route.continue_()
            context.route("**/*", guard)
            return context
        if args.mode == "underrun-selftest":
            # Gegenprobe zur Underrun-Messung: ein absichtlich ueberlasteter Audio-Thread
            # muss als Underrun sichtbar werden. Nur im Testkontext, nie in der App.
            context = new_context(bypass_csp=True)
            page = context.new_page()
            page.goto(args.url, wait_until="load")
            stats = page.evaluate("""async () => { const c = new AudioContext();
              const src = `registerProcessor('qa-busy', class extends AudioWorkletProcessor {
                process() { const t = Date.now(); while (Date.now() - t < 6) {} return true; } });`;
              await c.audioWorklet.addModule(URL.createObjectURL(new Blob([src], {type: 'text/javascript'})));
              const busy = new AudioWorkletNode(c, 'qa-busy'); const osc = c.createOscillator();
              osc.connect(busy); busy.connect(c.destination); osc.start();
              await new Promise(r => setTimeout(r, 3000)); const s = c.playbackStats; await c.close();
              return s ? {events: s.underrunEvents, durationMs: 1000 * s.underrunDuration} : null }""")
            report = {"underrunsDetected": stats, "pass": bool(stats and stats["events"] > 0)}
        elif args.mode == "axe":
            context = new_context(bypass_csp=True)
            page = context.new_page()
            # Injection is only the external test driver, never a change to app CSP.
            page.goto(args.url, wait_until="load")
            page.evaluate(Path(args.axe_js).read_text())
            results = {}
            view_names = ("overview", "features", "beat", "arch")
            for name in view_names:
                panel = page.locator("#panel-" + name)
                if not panel.is_visible():
                    page.locator(".nav-btn").filter(has_text={
                        "overview": "Übersicht", "features": "Funktionen",
                        "beat": "Beat Architekt", "arch": "Architektur",
                    }[name]).click()
                panel.wait_for(state="visible")
                # The panel is visible while fading in, but contrast is not stable yet.
                # Wait for finite panel transitions; do not disable app styles or
                # require the decorative infinite animations to stop.
                page.wait_for_function("""sel => document.querySelector(sel).getAnimations({subtree:true})
                    .filter(a => a.effect?.getTiming().iterations !== Infinity)
                    .every(a => a.playState !== 'running' && !a.pending)""", arg="#panel-" + name)
                result = page.evaluate(
                    """async () => {const r = await axe.run(document, {
                        runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa']}
                    }); return r.violations.map(v => ({id:v.id, impact:v.impact, nodes:v.nodes.map(n=>n.target)}))}""",
                )
                results[name] = result
            report = {"axeVersion": page.evaluate("axe.version"), "views": results,
                      "screenReaderManuallyTested": False, "pass": not any(results.values())}
        else:
            load_times = []
            errors = []
            for _ in range(args.loads):
                context = new_context()
                page = context.new_page()
                page.on("pageerror", lambda e: errors.append(str(e)))
                started = time.perf_counter()
                page.goto(args.url, wait_until="load")
                page.locator("#panel-overview").wait_for(state="visible")
                load_times.append(round((time.perf_counter() - started) * 1000, 2))
                context.close()
            page = new_context().new_page()
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.goto(args.url, wait_until="load")
            page.locator(".nav-btn").filter(has_text="Beat Architekt").click()
            page.evaluate("""() => {
              window.ivdjQaLeadMs = [];
              const record = recordSchedulingEvent;
              recordSchedulingEvent = function(timestamp) {
                window.ivdjQaLeadMs.push(1000 * (timestamp - getSchedulingTimestamp()));
                return record.apply(this, arguments);
              };
            }""")
            page.locator("#playBtn").click()
            # AudioContext.playbackStats zaehlt Underruns der Audio-Ausgabe des Browsers.
            # In CI ist die Ausgabe ein virtuelles Geraet: gemessen wird die Render-Pipeline
            # bis zur Senke, keine physische Soundkarte.
            stats_js = """() => { const s = audioCtx?.playbackStats; return s ? {
              underrunEvents: s.underrunEvents, underrunDuration: s.underrunDuration,
              totalDuration: s.totalDuration, maximumLatency: s.maximumLatency} : null }"""
            stats_start = page.evaluate(stats_js)
            page.wait_for_timeout(args.seconds * 1000)
            observation = page.evaluate("""() => ({
              lead: window.ivdjQaLeadMs, context: audioCtx?.state, running: isPlaying
            })""")
            stats_end = page.evaluate(stats_js)
            page.locator("#playBtn").click()
            underruns = None
            if stats_start and stats_end:
                underruns = {
                    "events": stats_end["underrunEvents"] - stats_start["underrunEvents"],
                    "durationMs": round(1000 * (stats_end["underrunDuration"] - stats_start["underrunDuration"]), 3),
                    "renderedSeconds": round(stats_end["totalDuration"] - stats_start["totalDuration"], 3),
                    "maximumLatencyMs": round(1000 * stats_end["maximumLatency"], 3),
                    "source": "AudioContext.playbackStats",
                }
            lead = observation["lead"]
            # The initial scheduling event legitimately lands on the current timeline.
            late = [max(0, -ms) for ms in lead[1:]]
            context_pass = observation["running"] and observation["context"] == "running"
            report = {
                "loadSamples": len(load_times), "loadP95Ms": percentile(load_times, .95),
                "loadP99Ms": percentile(load_times, .99), "scheduledSteps": len(lead),
                "schedulerLateP95Ms": percentile(late, .95) if late else None,
                "schedulerLateP99Ms": percentile(late, .99) if late else None,
                "schedulerMissesOver5Ms": sum(ms > 5 for ms in late),
                "audioContextRunning": context_pass, "seconds": args.seconds,
                "pageErrors": errors, "underrunsMeasured": underruns is not None,
                "underruns": underruns, "phase55Accepted": False,
                "pass": bool(context_pass and late and not errors and
                    percentile(load_times, .99) <= args.load_p99_ms and not any(ms > 5 for ms in late) and
                    (underruns["events"] == 0 if underruns else not args.require_underrun_stats)),
            }
        report["browser"] = browser.version
        browser.close()
        return report


def main():
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest="mode", required=True)
    man = sub.add_parser("screenreader")
    man.add_argument("--evidence", required=True, type=Path)
    man.add_argument("--commit", required=True)
    pack = sub.add_parser("package")
    pack.add_argument("--repo", default=".")
    pack.add_argument("--commit", required=True)
    pack.add_argument("--output", required=True)
    for mode in ("axe", "playback-smoke", "underrun-selftest"):
        browser = sub.add_parser(mode)
        browser.add_argument("--url", required=True)
        browser.add_argument("--chromium")
        if mode == "axe":
            browser.add_argument("--axe-js", required=True)
        elif mode == "playback-smoke":
            browser.add_argument("--seconds", type=int, default=10)
            browser.add_argument("--loads", type=int, default=10)
            browser.add_argument("--load-p99-ms", type=int, default=2000)
            browser.add_argument("--require-underrun-stats", action="store_true",
                                 help="Fehlschlag, wenn der Browser keine Underrun-Zaehler liefert")
    args = parser.parse_args()
    if args.mode == "screenreader":
        validate_screenreader(json.loads(args.evidence.read_text()), args.commit)
        result = {"formatAccepted": True, "authenticityVerified": False}
    elif args.mode == "package":
        result = package(args.repo, args.commit, args.output)
    else:
        if args.mode == "playback-smoke" and (
            not 2 <= args.seconds <= 1800 or not 2 <= args.loads <= 200 or args.load_p99_ms <= 0
        ):
            parser.error("Erlaubt: 2–1800 Sekunden, 2–200 Ladungen, positives P99-Budget")
        result = local_browser(args)
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 1 if result.get("pass") is False else 0


if __name__ == "__main__":
    raise SystemExit(main())

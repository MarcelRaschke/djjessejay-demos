#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# Phase 55: Dauerlauf fuer gate/perf.
# Spielt das Standard-Pattern im Browser ueber die gewuenschte Dauer und
# erzeugt gleichzeitig ununterbrochen Proxy- und Relay-Last gegen eine lokale
# Testhalterung. Misst Startzeit, Scheduler-Verspaetung und Underruns der
# Browser-Audioausgabe (AudioContext.playbackStats).
# Aufruf vom Repo-Root: ivdj-v6/qa/run-perf.sh [Sekunden] [Ausgabeordner]
set -euo pipefail

seconds="${1:-1800}"
out="${2:-perf-report}"
port="${IVDJ_PERF_PORT:-8766}"
mkdir -p "$out"

python3 -m http.server "$port" --bind 127.0.0.1 >/dev/null 2>&1 &
http_pid=$!
cleanup() { kill "$http_pid" 2>/dev/null || true; kill "${load_pid:-0}" 2>/dev/null || true; }
trap cleanup EXIT
for _ in $(seq 1 50); do curl -fs "http://127.0.0.1:$port/ivdj-v6/" -o /dev/null && break; sleep 0.2; done
url="http://127.0.0.1:$port/ivdj-v6/"

# Gegenprobe: Die Underrun-Messung muss einen absichtlich ueberlasteten Audio-Thread sehen.
python3 ivdj-v6/qa/acceptance.py underrun-selftest --url "$url" > "$out/underrun-selftest.json"

# Last parallel zur Wiedergabe: Benchmark-Runden, bis die Wiedergabe endet.
touch "$out/.playing"
(
  while [ -e "$out/.playing" ]; do
    node ivdj-v6/qa/services-perf.mjs --full >> "$out/services-load.jsonl.tmp" || echo '{"pass":false}' >> "$out/services-load.jsonl.tmp"
  done
) &
load_pid=$!

status=0
python3 ivdj-v6/qa/acceptance.py playback-smoke --url "$url" --seconds "$seconds" --loads 100 \
  --require-underrun-stats > "$out/playback.json" || status=$?
rm -f "$out/.playing"
wait "$load_pid" || true

# Jede Benchmark-Runde ist ein mehrzeiliges JSON-Objekt; in eine Liste ueberfuehren.
python3 - "$out" <<'PY'
import json, sys, pathlib
out = pathlib.Path(sys.argv[1])
raw = (out / "services-load.jsonl.tmp").read_text()
dec, pos, rounds = json.JSONDecoder(), 0, []
while pos < len(raw):
    while pos < len(raw) and raw[pos].isspace():
        pos += 1
    if pos >= len(raw):
        break
    obj, pos = dec.raw_decode(raw, pos)
    rounds.append(obj)
(out / "services-load.json").write_text(json.dumps(rounds, indent=2))
(out / "services-load.jsonl.tmp").unlink()
playback = json.loads((out / "playback.json").read_text())
selftest = json.loads((out / "underrun-selftest.json").read_text())
summary = {
    "seconds": playback["seconds"],
    "playbackPass": playback["pass"],
    "underruns": playback["underruns"],
    "schedulerLateP99Ms": playback["schedulerLateP99Ms"],
    "loadP99Ms": playback["loadP99Ms"],
    "underrunSelftestPass": selftest["pass"],
    "loadRounds": len(rounds),
    "loadRoundsPassed": sum(1 for r in rounds if r.get("pass")),
    "proxyP99MsWorst": max((r["proxy"]["p99Ms"] for r in rounds if "proxy" in r), default=None),
    "relayP99MsWorst": max((r["relay"]["p99Ms"] for r in rounds if "relay" in r), default=None),
    "audioSink": "virtueller CI-Ausgang, keine physische Soundkarte",
    "phase55Accepted": False,
}
summary["pass"] = bool(summary["playbackPass"] and summary["underrunSelftestPass"] and rounds
                       and summary["loadRoundsPassed"] == len(rounds))
(out / "summary.json").write_text(json.dumps(summary, indent=2, ensure_ascii=False))
print(json.dumps(summary, indent=2, ensure_ascii=False))
sys.exit(0 if summary["pass"] else 1)
PY
summary_status=$?
exit $(( status != 0 ? status : summary_status ))

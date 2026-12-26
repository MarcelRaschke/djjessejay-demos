#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# Phase 55: Dauerlauf fuer gate/perf.
# Spielt das Standard-Pattern im Browser ueber die gewuenschte Dauer und
# erzeugt gleichzeitig ununterbrochen Proxy- und Relay-Last gegen eine lokale
# Testhalterung (Proxy und Relay unabhaengig getaktet, Luecken werden gemessen).
# Misst Startzeit, Scheduler-Verspaetung und Underruns der
# Browser-Audioausgabe (AudioContext.playbackStats).
# Aufruf vom Repo-Root: ivdj-v6/qa/run-perf.sh [Sekunden] [Ausgabeordner]
set -euo pipefail

seconds="${1:-1800}"
out="${2:-perf-report}"
port="${IVDJ_PERF_PORT:-8766}"
mkdir -p "$out"

python3 -m http.server "$port" --bind 127.0.0.1 >/dev/null 2>&1 &
http_pid=$!
cleanup() {
  rm -f "$out/.playing"
  kill "$http_pid" 2>/dev/null || true
  # Nur einen tatsaechlich gestarteten Lastprozess beenden; kill 0 traefe die Prozessgruppe.
  if [ -n "${load_pid:-}" ]; then kill "$load_pid" 2>/dev/null || true; fi
}
trap cleanup EXIT
for _ in $(seq 1 50); do curl -fs "http://127.0.0.1:$port/ivdj-v6/" -o /dev/null && break; sleep 0.2; done
url="http://127.0.0.1:$port/ivdj-v6/"

# Gegenprobe: Die Underrun-Messung muss einen absichtlich ueberlasteten Audio-Thread sehen.
python3 ivdj-v6/qa/acceptance.py underrun-selftest --url "$url" > "$out/underrun-selftest.json"

# Dauerlast parallel zu Seitenstarts und Wiedergabe, bis die Wiedergabe endet.
touch "$out/.playing"
node ivdj-v6/qa/services-perf.mjs --while-file "$out/.playing" > "$out/services-load.json" &
load_pid=$!

status=0
python3 ivdj-v6/qa/acceptance.py playback-smoke --url "$url" --seconds "$seconds" --loads 100 \
  --require-underrun-stats > "$out/playback.json" || status=$?
rm -f "$out/.playing"
# Exit-Code der Last steckt in services-load.json ("pass") und fliesst in summary.json ein.
wait "$load_pid" || true
load_pid=""
[ -s "$out/services-load.json" ] || echo '{"pass": false, "error": "keine Lastausgabe"}' > "$out/services-load.json"


python3 - "$out" <<'PY'
import json, sys, pathlib
out = pathlib.Path(sys.argv[1])
load = json.loads((out / "services-load.json").read_text())
playback = json.loads((out / "playback.json").read_text())
selftest = json.loads((out / "underrun-selftest.json").read_text())
summary = {
    "seconds": playback["seconds"],
    "playbackPass": playback["pass"],
    "underruns": playback["underruns"],
    "schedulerLateP99Ms": playback["schedulerLateP99Ms"],
    "loadP99Ms": playback["loadP99Ms"],
    "underrunSelftestPass": selftest["pass"],
    "loadPass": load.get("pass") is True,
    "proxy": load.get("proxy"),
    "relay": load.get("relay"),
    "continuity": load.get("continuity"),
    "audioSink": "virtueller CI-Ausgang, keine physische Soundkarte",
    "phase55Accepted": False,
}
summary["pass"] = bool(summary["playbackPass"] and summary["underrunSelftestPass"] and summary["loadPass"])
(out / "summary.json").write_text(json.dumps(summary, indent=2, ensure_ascii=False))
print(json.dumps(summary, indent=2, ensure_ascii=False))
sys.exit(0 if summary["pass"] else 1)
PY
summary_status=$?
exit $(( status != 0 ? status : summary_status ))

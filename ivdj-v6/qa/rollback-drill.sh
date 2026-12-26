#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# Phase 56, Schritt 4: Update- und Rollback-Probe auf einer kurzlebigen
# Staging-Instanz (Container auf Loopback, Wegwerfkonten, kein Provider-Schluessel).
#
# Ablauf: vorherige Version -> Kandidat -> zurueck zur vorherigen Version ->
# Kandidat erneut. Nach jedem Schritt Healthcheck, Seiten- und Anmelde-Smoketest
# sowie Pruefung des Datenbestands (SHA-256 der provisionierten Kontodatei).
# Ersetzt keine Probe auf der echten Staging-Umgebung des Betreibers.
#
# Aufruf vom Repo-Root: ivdj-v6/qa/rollback-drill.sh <vorheriger-ref> <kandidat-ref> [ausgabeordner]
set -euo pipefail

previous_ref="${1:?vorheriger Git-Ref fehlt}"
candidate_ref="${2:?Kandidaten-Ref fehlt}"
out="$(realpath -m "${3:-rollback-report}")"
port="${IVDJ_DRILL_PORT:-18080}"
name="ivdj-staging-drill"
base="http://127.0.0.1:$port"
repo="$(git rev-parse --show-toplevel)"
work="$(mktemp -d)"
mkdir -p "$out"
log="$out/steps.jsonl"
: > "$log"

cleanup() {
  docker rm -f "$name" >/dev/null 2>&1 || true
  git -C "$repo" worktree remove --force "$work/previous" >/dev/null 2>&1 || true
  git -C "$repo" worktree remove --force "$work/candidate" >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT

previous_sha="$(git -C "$repo" rev-parse --verify "$previous_ref^{commit}")"
candidate_sha="$(git -C "$repo" rev-parse --verify "$candidate_ref^{commit}")"
[ "$previous_sha" != "$candidate_sha" ] || { echo "Vorherige Version und Kandidat sind identisch" >&2; exit 2; }

for role in previous candidate; do
  sha_var="${role}_sha"
  git -C "$repo" worktree add --detach "$work/$role" "${!sha_var}" >/dev/null
  # IVDJ_DRILL_BUILD_FLAGS z.B. fuer Build-Umgebungen hinter einem Proxy.
  # shellcheck disable=SC2086
  docker build -q ${IVDJ_DRILL_BUILD_FLAGS:-} -t "ivdj-drill:$role" "$work/$role/ivdj-v6" >/dev/null
done

# Datenbestand: provisionierte Wegwerfkonten, read-only eingebunden.
mkdir -p "$work/operator"
password="drill-$(openssl rand -hex 16)"
(cd "$work/candidate/ivdj-v6/services" && npm ci --omit=dev --no-audit --no-fund --silent >/dev/null &&
  IVDJ_DRILL_PASSWORD="$password" node --input-type=module -e "
    import { passwordRecord } from './accounts.mjs';
    const r = await passwordRecord(process.env.IVDJ_DRILL_PASSWORD);
    process.stdout.write(JSON.stringify({ drill: { ...r, rooms: { staging: 'owner' } } }));
  " > "$work/operator/accounts.json")
chmod 0644 "$work/operator/accounts.json"
data_digest="$(sha256sum "$work/operator/accounts.json" | cut -d' ' -f1)"

start() {
  docker rm -f "$name" >/dev/null 2>&1 || true
  docker run -d --name "$name" -p "127.0.0.1:$port:8080" --read-only --cap-drop ALL \
    --security-opt no-new-privileges:true --tmpfs /tmp:noexec,nosuid,size=16m \
    -e IVDJ_PORT=8080 -e IVDJ_ORIGIN="$base" -e IVDJ_ACCOUNTS_FILE=/run/ivdj/accounts.json \
    -v "$work/operator:/run/ivdj:ro" "ivdj-drill:$1" >/dev/null
  for _ in $(seq 1 60); do curl -fs "$base/healthz" >/dev/null 2>&1 && return 0; sleep 0.5; done
  docker logs "$name" >&2 || true
  return 1
}

# Smoke: Healthcheck, Oberflaeche, Anmeldung, Sitzung, Proxy-Grenze ohne Schluessel.
smoke() {
  local step="$1" role="$2"
  local jar="$work/cookies-$step"
  local health page login session ai digest
  health="$(curl -s -o /dev/null -w '%{http_code}' "$base/healthz")"
  page="$(curl -s "$base/ivdj-v6/" | grep -c 'Studio-Dienste und Datenschutz' || true)"
  login="$(curl -s -o /dev/null -w '%{http_code}' -c "$jar" -H "Origin: $base" -H 'Content-Type: application/json' \
    --data "{\"username\":\"drill\",\"password\":\"$password\"}" "$base/api/ivdj/session")"
  session="$(curl -s -b "$jar" "$base/api/ivdj/session")"
  ai="$(curl -s -o /dev/null -w '%{http_code}' -b "$jar" -H "Origin: $base" -H 'Content-Type: application/json' \
    --data '{"prompt":"drill"}' "$base/api/ivdj/ai")"
  digest="$(sha256sum "$work/operator/accounts.json" | cut -d' ' -f1)"
  python3 ivdj-v6/qa/rollback-browser-smoke.py "$base" > "$work/browser-$step.json" || true
  python3 - "$step" "$role" "$health" "$page" "$login" "$session" "$ai" "$digest" "$data_digest" \
    "$(docker inspect -f '{{.Image}}' "$name")" "$work/browser-$step.json" >> "$log" <<'PY'
import json, sys, datetime
step, role, health, page, login, session, ai, digest, expected, image, browser = sys.argv[1:]
b = json.load(open(browser)) if open(browser).read().strip() else {"pass": False}
record = {
    "step": step, "version": role, "image": image,
    "at": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"),
    "health": int(health), "uiMarker": int(page) > 0, "login": int(login),
    "session": json.loads(session).get("username"), "aiWithoutKey": int(ai),
    "dataDigestUnchanged": digest == expected, "browser": b,
}
record["pass"] = (record["health"] == 200 and record["uiMarker"] and record["login"] == 200 and
                  record["session"] == "drill" and record["aiWithoutKey"] == 503 and
                  record["dataDigestUnchanged"] and b.get("pass") is True)
print(json.dumps(record, ensure_ascii=False))
PY
}

run_step() { start "$2"; smoke "$1" "$2"; }

run_step 1-vorherige-version previous
run_step 2-update-kandidat candidate
cp "$work/cookies-2-update-kandidat" "$work/candidate-session"
run_step 3-rollback previous
# Sitzungen sind fluechtig: Eine Kandidaten-Sitzung darf nach dem Rollback nicht gelten.
stale="$(curl -s -b "$work/candidate-session" "$base/api/ivdj/session")"
run_step 4-kandidat-erneut candidate

python3 - "$log" "$out" "$previous_sha" "$candidate_sha" "$data_digest" "$stale" <<'PY'
import json, sys, pathlib
log, out, previous, candidate, digest, stale = sys.argv[1:]
steps = [json.loads(line) for line in open(log)]
report = {
    "previous": previous, "candidate": candidate, "dataSnapshotSha256": digest,
    "steps": steps,
    "staleCandidateSessionAfterRollback": json.loads(stale).get("username"),
    "backwardMigration": "nicht anwendbar: Dienst ohne persistentes Schema; Relay-Zustand und Sitzungen sind fluechtig",
    "environment": "kurzlebige Container-Staging-Instanz auf Loopback, keine Betreiber-Staging-Umgebung",
}
report["pass"] = (len(steps) == 4 and all(s["pass"] for s in steps)
                  and report["staleCandidateSessionAfterRollback"] is None)
pathlib.Path(out, "rollback-report.json").write_text(json.dumps(report, indent=2, ensure_ascii=False))
print(json.dumps({k: v for k, v in report.items() if k != "steps"} | {"steps": [(s["step"], s["pass"]) for s in steps]},
                 indent=2, ensure_ascii=False))
sys.exit(0 if report["pass"] else 1)
PY

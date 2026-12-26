# SPDX-License-Identifier: MIT
"""gate/ai-proxy (Phase 49) und gate/collab (Phase 51) im echten Browser.

Startet den iVDJ-Dienst ueber services/tests/gate-fixture.mjs auf Loopback.
Der Provider-Schluessel ist ein zufaelliger Sentinel; der Upstream ist
nachgebildet, es geht keine Anfrage an einen echten Anbieter.

Abnahme Phase 49: Schluessel in keiner Browser-Anfrage und keiner Antwort an
den Browser; 401 ohne Anmeldung; 403 fuer fremde Origin.
Abnahme Phase 51: zwei Browserkontexte konvergieren; Viewer wird serverseitig
abgewiesen; ohne Anmeldung kein Relay.
"""
import json
import os
import secrets
import socket
import subprocess
import time
from pathlib import Path

import pytest
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
FIXTURE = ROOT / 'services' / 'tests' / 'gate-fixture.mjs'
PASSWORD = 'gate-' + secrets.token_hex(16)


def free_port():
    with socket.socket() as s:
        s.bind(('127.0.0.1', 0))
        return s.getsockname()[1]


@pytest.fixture(scope='module')
def service(tmp_path_factory):
    port = free_port()
    sentinel = 'sk-gate-' + secrets.token_hex(16)
    log = tmp_path_factory.mktemp('gate') / 'upstream.jsonl'
    log.touch()
    base = f'http://127.0.0.1:{port}'
    env = dict(os.environ, IVDJ_PORT=str(port), IVDJ_ORIGIN=base, IVDJ_GATE_SENTINEL=sentinel,
               IVDJ_GATE_PASSWORD=PASSWORD, IVDJ_GATE_UPSTREAM_LOG=str(log))
    proc = subprocess.Popen(['node', str(FIXTURE)], env=env, stdout=subprocess.PIPE,
                            stderr=subprocess.STDOUT, text=True)
    line = proc.stdout.readline()
    if 'gate_fixture_ready' not in line:
        proc.kill()
        pytest.fail('Gate-Halterung startet nicht: ' + line + proc.stdout.read())
    try:
        yield {'base': base, 'sentinel': sentinel, 'log': log}
    finally:
        proc.terminate()
        proc.wait(timeout=10)


@pytest.fixture(scope='module')
def browser():
    with sync_playwright() as playwright:
        path = os.environ.get('CHROMIUM_PATH')
        b = playwright.chromium.launch(**({'executable_path': path} if path else {}))
        yield b
        b.close()


class Recorder:
    """Sammelt alles, was zwischen Browser und Server fliesst."""

    def __init__(self, page):
        self.items = []
        page.on('request', self.on_request)
        page.on('response', self.on_response)
        page.on('websocket', self.on_ws)

    def on_request(self, req):
        self.items.append(('request', req.url, json.dumps(req.headers), req.post_data or ''))

    def on_response(self, res):
        try:
            body = res.body().decode('utf-8', 'replace')
        except Exception:  # Weiterleitungen und abgebrochene Antworten haben keinen Inhalt
            body = ''
        self.items.append(('response', res.url, json.dumps(res.headers), body))

    def on_ws(self, ws):
        ws.on('framesent', lambda p: self.items.append(('ws-out', ws.url, '', str(p))))
        ws.on('framereceived', lambda p: self.items.append(('ws-in', ws.url, '', str(p))))

    def leaks(self, secret):
        return [i[:2] for i in self.items if any(secret in part for part in i[1:])]


def open_app(browser, base):
    ctx = browser.new_context()
    page = ctx.new_page()
    rec = Recorder(page)
    page.goto(base + '/ivdj-v6/', wait_until='networkidle')
    page.wait_for_function('() => !!window.IVDJServices')
    return ctx, page, rec


def call(page, expr, *args):
    """Fuehrt einen Dienstaufruf aus und liefert Ergebnis oder HTTP-Status."""
    return page.evaluate(
        '''async ([expr, args]) => {
            try { return {ok: true, value: await (new Function('S', 'args', 'return ' + expr))(window.IVDJServices, args)}; }
            catch (e) { return {ok: false, status: e.status ?? null, error: String(e.message)}; }
        }''', [expr, list(args)])


def login(page, user):
    result = call(page, 'S.login({username: args[0], password: args[1]})', user, PASSWORD)
    assert result['ok'], result


# ---------------------------------------------------------------- gate/ai-proxy

def test_ai_proxy_requires_login_and_keeps_key_server_side(service, browser):
    ctx, page, rec = open_app(browser, service['base'])
    try:
        before = call(page, 'S.generate({prompt: "gate prompt"})')
        assert before == {'ok': False, 'status': 401, 'error': 'unauthenticated'}
        assert service['log'].read_text() == '', 'Upstream darf ohne Anmeldung nie gerufen werden'

        login(page, 'editor')
        with page.expect_response(lambda r: r.url.endswith('/api/ivdj/ai')) as answer:
            after = call(page, 'S.generate({prompt: "gate prompt", maxTokens: 16})')
        answer.value.finished()
        # Ereignisse des Rekorders sind asynchron; erst abarbeiten, dann pruefen.
        page.wait_for_timeout(300)
        assert after['ok'], after
        assert after['value'] == {'text': 'gate-fixture-antwort',
                                  'provenance': {'provider': 'anthropic', 'model': 'gate-fixture-model'}}

        calls = [json.loads(x) for x in service['log'].read_text().splitlines()]
        assert len(calls) == 1
        assert calls[0]['url'] == 'https://api.anthropic.com/v1/messages'
        assert calls[0]['keyMatches'] is True, 'Der Server muss den Schluessel selbst setzen'

        # Die Seite selbst, alle Skripte und alle API-Antworten ohne Schluessel.
        assert rec.leaks(service['sentinel']) == []
        assert service['sentinel'] not in page.content()
        assert service['sentinel'] not in json.dumps(ctx.cookies())
        assert page.evaluate('s => JSON.stringify({...localStorage}).includes(s) || '
                             'JSON.stringify({...sessionStorage}).includes(s)', service['sentinel']) is False
    finally:
        ctx.close()


def test_ai_proxy_rejects_foreign_origin(service, browser):
    ctx = browser.new_context()
    try:
        r = ctx.request.post(service['base'] + '/api/ivdj/ai', data={'prompt': 'x'},
                             headers={'Origin': 'https://angreifer.example'})
        assert r.status == 403
        r = ctx.request.post(service['base'] + '/api/ivdj/session',
                             data={'username': 'editor', 'password': PASSWORD},
                             headers={'Origin': 'https://angreifer.example'})
        assert r.status == 403
    finally:
        ctx.close()


def test_negative_leak_detector_finds_key(service, browser):
    """Gegenprobe: Taucht der Schluessel doch in einer Anfrage auf, schlaegt der Detektor an."""
    ctx, page, rec = open_app(browser, service['base'])
    try:
        page.evaluate('s => fetch("/healthz?k=" + s).catch(() => {})', service['sentinel'])
        page.wait_for_timeout(300)
        assert rec.leaks(service['sentinel']), 'Detektor muss den eingeschleusten Schluessel finden'
    finally:
        ctx.close()


# ------------------------------------------------------------------ gate/collab

COLLAB = '''([room]) => new Promise((resolve) => {
  window.__gate = {snapshots: [], errors: [], status: []};
  window.__room = window.IVDJServices.collaborate({room,
    onSnapshot: s => window.__gate.snapshots.push(s),
    onError: e => window.__gate.errors.push(e),
    onStatus: s => { window.__gate.status.push(s); if (s === 'open' || s === 'closed') resolve(s); }});
})'''


def last(page):
    return page.evaluate('() => window.__gate.snapshots.at(-1)')


def wait_version(page, version):
    page.wait_for_function('v => (window.__gate.snapshots.at(-1)?.version ?? -1) >= v', arg=version, timeout=5000)
    return last(page)


def test_collab_two_contexts_converge_and_viewer_is_rejected(service, browser):
    peers = {}
    try:
        for user in ('owner', 'editor', 'viewer'):
            ctx, page, rec = open_app(browser, service['base'])
            login(page, user)
            assert page.evaluate(COLLAB, ['gate']) == 'open'
            peers[user] = (ctx, page, rec)
        owner, editor, viewer = (peers[u][1] for u in ('owner', 'editor', 'viewer'))
        assert [last(p)['role'] for p in (owner, editor, viewer)] == ['owner', 'editor', 'viewer']
        start = last(owner)['version']

        # Gleichzeitige Aenderungen aus zwei Kontexten.
        owner.evaluate('() => { window.__room.set("bpm", 124); window.__room.set("title", "<A & B>"); }')
        editor.evaluate('() => { window.__room.set("bpm", 128); window.__room.set("groove", "swing"); }')
        target = start + 4
        states = [wait_version(p, target) for p in (owner, editor, viewer)]
        assert states[0]['values'] == states[1]['values'] == states[2]['values']
        assert states[0]['values']['bpm'] in (124, 128)
        assert states[0]['values']['title'] == '<A & B>'
        assert states[0]['values']['groove'] == 'swing'

        # Viewer schreibt: Server lehnt ab, Zustand bleibt unveraendert.
        viewer.evaluate('() => window.__room.set("bpm", 90)')
        viewer.wait_for_function('() => window.__gate.errors.includes("read_only")', timeout=5000)
        owner.evaluate('() => window.__room.set("marker", 1)')
        final = [wait_version(p, target + 1) for p in (owner, editor, viewer)]
        assert final[0]['values'] == final[1]['values'] == final[2]['values']
        assert final[0]['values']['bpm'] in (124, 128)
        assert final[0]['version'] == target + 1, 'Viewer-Schreibversuch darf keine Version erzeugen'
    finally:
        for ctx, *_ in peers.values():
            ctx.close()


def test_collab_requires_login(service, browser):
    ctx, page, _ = open_app(browser, service['base'])
    try:
        assert page.evaluate(COLLAB, ['gate']) == 'closed'
        assert page.evaluate('() => window.__gate.errors') == ['unauthenticated']
        status = page.evaluate('''async () => new Promise(r => {
            const ws = new WebSocket(location.origin.replace("http", "ws") + "/api/ivdj/collab/gate");
            ws.onopen = () => r("open"); ws.onerror = () => r("denied"); })''')
        assert status == 'denied'
    finally:
        ctx.close()


def test_collab_denies_room_without_entitlement(service, browser):
    ctx, page, _ = open_app(browser, service['base'])
    try:
        login(page, 'owner')
        assert page.evaluate('''async () => new Promise(r => {
            const ws = new WebSocket(location.origin.replace("http", "ws") + "/api/ivdj/collab/fremd");
            ws.onopen = () => r("open"); ws.onerror = () => r("denied"); })''') == 'denied'
    finally:
        ctx.close()

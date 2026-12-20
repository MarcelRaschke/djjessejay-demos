# SPDX-License-Identifier: MIT
"""Chromium UI smoke for integrated iVDJ; no provider or external network needed."""
import json
import os
import functools
import http.server
import threading
from pathlib import Path

import pytest
from playwright.sync_api import expect, sync_playwright


@pytest.fixture
def browser_page():
    root = Path(__file__).resolve().parents[1]
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=root)
    server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f'http://127.0.0.1:{server.server_address[1]}'
    try:
        with sync_playwright() as playwright:
            path = os.environ.get('CHROMIUM_PATH')
            launcher = dict(executable_path=path) if path else {}
            browser = playwright.chromium.launch(**launcher)
            page = browser.new_page()
            yield base, page
            browser.close()
    finally:
        server.shutdown()
        server.server_close()


def test_optional_services_do_not_start_with_browser(browser_page):
    base, page = browser_page
    observed = []
    page.on("request", lambda request: observed.append(request.url))
    page.goto(base + "/", wait_until="networkidle")
    assert not any(url.startswith(("http:", "https:")) and not url.startswith(base + "/") for url in observed)
    assert not any("/api/ivdj/" in url for url in observed)
    page.evaluate("() => window.IVDJIntegrations.open()")
    assert page.locator("#ivdj-services").is_visible()
    assert page.get_by_text("Studio-Dienste und Datenschutz", exact=True).is_visible()
    assert page.locator("#anthropicApiKeyInput").count() == 0
    assert not any("/api/ivdj/" in url for url in observed)


def test_consent_is_explicit_and_provider_key_stays_off_browser(browser_page):
    base, page = browser_page
    calls = []
    def serve(route):
        req = route.request
        calls.append(req)
        route.fulfill(status=200, content_type="application/json", body=json.dumps({
            "text": "{}",
            "provenance": {"provider": "test", "model": "fixture"},
        }))
    page.route("**/api/ivdj/ai", serve)
    page.goto(base + "/", wait_until="networkidle")
    call = """async () => {
      try { return await window.IVDJIntegrations.generate('benign fixture'); }
      catch { return null; }
    }"""
    assert page.evaluate(call) is None
    assert not calls
    page.evaluate("() => window.IVDJIntegrations.open()")
    page.get_by_text("Anmelden und Einwilligungen", exact=True).click()
    proxy = page.locator("#ivdj-consent-proxy")
    proxy.check()
    page.get_by_role("status").filter(has_text="Erlaubt. Noch keine Aktion gestartet.").wait_for()
    assert not calls
    assert page.evaluate(call)["provenance"]["provider"] == "test"
    assert len(calls) == 1
    assert "x-api-key" not in calls[0].headers
    assert calls[0].post_data_json["prompt"] == "benign fixture"
    proxy.uncheck()
    page.get_by_role("status").filter(has_text="Zustimmung widerrufen.").wait_for()
    assert page.evaluate(call) is None
    assert len(calls) == 1


@pytest.fixture
def local_service(tmp_path):
    import socket
    import subprocess
    import time
    import urllib.request

    root = Path(__file__).resolve().parents[1]
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        port = sock.getsockname()[1]
    origin = f'http://127.0.0.1:{port}'
    password = 'throwaway-studio-fixture'
    account = subprocess.check_output([
        'node', '--input-type=module', '-e',
        """import {passwordRecord} from './services/accounts.mjs';
        const record=await passwordRecord(process.argv[1]);
        process.stdout.write(JSON.stringify({
          teacher:{...record,rooms:{fixture:'owner'}},
          student:{...record,rooms:{fixture:'editor'}},
          listener:{...record,rooms:{fixture:'viewer'}}
        }));""", password,
    ], cwd=root)
    path = tmp_path / 'temporary-accounts.json'
    path.write_bytes(account)
    env = {**os.environ, 'IVDJ_PORT': str(port), 'IVDJ_ORIGIN': origin, 'IVDJ_BIND': '127.0.0.1',
           'IVDJ_ACCOUNTS_FILE': str(path), 'IVDJ_ANTHROPIC_KEY_FILE': ''}
    with subprocess.Popen(['node', 'services/server.mjs'], cwd=root, env=env) as server:
        try:
            for _ in range(100):
                if server.poll() is not None:
                    raise RuntimeError('The local iVDJ service stopped')
                try:
                    with urllib.request.urlopen(origin + '/healthz', timeout=0.4) as r:
                        if r.status == 200:
                            break
                except OSError:
                    time.sleep(0.05)
            else:
                raise RuntimeError('The local iVDJ service did not start')
            yield origin, password
        finally:
            server.terminate()
            server.wait(timeout=5)


def test_relay_ui_converges_and_viewer_is_read_only(local_service):
    origin, pwd = local_service
    with sync_playwright() as p:
        path = os.environ.get('CHROMIUM_PATH')
        browser = p.chromium.launch(**(dict(executable_path=path) if path else {}))
        try:
            def open_room(user):
                ctx = browser.new_context()
                ctx.set_default_timeout(5000)
                page = ctx.new_page()
                page.goto(origin + '/')
                page.evaluate("() => window.IVDJIntegrations.open()")
                page.get_by_text('Anmelden und Einwilligungen', exact=True).click()
                page.locator('#ivdj-service-user').fill(user)
                page.locator('#ivdj-service-password').fill(pwd)
                page.get_by_role('button', name='Beim iVDJ-Server anmelden').click()
                page.get_by_text('Anmeldung am lokalen iVDJ-Dienst bestätigt.').wait_for()
                page.locator('#ivdj-consent-relay').check()
                page.get_by_text('Erlaubt. Noch keine Aktion gestartet.').wait_for()
                page.get_by_text('Zusammenarbeit', exact=True).last.click()
                page.locator('#ivdj-room-name').fill('fixture')
                page.get_by_role('button', name='Beitreten').click()
                page.locator('#ivdj-room-state').filter(has_text='Raumzustand').wait_for()
                return ctx, page

            owner, a = open_room('teacher')
            editor, b = open_room('student')
            viewer, c = open_room('listener')
            assert c.get_by_role('button', name='Tempo teilen').is_disabled()
            assert c.get_by_role('button', name='Aktuelles Pattern teilen').is_disabled()
            a.locator('#ivdj-room-bpm').fill('132')
            a.get_by_role('button', name='Tempo teilen').click()
            for page in (a, b, c):
                expect(page.locator('#bpmDisplay')).to_have_text('132')
            b.locator('#ivdj-room-bpm').fill('127')
            b.get_by_role('button', name='Tempo teilen').click()
            for page in (a, b, c):
                expect(page.locator('#bpmDisplay')).to_have_text('127')
            for context in (owner, editor, viewer):
                context.close()
        finally:
            browser.close()


def test_authoritative_room_pattern_restores_grid_and_step_count(browser_page):
    base, page = browser_page
    page.goto(base + "/", wait_until="load")
    page.locator(".nav-btn").filter(has_text="Beat Architekt").click()
    p = ".".join(["10000000"] + ["00000000"] * 7)
    assert page.evaluate("v => ivdjApplyRoomPattern(v)", p)
    expect(page.locator("#stepLengthSelect")).to_have_value("8")
    expect(page.locator("#beatGrid .ba-cell.active")).to_have_count(1)
    page.locator("#beatGrid .ba-cell.active").click()
    expect(page.locator("#beatGrid .ba-cell.active")).to_have_count(0)
    assert page.evaluate("v => ivdjApplyRoomPattern(v)", p)
    expect(page.locator("#beatGrid .ba-cell.active")).to_have_count(1)
    assert not page.evaluate("v => ivdjApplyRoomPattern(v)", p + "0")
    expect(page.locator("#beatGrid .ba-cell.active")).to_have_count(1)


def test_cloud_pattern_keeps_swing_percentage(browser_page):
    base, page = browser_page
    page.goto(base + "/", wait_until="load")
    result = page.evaluate("""async () => {
        for (let i = 0; !db && i < 100; i++) await new Promise(r => setTimeout(r, 20));
        await ivdjImportCloudPatterns([{id:'fixture-swing',payload:{
            name:'swing fixture',genre:'House',steps:STEPS,bpm:125,swing:50,grid
        }}]);
        return (await loadPatternById('fixture-swing')).swing;
    }""")
    assert result == 50
    expect(page.locator("#swingDisplay")).to_have_text("50%")


def test_withdraw_cloud_consent_during_pending_enable(browser_page):
    base, page = browser_page
    page.goto(base + "/", wait_until="load")
    page.evaluate("""() => {
        window.fixtureCalls = [];
        window.IVDJServices = {
            enableSync: () => new Promise(resolve => {
                fixtureCalls.push('enable');
                window.finishFixtureSync = resolve;
            }),
            disableSync: async () => fixtureCalls.push('disable'),
            syncList: async () => { fixtureCalls.push('list'); return []; }
        };
        window.IVDJIntegrations.open();
    }""")
    page.get_by_text("Anmelden und Einwilligungen", exact=True).click()
    consent = page.locator("#ivdj-consent-sync")
    consent.check()
    page.locator("#ivdj-sync-connect").evaluate("f => f.dispatchEvent(new Event('submit', {cancelable:true}))")
    assert page.evaluate("fixtureCalls") == ["enable"]
    consent.uncheck()
    assert page.evaluate("fixtureCalls") == ["enable", "disable"]
    page.evaluate("() => finishFixtureSync()")
    expect(page.locator("#ivdj-sync-state")).to_have_text("Nicht angemeldet.")
    assert page.evaluate("JSON.parse(localStorage.getItem('ivdj.v6.consent')).sync") is False
    page.locator("#ivdj-sync-list").evaluate("b => b.click()")
    assert page.evaluate("fixtureCalls") == ["enable", "disable"]


def test_local_pattern_retains_ai_source_without_labelling_manual_pattern(browser_page):
    base, page = browser_page
    page.goto(base + "/", wait_until="load")
    result = page.evaluate("""async () => {
        for (let i = 0; !db && i < 100; i++) await new Promise(r => setTimeout(r, 20));
        const manualId = await savePattern('Manual fixture');
        ivdjNoteGenerated({provider:'test',model:'fixture'});
        const aiId = await savePattern('AI fixture');
        const manual = await loadPatternById(manualId);
        const manualState = ivdjGenerated;
        const ai = await loadPatternById(aiId);
        return [manual.aiSource ?? null, manualState, ai.aiSource, ivdjGenerated.source];
    }""")
    assert result == [None, None, {"provider": "test", "model": "fixture"},
                      {"provider": "test", "model": "fixture"}]

# SPDX-License-Identifier: MIT
"""Phase 46 (Issue #18): Sicherheitsbasis fuer iVDJ v6 im Browser pruefen.

Abnahme:
  - XSS-Nutzlasten in den Eingabepfaden bleiben ohne Wirkung
  - Startprotokoll enthaelt nur Anfragen an die eigene Origin
  - CSP ist gesetzt und blockiert fremde Skripte
Negativtest: dieselbe XSS-Pruefung schlaegt fehl, wenn safeHTML entfernt wird.

Aufruf: python -m pytest ivdj-v6/tests -q   (braucht: pip install pytest playwright; playwright install chromium)
"""
import functools
import http.server
import re
import shutil
import socketserver
import tempfile
import threading
from pathlib import Path

import pytest
from playwright.sync_api import sync_playwright

APP_DIR = Path(__file__).resolve().parent.parent

PAYLOADS = [
    '<img src=x onerror="window.__xss=1">',
    '<svg onload="window.__xss=1"></svg>',
    '"><img src=x onerror=window.__xss=1>',
    "'); window.__xss=1; ('",
    '\\\'); window.__xss=1; //',
    'javascript:window.__xss=1',
]
MARK = 'PWN-MARK'

# Eingabepfade: Zustand mit Nutzlast fuellen, Renderer aufrufen, Container pruefen.
# Jede Zeile: (Name, Container-ID, JS, das den Zustand setzt und rendert; P = Nutzlast)
SINKS = [
    ('setlist', 'setlistTableBody',
     "setlistState.currentSetlist=[{artist:P,title:P,bpm:124,key:'8A',energy:6,duration:300}];renderSetlistTable()"),
    ('mix-snapshots', 'snapshotList',
     "aiMixing.mixSnapshots=[{label:P,timestamp:Date.now()}];updateSnapshotList()"),
    ('pattern-library', 'patternLibraryList',
     "patternLibrary=[{id:P,name:P,genre:P,bpm:128,created:new Date().toISOString()}];renderPatternLibrary()"),
    ('sample-library', 'sampleLibrary',
     "sampleLibrary=[{id:P,name:P,confidence:0.5,detectedBPM:120,duration:2,onsets:[]}];renderSampleLibrary()"),
    ('remix-presets', 'remixPresetsList',
     "remixPresets=[{id:P,name:P,prompt:P}];populateRemixPresets()"),
    ('remix-history', 'remixHistory',
     "remixHistory=[{prompt:P,timestamp:Date.now()}];populateRemixHistory()"),
    ('send-routes', 'activeRoutesList',
     "getActiveRoutes=()=>[{from:P,to:P,level:0.5}];updateActiveRoutesDisplay()"),
]


class _Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


@pytest.fixture(scope='module')
def browser():
    with sync_playwright() as p:
        b = p.chromium.launch()
        yield b
        b.close()


def serve(directory):
    handler = functools.partial(_Quiet, directory=str(directory))
    srv = socketserver.TCPServer(('127.0.0.1', 0), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, f'http://127.0.0.1:{srv.server_address[1]}/'


@pytest.fixture(scope='module')
def app_url():
    srv, url = serve(APP_DIR)
    yield url
    srv.shutdown()


def open_app(browser, url, requests=None):
    page = browser.new_page()
    page.on('dialog', lambda d: d.dismiss())
    if requests is not None:
        page.on('request', lambda r: requests.append(r.url))
    # Fremdziele nie wirklich abrufen (CI ohne Netz, und kein Abfluss bei Tests)
    page.route('**/*', lambda r: r.continue_() if r.request.url.startswith('http://127.0.0.1') else r.abort())
    page.goto(url)
    page.wait_for_load_state('networkidle')
    return page


def run_sink(page, container, js, payload):
    page.evaluate("window.__xss = undefined")
    ok = page.evaluate(
        """([container, js, payload]) => {
             const el = document.getElementById(container);
             if (!el) return 'missing container ' + container;
             try { new Function('P', js)(payload); } catch (e) { return 'render error: ' + e.message; }
             return true;
           }""",
        [container, js, payload])
    assert ok is True, ok
    text = page.evaluate("(c) => document.getElementById(c).textContent", container)
    # alle Buttons und Handler im Container ausloesen (JS-Kontext-Nutzlasten)
    page.evaluate(
        """(container) => {
             for (const el of document.getElementById(container).querySelectorAll('[onclick],[oninput],[onchange]')) {
               try { el.click(); } catch (e) {}
               for (const t of ['input', 'change']) { try { el.dispatchEvent(new Event(t)); } catch (e) {} }
             }
           }""",
        container)
    page.wait_for_timeout(150)
    return page.evaluate(
        """(container) => ({
             xss: window.__xss,
             injected: document.getElementById(container).querySelectorAll('img[src="x"], svg[onload], script').length
           })""",
        container) | {'text': text}


def check_all_sinks(browser, url):
    page = open_app(browser, url)
    failures = []
    for name, container, js in SINKS:
        for payload in PAYLOADS:
            res = run_sink(page, container, js, MARK + payload)
            if res['xss'] is not None or res['injected']:
                failures.append(f'{name}: {payload!r} -> xss={res["xss"]} injected={res["injected"]}')
            elif MARK not in res['text']:
                failures.append(f'{name}: Nutzlast nicht als Text sichtbar ({payload!r})')
    page.close()
    return failures


def test_xss_payloads_have_no_effect(browser, app_url):
    failures = check_all_sinks(browser, app_url)
    assert not failures, '\n'.join(failures)


def test_negative_without_safehtml_the_check_fails(browser, tmp_path):
    """Definition of Done: der Test erkennt das Entfernen der Schutzmassnahme."""
    copy = tmp_path / 'app'
    shutil.copytree(APP_DIR, copy, ignore=shutil.ignore_patterns('tests', 'node_modules'))
    html = (copy / 'index.html').read_text(encoding='utf-8')
    unsafe = re.sub(r'function renderHTMLValue\(value\) \{',
                    'function renderHTMLValue(value) { if (typeof value === "string") return value;', html, count=1)
    assert unsafe != html
    (copy / 'index.html').write_text(unsafe, encoding='utf-8')
    srv, url = serve(copy)
    try:
        failures = check_all_sinks(browser, url)
    finally:
        srv.shutdown()
    assert any('xss=' in f for f in failures), 'XSS-Pruefung haette ohne Maskierung anschlagen muessen'


def test_startup_requests_only_own_origin(browser, app_url):
    requests = []
    page = open_app(browser, app_url, requests)
    page.wait_for_timeout(2000)
    page.close()
    foreign = sorted({u for u in requests if not u.startswith(app_url)})
    assert not foreign, 'Fremdabrufe beim Start: ' + ', '.join(foreign)


def test_csp_is_set_and_blocks_foreign_script(browser, app_url):
    page = open_app(browser, app_url)
    csp = page.evaluate("document.querySelector('meta[http-equiv=\"Content-Security-Policy\"]')?.content || ''")
    assert "default-src 'self'" in csp and "object-src 'none'" in csp and "base-uri 'self'" in csp
    violated = page.evaluate(
        """() => new Promise(resolve => {
             document.addEventListener('securitypolicyviolation', e => resolve(e.blockedURI), { once: true });
             const s = document.createElement('script');
             s.src = 'https://evil.example/x.js';
             document.head.appendChild(s);
             setTimeout(() => resolve(null), 2000);
           })""")
    page.close()
    assert violated and 'evil.example' in violated

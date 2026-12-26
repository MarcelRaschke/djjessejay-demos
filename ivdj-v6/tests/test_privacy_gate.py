# SPDX-License-Identifier: MIT
"""gate/privacy (Phase 54).

1. Datenflussinventar vollstaendig: privacy/inventory.json und der Code nennen
   dieselben Speicherorte (Browser-Speicher, IndexedDB, Cookie, Dienst-Speicher,
   Firestore, Log-Ereignisse). Gegenprobe mit eingeschleustem Schluessel.
2. Export und Loeschung Ende-zu-Ende: lokal im Browser ueber die Bedienelemente
   des Datenschutzdialogs, beim Dienst ueber den echten Server-Prozess mit zwei
   Geraeten desselben Kontos und einem weiteren Raummitglied.
3. Keine Personendaten in Logs: Ausgabe des echten Server-Prozesses waehrend
   Anmeldung, Fehlanmeldung, Raumarbeit, KI-Anfrage, Export und Loeschung.
Firestore-Export und -Loeschung prueft services/tests/firebase.test.mjs im Emulator.
"""
import json
import os
import re
import secrets
import socket
import subprocess
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
REPO = ROOT.parent
INVENTORY = json.loads((ROOT / 'privacy' / 'inventory.json').read_text(encoding='utf-8'))
CODE_KINDS = {'localStorage', 'sessionStorage', 'indexeddb', 'cookie', 'server-memory'}
REQUIRED = ('id', 'kind', 'location', 'data', 'personal', 'purpose', 'basis', 'retention', 'export', 'erase', 'recipients')


# ------------------------------------------------------------ 1. Inventar

def sources():
    files = [ROOT / 'index.html', *ROOT.glob('*.js'), *ROOT.glob('*.mjs'),
             *(ROOT / 'privacy').glob('*.mjs'), *(ROOT / 'services').glob('*.mjs')]
    return {str(p.relative_to(ROOT)): p.read_text(encoding='utf-8') for p in files if not p.name.endswith('.test.mjs')}


def code_locations(src):
    """Leitet alle Speicherorte und Log-Ereignisse aus dem Quelltext ab."""
    found, problems = set(), []
    for text in src.values():
        for kind, key in re.findall(r"\b(local|session)Storage\.(?:getItem|setItem|removeItem)\(\s*['\"]([^'\"]+)['\"]", text):
            found.add(f'{kind}Storage:{key}')
        # Zusammengesetzte Schluessel sind nur in einer Schleife ueber eine feste Liste erlaubt.
        loops = re.findall(r"for \(const (\w+) of \[([^\]]*)\]\) \{\s*(?:try \{ )?(local|session)Storage\."
                           r"(?:getItem|setItem|removeItem)\(\1 \+ '([^']+)'\)", text)
        expanded = {f"{var} + '{suffix}'" for var, _, _, suffix in loops}
        for var, names, kind, suffix in loops:
            found.update(f'{kind}Storage:{n}{suffix}' for n in re.findall(r"'([^']+)'", names))
        for match in re.finditer(r"\b(?:local|session)Storage\.(?:getItem|setItem|removeItem)\(\s*([^'\"\s][^,)]*)", text):
            if match.group(1) not in expanded:
                problems.append('dynamischer Speicherschluessel: ' + match.group(1))
    data = src.get('privacy/data.mjs', '')
    for array, kind in (('publicKeys', 'localStorage'), ('privateKeys', 'localStorage'), ('sessionKeys', 'sessionStorage')):
        body = re.search(array + r" = Object\.freeze\(\[(.*?)\]\)", data, re.S)
        found.update(f'{kind}:{k}' for k in re.findall(r"'([^']+)'", body.group(1) if body else ''))
    html = src.get('index.html', '')
    consts = dict(re.findall(r"const (\w+) = '([^']+)';", html))
    db = consts.get('DB_NAME')
    for store in re.findall(r"createObjectStore\((\w+)", html):
        found.add(f'indexeddb:{db}/{consts.get(store, store)}')
    server = src.get('services/server.mjs', '')
    found.update('cookie:' + c for c in re.findall(r"^const COOKIE = '([^']+)';", server, re.M))
    found.update('server:' + m for m in re.findall(r"^  const (\w+) = new Map\(\);", server, re.M))
    # Dienst-Logs: nur feste Ereigniscodes. Konsolenausgaben im Browser bleiben
    # lokal beim Nutzer und werden nicht uebertragen.
    events = set()
    for name, text in src.items():
        if not name.startswith('services/'):
            continue
        for call in re.findall(r"console\.(?:log|info|warn|error|debug)\(([^)]*)\)", text):
            if re.fullmatch(r"'ivdj_[a-z_]+'", call.strip()):
                events.add(call.strip().strip("'"))
            else:
                problems.append('Log-Aufruf ohne festen Ereigniscode: ' + call[:60])
    return found, events, problems


def inventory_check(src, inventory):
    found, events, problems = code_locations(src)
    listed = {e['id'] for e in inventory['entries'] if e['kind'] in CODE_KINDS}
    log_entry = next(e for e in inventory['entries'] if e['id'] == 'logs:service')
    return {
        'missingInInventory': sorted(found - listed),
        'staleInInventory': sorted(listed - found),
        'unlistedLogEvents': sorted(e for e in events if e not in log_entry['data']),
        'problems': problems,
    }


def test_inventory_entries_are_complete_and_unique():
    ids = [e['id'] for e in INVENTORY['entries']]
    assert len(ids) == len(set(ids))
    for entry in INVENTORY['entries']:
        assert all(entry.get(k) for k in REQUIRED), entry['id']


def test_inventory_matches_code():
    result = inventory_check(sources(), INVENTORY)
    assert result == {'missingInInventory': [], 'staleInInventory': [], 'unlistedLogEvents': [], 'problems': []}


def test_negative_inventory_detects_unlisted_storage_and_logs():
    src = sources()
    src['index.html'] += "\nlocalStorage.setItem('gateLeak', '1');"
    src['services/server.mjs'] += "\nconsole.info(user.name);"
    result = inventory_check(src, INVENTORY)
    assert result['missingInInventory'] == ['localStorage:gateLeak']
    assert any('Log-Aufruf' in p for p in result['problems'])


def test_firestore_path_is_inventoried():
    sync = (ROOT / 'service-sync.mjs').read_text(encoding='utf-8')
    paths = {f'firestore:{a}/{{uid}}/{b}' for a, b in re.findall(r"collection\(state\.db,'(\w+)',state\.uid,'(\w+)'\)", sync)}
    assert paths and paths <= {e['id'] for e in INVENTORY['entries']}


# ---------------------------------------------- 2a. Lokaler Export/Loeschung

@pytest.fixture(scope='module')
def browser():
    with sync_playwright() as playwright:
        b = playwright.chromium.launch()
        yield b
        b.close()


@pytest.fixture(scope='module')
def static_site():
    handler = partial(SimpleHTTPRequestHandler, directory=str(REPO))
    handler.log_message = lambda *a: None
    httpd = ThreadingHTTPServer(('127.0.0.1', 0), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    yield f'http://127.0.0.1:{httpd.server_address[1]}/ivdj-v6/'
    httpd.shutdown()


SEED = '''async () => {
  localStorage.setItem('remixPresets', JSON.stringify([{name: 'gate-preset'}]));
  localStorage.setItem('collaborationActivityLog', JSON.stringify([{user: 'Erika Muster'}]));
  localStorage.setItem('anthropicApiKey', 'sk-local-gate');
  sessionStorage.setItem('spotify_auth_token', 'tok-gate');
  await new Promise((ok, fail) => {
    const req = indexedDB.open('iVDJBeatArchitekt');
    req.onerror = () => fail(req.error);
    req.onsuccess = () => {
      const tx = req.result.transaction('patterns', 'readwrite');
      tx.objectStore('patterns').put({id: 'privacy-gate', name: 'Gate', created: 1});
      tx.oncomplete = () => { req.result.close(); ok(); };
      tx.onerror = () => fail(tx.error);
    };
  });
}'''

STATE = '''async () => ({
  local: ['remixPresets', 'collaborationActivityLog', 'anthropicApiKey', 'ivdj.v6.consent'].filter(k => localStorage.getItem(k) !== null),
  session: sessionStorage.getItem('spotify_auth_token'),
  pattern: await new Promise(ok => {
    const req = indexedDB.open('iVDJBeatArchitekt');
    req.onsuccess = () => {
      const get = req.result.transaction('patterns').objectStore('patterns').get('privacy-gate');
      get.onsuccess = () => { req.result.close(); ok(get.result ?? null); };
    };
  })
})'''


def open_studio(browser, url):
    ctx = browser.new_context(accept_downloads=True)
    page = ctx.new_page()
    page.goto(url, wait_until='networkidle')
    page.wait_for_function('() => !!document.getElementById("ivdj-privacy-download")')
    page.wait_for_function('''() => new Promise(ok => { const r = indexedDB.open('iVDJBeatArchitekt');
        r.onsuccess = () => { const has = r.result.objectStoreNames.contains('patterns'); r.result.close(); ok(has); }; })''')
    return ctx, page


def click(page, element_id):
    page.evaluate('id => document.getElementById(id).click()', element_id)


def test_local_export_and_erase_end_to_end(browser, static_site):
    ctx, page = open_studio(browser, static_site)
    try:
        page.evaluate(SEED)
        with page.expect_download() as info:
            click(page, 'ivdj-privacy-download')
        exported = json.loads(Path(info.value.path()).read_text(encoding='utf-8'))
        assert exported['scope'] == 'ivdj-v6-local'
        assert any(r['id'] == 'privacy-gate' for r in exported['records']['patterns'])
        assert exported['settings']['remixPresets'] == [{'name': 'gate-preset'}]
        assert exported['settings']['collaborationActivityLog'] == [{'user': 'Erika Muster'}]
        assert 'sk-local-gate' not in json.dumps(exported) and 'tok-gate' not in json.dumps(exported)

        # Abbruch der Loeschbestaetigung loescht nichts.
        page.once('dialog', lambda d: d.dismiss())
        click(page, 'ivdj-privacy-clear')
        page.wait_for_timeout(300)
        before = page.evaluate(STATE)
        assert before['pattern'] and before['session'] == 'tok-gate'
        assert set(before['local']) >= {'remixPresets', 'collaborationActivityLog', 'anthropicApiKey'}

        page.once('dialog', lambda d: d.accept())
        with page.expect_navigation(wait_until='networkidle', timeout=10000):
            click(page, 'ivdj-privacy-clear')
        after = page.evaluate(STATE)
        assert after == {'local': [], 'session': None, 'pattern': None}
    finally:
        ctx.close()


# ------------------------------- 2b./3. Dienst-Export, Loeschung, Logs

def free_port():
    with socket.socket() as s:
        s.bind(('127.0.0.1', 0))
        return s.getsockname()[1]


@pytest.fixture(scope='module')
def service(tmp_path_factory):
    tmp = tmp_path_factory.mktemp('privacy')
    password = 'pw-' + secrets.token_hex(12)
    accounts = subprocess.run(
        ['node', '--input-type=module', '-e', '''
          import { passwordRecord } from './accounts.mjs';
          const r = await passwordRecord(process.env.PW);
          process.stdout.write(JSON.stringify({ erika: { ...r, rooms: { privat: 'editor' } },
                                                max: { ...r, rooms: { privat: 'owner' } } }));'''],
        cwd=ROOT / 'services', env=dict(os.environ, PW=password), capture_output=True, text=True, check=True).stdout
    (tmp / 'accounts.json').write_text(accounts)
    port = free_port()
    base = f'http://127.0.0.1:{port}'
    log = (tmp / 'service.log').open('w')
    proc = subprocess.Popen(['node', str(ROOT / 'services' / 'server.mjs')], stdout=log, stderr=subprocess.STDOUT,
                            env=dict(os.environ, IVDJ_PORT=str(port), IVDJ_ORIGIN=base,
                                     IVDJ_ACCOUNTS_FILE=str(tmp / 'accounts.json')))
    for _ in range(100):
        if 'ivdj_service_ready' in (tmp / 'service.log').read_text():
            break
        proc.poll()
        assert proc.returncode is None, (tmp / 'service.log').read_text()
        threading.Event().wait(0.1)
    yield {'base': base, 'password': password, 'log': tmp / 'service.log', 'proc': proc}
    proc.terminate()
    proc.wait(timeout=10)
    log.close()


def device(browser, base, user, password, room='privat'):
    ctx = browser.new_context()
    page = ctx.new_page()
    page.goto(base + '/ivdj-v6/', wait_until='networkidle')
    page.wait_for_function('() => !!window.IVDJServices')
    if user:
        assert page.evaluate('a => window.IVDJServices.login(a).then(r => r.username)',
                             {'username': user, 'password': password}) == user
    if room:
        assert page.evaluate('''room => new Promise(ok => { window.__snap = [];
            window.__room = window.IVDJServices.collaborate({room, onSnapshot: s => window.__snap.push(s),
              onStatus: s => (s === 'open' || s === 'closed') && ok(s)}); })''', room) == 'open'
    return ctx, page


def call(page, expr):
    return page.evaluate('''async expr => { try { return {ok: true, value: await (new Function('S', 'return ' + expr))(window.IVDJServices)}; }
        catch (e) { return {ok: false, status: e.status ?? null, error: String(e.message)}; } }''', expr)


def test_service_export_erase_and_logs(service, browser):
    base, pw = service['base'], service['password']
    contexts = []
    try:
        ctx_a, erika_a = device(browser, base, 'erika', pw)
        ctx_b, erika_b = device(browser, base, 'erika', pw, room=None)
        ctx_m, maxi = device(browser, base, 'max', pw)
        contexts += [ctx_a, ctx_b, ctx_m]

        erika_a.evaluate('() => window.__room.set("notiz", "Erika Muster, Zuerich")')
        maxi.evaluate('() => window.__room.set("bpm", 124)')
        maxi.wait_for_function('() => (window.__snap.at(-1)?.values?.notiz) && window.__snap.at(-1).values.bpm === 124')

        # Weitere Pfade, die Logs erzeugen koennten.
        assert call(erika_a, 'S.generate({prompt: "Erika Muster wohnt in Zuerich"})')['status'] == 503
        ctx_x, stranger = device(browser, base, None, None, room=None)
        contexts.append(ctx_x)
        assert call(stranger, 'S.login({username: "erika", password: "falsch-geraten"})')['status'] == 401

        exported = call(erika_a, 'S.exportServiceData()')
        assert exported['ok'] and exported['value'] == {
            'username': 'erika', 'contributions': [{'room': 'privat', 'key': 'notiz', 'value': 'Erika Muster, Zuerich'}],
            'retainedPrompts': False}

        erased = call(erika_a, 'S.eraseServiceData()')
        assert erased['ok'] and erased['value'] == {'removed': 1, 'logout': True, 'accountConfigurationRemoved': False}
        assert call(erika_b, 'S.exportServiceData()')['status'] == 401, 'Sitzung auf zweitem Geraet muss enden'
        maxi.wait_for_function('() => !("notiz" in (window.__snap.at(-1)?.values ?? {}))')
        assert maxi.evaluate('() => window.__snap.at(-1).values') == {'bpm': 124}

        assert call(erika_b, 'S.login({username: "erika", password: "%s"})' % pw)['ok']
        assert call(erika_b, 'S.exportServiceData()')['value']['contributions'] == []
    finally:
        for ctx in contexts:
            ctx.close()

    service['proc'].terminate()
    service['proc'].wait(timeout=10)
    lines = [l for l in service['log'].read_text().splitlines() if l.strip()]
    assert lines and all(re.fullmatch(r'ivdj_[a-z_]+', l) for l in lines), lines
    text = '\n'.join(lines)
    for secret in ('erika', 'max', pw, 'Erika', 'Muster', 'Zuerich', '127.0.0.1', 'falsch-geraten', 'ivdj_sid='):
        assert secret not in text, secret

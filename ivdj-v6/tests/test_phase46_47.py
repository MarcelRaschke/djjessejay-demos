# SPDX-License-Identifier: MIT
"""Defensive iVDJ v6 browser checks; fixtures contain only inert user data."""
import functools
import http.server
import os
import socketserver
import threading
import unittest
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

APP_DIR = Path(__file__).resolve().parent.parent


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass


class BrowserSuite(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        handler = functools.partial(QuietHandler, directory=str(APP_DIR))
        cls.server = socketserver.TCPServer(('127.0.0.1', 0), handler)
        cls.addClassCleanup(cls.server.server_close)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.addClassCleanup(cls.server.shutdown)
        cls.app_url = 'http://127.0.0.1:%s/' % cls.server.server_address[1]
        cls.engine = sync_playwright().start()
        cls.addClassCleanup(cls.engine.stop)
        system_browser = os.environ.get('IVDJ_CHROMIUM')
        cls.browser = cls.engine.chromium.launch(executable_path=system_browser)
        cls.addClassCleanup(cls.browser.close)

    def setUp(self):
        self.page = self.browser.new_page()
        self.addCleanup(self.page.close)
        self.page.on('dialog', lambda d: d.dismiss())
        expected = urlsplit(self.app_url).netloc
        self.page.route('**/*', lambda route: route.continue_()
                        if urlsplit(route.request.url).netloc == expected else route.abort())

    def test_startup_network_and_navigation(self):
        page, app_url = self.page, self.app_url
        requests, errors, failed = [], [], []
        page.on('request', lambda r: requests.append(r.url))
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.on('response', lambda response: failed.append(response.url) if response.status >= 400 else None)
        page.add_init_script("""() => {
          localStorage.setItem('firebaseApiKey', 'obsolete-configuration');
          localStorage.setItem('firebaseProjectId', 'obsolete-configuration');
          localStorage.setItem('cloudSyncEnabled', 'true');
        }""")
        page.goto(app_url)
        page.wait_for_load_state('networkidle')
        page.get_by_role('button', name='Funktionen', exact=True).click()
        expect(page.locator('#panel-features')).to_be_visible()
        expect(page.locator('#features-grid .feature-card').first).to_be_visible()
        allowed = urlsplit(app_url).netloc
        assert requests and all(urlsplit(url).netloc == allowed for url in requests), requests
        assert not failed, failed
        assert not errors, errors


    def test_user_title_is_literal_text(self):
        page, app_url = self.page, self.app_url
        page.goto(app_url)
        title = '<em data-ivdj-qa="title">Night & rhythm</em>'
        page.evaluate("""title => {
          setlistState.currentSetlist = [{artist: 'Artist', title, bpm: 124, key: '8A', energy: 6, duration: 300}];
          renderSetlistTable();
        }""", title)
        body = page.locator('#setlistTableBody')
        expect(body).to_contain_text(title)
        expect(body.locator('[data-ivdj-qa]')).to_have_count(0)


    def test_no_legacy_auth_or_upload_success(self):
        page, app_url = self.page, self.app_url
        page.add_init_script("""() => {
          for (const platform of ['spotify', 'appleMusic', 'youtube']) {
            sessionStorage.setItem(platform + '_auth_token', 'obsolete-local-token');
          }
        }""")
        downloads = []
        page.on('download', lambda x: downloads.append(x.suggested_filename))
        page.goto(app_url)
        page.locator('#phase30DistributionToggleBtn').click(force=True)
        assert page.locator('#spotifyAuthBtn').is_disabled()
        page.get_by_role('button', name='Vertriebsstatus prüfen').click(force=True)
        expect(page.locator('#distributionAvailability')).to_contain_text('Nicht verfügbar')
        assert page.evaluate("""() => distributionState.deliveryHistory.length === 0 &&
           ['spotify', 'appleMusic', 'youtube'].every(p => sessionStorage.getItem(p + '_auth_token') === null)""")
        assert not downloads


    def test_workspace_reports_storage_failure(self):
        page, app_url = self.page, self.app_url
        page.goto(app_url)
        page.locator('#phase33CollaborationToggleBtn').click(force=True)
        page.evaluate("""() => {
          const original = Storage.prototype.setItem;
          Storage.prototype.setItem = function (key, value) {
            if (key === 'collaborationWorkspaces') throw new DOMException('QA', 'QuotaExceededError');
            return original.call(this, key, value);
          };
        }""")
        page.get_by_role('button', name='New Workspace').click(force=True)
        expect(page.locator('#workspaceStatus')).to_contain_text('nicht gespeichert')
        assert page.evaluate("localStorage.getItem('collaborationWorkspaces')") is None
        expect(page.locator('#workspaceSelect option')).to_have_count(1)


    def test_workspace_is_really_saved_locally(self):
        page, app_url = self.page, self.app_url
        page.goto(app_url)
        page.locator('#phase33CollaborationToggleBtn').click(force=True)
        page.get_by_role('button', name='New Workspace').click(force=True)
        expect(page.locator('#workspaceStatus')).to_contain_text('in diesem Browser gespeichert')
        expect(page.locator('#workspaceSelect option')).to_have_count(2)
        page.reload()
        expect(page.locator('#workspaceSelect option')).to_have_count(2)



    def test_beat_actually_runs_and_stops(self):
        page, app_url = self.page, self.app_url
        errors = []
        page.on('pageerror', lambda err: errors.append(str(err)))
        page.goto(app_url)
        page.get_by_role('button', name='Beat Architekt', exact=True).click()
        expect(page.locator('#panel-beat')).to_be_visible()
        play = page.locator('#playBtn')
        play.click()
        expect(play).to_contain_text('STOP')
        expect(page.locator('#beatGrid .ba-cell.current').first).to_be_visible()
        assert page.evaluate("audioCtx.state") == 'running'
        play.click()
        expect(play).to_contain_text('PLAY')
        assert page.evaluate("isPlaying === false")
        assert not errors, errors


if __name__ == '__main__':
    unittest.main()

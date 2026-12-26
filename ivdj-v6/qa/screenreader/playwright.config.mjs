// SPDX-License-Identifier: MIT
// Phase 53: Screenreader-Durchlauf. NVDA auf Windows mit Firefox,
// VoiceOver auf macOS mit WebKit (Playwright-WebKit ist nicht Safari).
import { withGuidepup } from '@guidepup/playwright';

const browser = process.env.IVDJ_SR_BROWSER ?? 'firefox';
const port = Number(process.env.IVDJ_SR_PORT ?? 8790);

export default withGuidepup({
  testDir: '.',
  timeout: 5 * 60 * 1000,
  retries: 0,
  reporter: [['list']],
  use: { baseURL: `http://127.0.0.1:${port}`, video: 'retain-on-failure' },
  projects: [{ name: browser, use: { browserName: browser } }],
  webServer: {
    command: `python -m http.server ${port} --bind 127.0.0.1 --directory ../../..`,
    url: `http://127.0.0.1:${port}/ivdj-v6/`,
    reuseExistingServer: false,
    timeout: 60 * 1000
  }
});

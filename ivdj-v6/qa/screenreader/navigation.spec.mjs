// SPDX-License-Identifier: MIT
// Aufgabe "navigation" aus qa/README.md: Hauptnavigation, Ansichten und
// Ueberschriften mit dem Screenreader bedienen. Das Protokoll der Ansagen wird
// gespeichert; die Bewertung (erwartet gegen tatsaechlich) bleibt eine
// menschliche Pruefung und wird hier nicht vorweggenommen.
import { mkdirSync, writeFileSync } from 'node:fs';
import { platform, release } from 'node:os';
import { screenReaderTest as test } from '@guidepup/playwright';
import { expect } from '@playwright/test';

test('navigation: Ueberschriften und Hauptnavigation werden angesagt', async ({ page, screenReader, browserName, browser }) => {
  await page.goto('/ivdj-v6/', { waitUntil: 'load' });
  await page.locator('#panel-overview').waitFor({ state: 'visible' });
  await screenReader.navigateToWebContent();

  const steps = [];
  for (let i = 0; i < 30; i++) {
    await screenReader.next();
    steps.push({ action: 'next', spoken: await screenReader.lastSpokenPhrase() });
  }
  for (let i = 0; i < 8; i++) {
    await screenReader.press('Tab');
    steps.push({ action: 'Tab', spoken: await screenReader.lastSpokenPhrase(),
      focus: await page.evaluate(() => document.activeElement?.textContent?.trim().slice(0, 60) ?? null) });
  }
  const log = await screenReader.spokenPhraseLog();
  const record = {
    task: 'navigation',
    screenreader: platform() === 'win32' ? 'NVDA' : 'VoiceOver',
    browser: browserName, browser_version: browser.version(), os: `${platform()} ${release()}`,
    commit: process.env.GITHUB_SHA ?? null, recorded_at: new Date().toISOString(),
    steps, spokenPhraseLog: log, reviewed: false
  };
  mkdirSync('recordings', { recursive: true });
  writeFileSync(`recordings/${record.screenreader}-${browserName}-navigation.json`, JSON.stringify(record, null, 2));

  // Mindestbedingung fuer einen brauchbaren Durchlauf: Der Screenreader hat die
  // Seite gelesen und die Hauptueberschrift sowie die Navigation erreicht.
  const spoken = log.join(' | ');
  expect(log.length).toBeGreaterThan(10);
  expect(spoken).toContain('DJ Jesse Jay');
  expect(spoken).toMatch(/Übersicht|Beat Architekt|Funktionen/);
});

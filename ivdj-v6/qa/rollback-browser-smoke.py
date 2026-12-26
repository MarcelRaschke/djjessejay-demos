#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""Browser-Smoketest fuer die Rollback-Probe: Seite laedt ohne Fehler und ohne Fremdabrufe."""
import json
import sys
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright


def main(base):
    origin = urlsplit(base).netloc
    foreign, errors = [], []
    with sync_playwright() as p:
        browser = p.chromium.launch()
        page = browser.new_page()
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.on('request', lambda r: urlsplit(r.url).scheme in ('http', 'https')
                and urlsplit(r.url).netloc != origin and foreign.append(r.url))
        page.goto(base + '/ivdj-v6/', wait_until='networkidle')
        services = page.evaluate('() => typeof window.IVDJServices?.login === "function"')
        title = page.title()
        browser.close()
    report = {'title': title, 'servicesClient': services, 'pageErrors': errors, 'foreignRequests': foreign}
    report['pass'] = bool(services and not errors and not foreign)
    print(json.dumps(report, ensure_ascii=False))
    return 0 if report['pass'] else 1


if __name__ == '__main__':
    raise SystemExit(main(sys.argv[1]))

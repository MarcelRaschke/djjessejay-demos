#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""CycloneDX-1.5-SBOM fuer das iVDJ-v6-Kandidatenpaket (Phase 56, Schritt 2).

Liest ausschliesslich das ZIP selbst: jede verpackte Datei mit SHA-256 sowie die
Laufzeitabhaengigkeiten des Dienstes aus dem mitverpackten package-lock.json
(Entwicklungsabhaengigkeiten werden nicht verpackt und nicht gelistet).
Lizenzen, die das Lockfile nicht nennt, bleiben als "unbekannt" markiert und
werden nicht geraten.

Aufruf: python ivdj-v6/qa/sbom.py ivdj-v6-candidate.zip --commit <sha> --output sbom.cdx.json
"""
import argparse
import base64
import hashlib
import json
import uuid
import zipfile
from urllib.parse import quote

LOCK = 'ivdj-release/ivdj-v6/services/package-lock.json'
KNOWN_FILE_LICENSES = {
    'ivdj-release/ivdj-v6/assets/fonts/': 'OFL-1.1',
}


def purl(name, version):
    if name.startswith('@'):
        scope, pkg = name[1:].split('/', 1)
        return f'pkg:npm/%40{quote(scope)}/{quote(pkg)}@{quote(version)}'
    return f'pkg:npm/{quote(name)}@{quote(version)}'


def build(zip_path, commit):
    files, runtime, unknown = [], [], []
    with zipfile.ZipFile(zip_path) as archive:
        names = sorted(n for n in archive.namelist() if not n.endswith('/'))
        for name in names:
            data = archive.read(name)
            component = {
                'type': 'file', 'name': name.removeprefix('ivdj-release/'),
                'hashes': [{'alg': 'SHA-256', 'content': hashlib.sha256(data).hexdigest()}],
            }
            for prefix, spdx in KNOWN_FILE_LICENSES.items():
                if name.startswith(prefix) and name.endswith('.woff2'):
                    component['licenses'] = [{'license': {'id': spdx}}]
            files.append(component)
        lock = json.loads(archive.read(LOCK)) if LOCK in names else {'packages': {}}
    for path, meta in sorted(lock.get('packages', {}).items()):
        if not path or meta.get('dev') or meta.get('devOptional') or meta.get('link'):
            continue
        name = path.rsplit('node_modules/', 1)[-1]
        component = {
            'type': 'library', 'name': name, 'version': meta['version'],
            'purl': purl(name, meta['version']), 'scope': 'required',
        }
        if meta.get('integrity', '').startswith('sha512-'):
            component['hashes'] = [{'alg': 'SHA-512', 'content':
                                    base64.b64decode(meta['integrity'][7:]).hex()}]
        if meta.get('license'):
            component['licenses'] = [{'expression': meta['license']}]
        else:
            unknown.append(name)
        runtime.append(component)
    with open(zip_path, 'rb') as stream:
        zip_digest = hashlib.file_digest(stream, 'sha256').hexdigest()
    return {
        'bomFormat': 'CycloneDX', 'specVersion': '1.5', 'version': 1,
        'serialNumber': 'urn:uuid:' + str(uuid.uuid5(uuid.NAMESPACE_URL, 'ivdj-v6:' + zip_digest)),
        'metadata': {
            'component': {
                'type': 'application', 'name': 'ivdj-v6', 'version': commit,
                'hashes': [{'alg': 'SHA-256', 'content': zip_digest}],
            },
            'properties': [
                {'name': 'ivdj:runtimeLicensesUnknown', 'value': ','.join(unknown) or 'keine'},
                {'name': 'ivdj:scope', 'value': 'verpackte Dateien und Laufzeitabhaengigkeiten des Dienstes'},
            ],
        },
        'components': runtime + files,
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('zip')
    parser.add_argument('--commit', required=True)
    parser.add_argument('--output', required=True)
    args = parser.parse_args()
    bom = build(args.zip, args.commit)
    with open(args.output, 'w', encoding='utf-8') as out:
        json.dump(bom, out, indent=2, ensure_ascii=False)
        out.write('\n')
    libs = [c for c in bom['components'] if c['type'] == 'library']
    print(json.dumps({'libraries': len(libs), 'files': len(bom['components']) - len(libs),
                      'licensesUnknown': bom['metadata']['properties'][0]['value']}, ensure_ascii=False))


if __name__ == '__main__':
    main()

// SPDX-License-Identifier: MIT
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const file = process.argv.slice(2).find(value => value !== '--check') || fileURLToPath(new URL('../index.html', import.meta.url));
const source = readFileSync(file, 'utf8');
const normal = source.replaceAll('\r\n', '\n').replaceAll('\r', '\n');
const inline = Array.from(normal.matchAll(/<script>([\s\S]*?)<\/script>/gi), match => match[1]);
if (!inline.length) throw new Error('No inline script blocks were found.');
const hashes = inline.map(code => "'sha256-" + createHash('sha256').update(code, 'utf8').digest('base64') + "'");
const meta = /(<meta http-equiv="Content-Security-Policy" content="[^"]*?\bscript-src )([^;"]+)([;"])/i;
if (!meta.test(normal)) throw new Error('Expected CSP script-src not found.');
const updated = normal.replace(meta, (_match, before, sources, after) => {
  const nonHashes = sources.trim().split(/\s+/).filter(value => !value.startsWith("'sha256-"));
  return before + [...nonHashes, ...new Set(hashes)].join(' ') + after;
});
if (process.argv.includes('--check')) {
  if (updated !== normal) { console.error('Inline script hashes do not match the CSP.'); process.exitCode = 1; }
} else {
  writeFileSync(file, updated);
}

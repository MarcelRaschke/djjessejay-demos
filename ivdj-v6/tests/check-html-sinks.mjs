// SPDX-License-Identifier: MIT
// Phase 46 (Issue #18): statische Pruefung der HTML-Senken in ivdj-v6/index.html.
// Schlaegt fehl, wenn fremde Werte ungeprueft als HTML in die Seite gelangen koennen:
//  1. HTML-Vorlage (`<...${x}...`) ohne safeHTML-Tag
//  2. innerHTML/outerHTML-Zuweisung mit String-Verkettung (+) aus nicht konstanten Teilen
//  3. insertAdjacentHTML, document.write, outerHTML-Zuweisung, eval, new Function
// Aufruf: node ivdj-v6/tests/check-html-sinks.mjs [pfad/zur/index.html]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as acorn from 'acorn';
import * as walk from 'acorn-walk';

const here = path.dirname(fileURLToPath(import.meta.url));
const file = process.argv[2] || path.join(here, '..', 'index.html');
const src = fs.readFileSync(file, 'utf8');
const problems = [];
const topLevel = new Set();
const htmlTags = /<(?:button|input|select|textarea|div|span|label|a|option)\b[^>\n]*/gi;
for (const tag of src.matchAll(htmlTags)) {
  if (/\son[a-z]+\s*=/i.test(tag[0])) problems.push('Inline event handler remains');
}
const csp = src.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)"/i)?.[1] ?? '';
const scriptSources = csp.match(/(?:^|;)\s*script-src\s+([^;]+)/i)?.[1]?.split(/\s+/) ?? [];
if (!scriptSources.includes("'self'") || scriptSources.includes("'unsafe-inline'") ||
    scriptSources.includes("'unsafe-eval'") || !/script-src-attr 'none'/.test(csp)) {
  problems.push('Script policy is absent or allows inline handlers/eval');
}
const lineOf = offset => src.slice(0, offset).split('\n').length;

const isConstant = node =>
  (node.type === 'Literal') ||
  (node.type === 'TemplateLiteral' && node.expressions.length === 0) ||
  (node.type === 'TaggedTemplateExpression' && /^(safeHTML|xmlFile)$/.test(node.tag.name)) ||
  (node.type === 'CallExpression' && node.callee.type === 'Identifier' && /^safe/.test(node.callee.name)) ||
  (node.type === 'BinaryExpression' && node.operator === '+' && isConstant(node.left) && isConstant(node.right));

const re = /<script>([\s\S]*?)<\/script>/g;
let m, blocks = 0;
while ((m = re.exec(src))) {
  const base = m.index + '<script>'.length;
  const ast = acorn.parse(m[1], { ecmaVersion: 'latest', sourceType: 'script' });
  blocks++;
  for (const node of ast.body) {
    const ids = node.type === 'VariableDeclaration' ? node.declarations.map(item => item.id)
      : (node.type === 'FunctionDeclaration' || node.type === 'ClassDeclaration') ? [node.id] : [];
    for (const id of ids) {
      if (id.type !== 'Identifier') continue;
      if (topLevel.has(id.name)) problems.push('Duplicate top-level declaration: ' + id.name);
      topLevel.add(id.name);
    }
  }
  walk.fullAncestor(ast, (node, _s, anc) => {
    const at = () => lineOf(base + node.start);
    if (node.type === 'ObjectExpression') {
      const keys = new Map();
      for (const prop of node.properties) {
        if (prop.type !== 'Property' || (prop.computed && prop.key.type !== 'Literal')) continue;
        const key = String(prop.key.name ?? prop.key.value);
        const previous = keys.get(key);
        if (previous && !((previous === 'get' && prop.kind === 'set') || (previous === 'set' && prop.kind === 'get'))) {
          problems.push('Duplicate object key at line ' + at() + ': ' + key);
        }
        keys.set(key, previous ? 'duplicate' : prop.kind);
      }
    }
    if (node.type === 'TemplateLiteral'  && node.expressions.length > 0) {
      const parent = anc[anc.length - 2];
      const tagged = parent && parent.type === 'TaggedTemplateExpression';
      const first = node.quasis[0].value.cooked ?? node.quasis[0].value.raw;
      if (!tagged && /^\s*</.test(first)) problems.push(`Zeile ${at()}: HTML-Vorlage ohne safeHTML`);
    }
    if (node.type === 'AssignmentExpression' && node.left.type === 'MemberExpression' && !node.left.computed) {
      const prop = node.left.property.name;
      if (prop === 'outerHTML') problems.push(`Zeile ${at()}: outerHTML-Zuweisung`);
      if (prop === 'innerHTML' && node.right.type === 'BinaryExpression' && !isConstant(node.right)) {
        problems.push(`Zeile ${at()}: innerHTML aus String-Verkettung`);
      }
    }
    if (node.type === 'CallExpression') {
      const c = node.callee;
      const name = c.type === 'MemberExpression' && !c.computed ? c.property.name : c.type === 'Identifier' ? c.name : '';
      if (name === 'insertAdjacentHTML') problems.push(`Zeile ${at()}: insertAdjacentHTML`);
      if (name === 'eval') problems.push(`Zeile ${at()}: eval`);
      if (c.type === 'MemberExpression' && c.object.name === 'document' && /^write(ln)?$/.test(name)) problems.push(`Zeile ${at()}: document.write`);
    }
    if (node.type === 'NewExpression' && node.callee.name === 'Function') problems.push(`Zeile ${at()}: new Function`);
  });
}

if (problems.length) {
  console.error(`check-html-sinks: ${problems.length} Problem(e) in ${file}`);
  for (const p of problems) console.error('  ' + p);
  process.exit(1);
}
console.log(`check-html-sinks: OK (${blocks} Skriptbloecke, keine ungeprueften HTML-Senken)`);

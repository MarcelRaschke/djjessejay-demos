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
  walk.fullAncestor(ast, (node, _s, anc) => {
    const at = () => lineOf(base + node.start);
    if (node.type === 'TemplateLiteral' && node.expressions.length > 0) {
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

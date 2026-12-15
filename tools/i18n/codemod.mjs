#!/usr/bin/env node
// Arabic version (Dec 2026) — the extraction codemod: wraps a screen file's English in t() so it can be translated.
//
//   node tools/i18n/codemod.mjs [--dry] <file.tsx> [more files…]
//
// What it changes (TypeScript compiler API, no other dependency):
//   - JSX text that is a whole sentence on its own:      <h1>Welcome back</h1>      → <h1>{t('Welcome back')}</h1>
//   - user-facing attributes given as plain strings:     aria-label="Close menu"    → aria-label={t('Close menu')}
//     (aria-label, aria-description, title, placeholder, alt, label, confirmLabel, keepLabel, subtitle)
//   - plain strings shown as a JSX child or attribute:   {admin ? 'Administrator' : 'Employee'} → {admin ? t('Administrator') : t('Employee')}
//   - adds `import { t } from '…/lib/i18n'` (as `tx` where the file already has its own `t`).
// What it only reports (rewrite by hand: Arabic word order differs, so a sentence must stay whole):
//   - text sitting beside {values} or inline elements (<b>, <bdi>, <Link>…) — "glued" sentences — and template
//     literals; module-level constants (mark them with msg() and translate where shown).
// Run it ONLY on the files of the stage being converted (Plans: Arabic version) — never the whole site at once.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const ts = require('typescript');

const ATTRS = new Set(['aria-label', 'aria-description', 'title', 'placeholder', 'alt', 'label', 'confirmLabel', 'keepLabel', 'subtitle']);
const INLINE = new Set(['b', 'strong', 'em', 'i', 'bdi', 'span', 'a', 'code', 'Link', 'abbr', 'mark', 'small', 'u', 'kbd', 'time']);
const SKIP_PARENTS = new Set(['kbd', 'code', 'pre', 'style', 'script']);
const ENTITIES = { amp: '&', apos: "'", quot: '"', lt: '<', gt: '>', nbsp: ' ', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', hellip: '…', middot: '·', mdash: '—', ndash: '–', times: '×', rarr: '→', larr: '←' };

const hasWords = (s) => /[A-Za-z]{2,}/.test(s);
const decode = (s) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) =>
    e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : (ENTITIES[e] ?? m),
  );
const quote = (s) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n')}'`;

/** React's JSX whitespace rule: lines trimmed (but the first's start and the last's end), blank lines dropped, joined by a space. */
export function jsxTextValue(raw) {
  const lines = raw.split(/\r?\n/);
  const kept = lines
    .map((line, i) => {
      let s = line;
      if (i > 0) s = s.replace(/^[ \t]+/, '');
      if (i < lines.length - 1) s = s.replace(/[ \t]+$/, '');
      return s;
    })
    .filter((s, i) => s.length > 0 || (lines.length === 1 && i === 0));
  return kept.join(' ');
}

function tagName(el, sf) {
  const opening = ts.isJsxElement(el) ? el.openingElement : ts.isJsxSelfClosingElement(el) ? el : null;
  return opening ? opening.tagName.getText(sf) : '';
}

function hasTranslateNo(el, sf) {
  const opening = ts.isJsxElement(el) ? el.openingElement : null;
  return !!opening?.attributes.properties.some((p) => ts.isJsxAttribute(p) && p.name.getText(sf) === 'translate' && p.initializer?.getText(sf).includes('no'));
}

/** Is this JSX child "glued" to values or inline text elements beside it? */
function glued(node, sf) {
  const siblings = node.parent.children ?? [];
  return siblings.some((c) => {
    if (c === node) return false;
    if (ts.isJsxText(c)) return hasWords(c.text);
    if (ts.isJsxExpression(c)) return !!c.expression && !ts.isStringLiteral(c.expression) && !(ts.isConditionalExpression(c.expression) || ts.isJsxElement(c.expression));
    if (ts.isJsxElement(c)) return INLINE.has(tagName(c, sf));
    return false;
  });
}

function stringBranches(expr) {
  // The plain strings an expression shows: 'x', a ? 'x' : 'y', a ?? 'x', a || 'x' (nested).
  if (ts.isParenthesizedExpression(expr)) return stringBranches(expr.expression);
  if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) return hasWords(expr.text) ? [expr] : [];
  if (ts.isConditionalExpression(expr)) return [...stringBranches(expr.whenTrue), ...stringBranches(expr.whenFalse)];
  if (ts.isBinaryExpression(expr) && (expr.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken || expr.operatorToken.kind === ts.SyntaxKind.BarBarToken || expr.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken)) return stringBranches(expr.right);
  return [];
}

export function transform(file, src) {
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const edits = [];
  const report = [];
  const line = (n) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
  let ownT = false;
  let fn = 't';

  (function scan(node) {
    if ((ts.isParameter(node) || ts.isVariableDeclaration(node) || ts.isBindingElement(node)) && node.name && ts.isIdentifier(node.name) && node.name.text === 't') ownT = true;
    ts.forEachChild(node, scan);
  })(sf);
  const imported = src.match(/import\s*\{([^}]*)\}\s*from\s*'[./]*(?:\.\.\/)*lib\/i18n'/);
  if (imported && /\bt\b/.test(imported[1])) ownT = false; // already imports it
  if (ownT) fn = 'tx';
  const call = (s) => `${fn}(${quote(s)})`;

  (function visit(node, insideSkip) {
    if (ts.isJsxElement(node)) {
      const name = tagName(node, sf);
      insideSkip = insideSkip || SKIP_PARENTS.has(name) || hasTranslateNo(node, sf);
    }
    if (ts.isJsxText(node) && !insideSkip && hasWords(node.text)) {
      const value = decode(jsxTextValue(node.getFullText(sf)));
      const core = value.trim();
      if (glued(node, sf)) report.push(`${line(node)}: glued sentence — rewrite whole: "${core.slice(0, 70)}"`);
      else {
        const lead = /^\s/.test(value) ? "{' '}" : '';
        const trail = /\s$/.test(value) ? "{' '}" : '';
        edits.push({ start: node.getStart(sf), end: node.getEnd(), text: `${lead}{${call(core)}}${trail}` });
      }
    }
    if (ts.isJsxAttribute(node) && ATTRS.has(node.name.getText(sf)) && node.initializer) {
      const init = node.initializer;
      if (ts.isStringLiteral(init) && hasWords(init.text)) edits.push({ start: init.getStart(sf), end: init.getEnd(), text: `{${call(init.text)}}` });
      else if (ts.isJsxExpression(init) && init.expression) for (const s of stringBranches(init.expression)) edits.push({ start: s.getStart(sf), end: s.getEnd(), text: call(s.text) });
      return;
    }
    if (ts.isJsxExpression(node) && node.expression && !insideSkip && node.parent && (ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent))) {
      for (const s of stringBranches(node.expression)) edits.push({ start: s.getStart(sf), end: s.getEnd(), text: call(s.text) });
    }
    if (ts.isTemplateExpression(node) && hasWords(node.head.text + node.templateSpans.map((s) => s.literal.text).join(' '))) {
      const p = node.parent;
      if (!(p && ts.isJsxAttribute(p) && p.name.getText(sf) === 'className') && !(p && ts.isJsxExpression(p) && p.parent && ts.isJsxAttribute(p.parent) && /^(className|to|href|key|id|data-)/.test(p.parent.name.getText(sf))))
        report.push(`${line(node)}: template literal — rewrite as t('… {name} …', { name }): ${node.getText(sf).slice(0, 70)}`);
    }
    ts.forEachChild(node, (c) => visit(c, insideSkip));
  })(sf, false);

  if (!edits.length) return { out: src, edits: 0, report };
  edits.sort((a, b) => b.start - a.start);
  let out = src;
  for (const e of edits) out = out.slice(0, e.start) + e.text + out.slice(e.end);
  if (!imported || !new RegExp(`\\b${fn}\\b`).test(imported[1])) {
    const rel = path.relative(path.dirname(file), path.join(srcRoot(file), 'lib', 'i18n')).replace(/\\/g, '/');
    const spec = rel.startsWith('.') ? rel : `./${rel}`;
    const what = fn === 't' ? '{ t }' : '{ t as tx }';
    const nl = src.includes('\r\n') ? '\r\n' : '\n';
    const imports = [...out.matchAll(/^import[^;]*;/gm)];
    const at = imports.length ? imports[imports.length - 1].index + imports[imports.length - 1][0].length : 0;
    out = `${out.slice(0, at)}${at ? nl : ''}import ${what} from '${spec}';${at ? '' : nl}${out.slice(at)}`;
  }
  // One kind of line ending, as the file had (the import is added after a CRLF line).
  out = out.replace(/\r\n|\r/g, '\n');
  if (src.includes('\r\n')) out = out.replace(/\n/g, '\r\n');
  return { out, edits: edits.length, report };
}

function srcRoot(file) {
  const parts = path.resolve(file).split(path.sep);
  const i = parts.lastIndexOf('src');
  return parts.slice(0, i + 1).join(path.sep);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const dry = args.includes('--dry');
  const files = args.filter((a) => !a.startsWith('--'));
  if (!files.length) {
    console.error('usage: node tools/i18n/codemod.mjs [--dry] <file.tsx>…');
    process.exit(2);
  }
  for (const file of files) {
    const src = fs.readFileSync(file, 'utf8');
    const { out, edits, report } = transform(file, src);
    if (!dry && out !== src) fs.writeFileSync(file, out);
    console.log(`${file}: ${edits} wrapped${dry ? ' (dry run)' : ''}`);
    for (const r of report) console.log(`  ${r}`);
  }
}

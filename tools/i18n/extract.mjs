#!/usr/bin/env node
// Arabic version (Dec 2026) — the extract script: every t() / plural() / msg() in the website, collected.
//
//   node tools/i18n/extract.mjs            write Web Portal/frontend/src/locales/en.json (the source list) and
//                                          report which strings have no Arabic yet (finished files first)
//   node tools/i18n/extract.mjs --check    the same report without writing; exit 1 when a finished file
//                                          (locales/finished.json) uses a string the Arabic catalog lacks
//
// A key is the English text, or `context|text` for a word with two meanings (t('Open', undefined, 'status')); a
// plural's key is its English `other` form. Calls with a computed text (t(page.label)) can't be read here: mark the
// constant with msg('…') where it is written.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const ts = require('typescript');

const here = path.dirname(fileURLToPath(import.meta.url));
export const FRONTEND = path.resolve(here, '../../Web Portal/frontend');
const SRC = path.join(FRONTEND, 'src');
const LOCALES = path.join(SRC, 'locales');

function walk(dir, out = []) {
  for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, d.name);
    if (d.isDirectory()) {
      if (!['node_modules', 'test', 'locales'].includes(d.name)) walk(p, out);
    } else if (/\.(ts|tsx)$/.test(d.name) && !/\.(test|spec)\.tsx?$/.test(d.name) && !d.name.endsWith('.d.ts')) out.push(p);
  }
  return out;
}

const literal = (n) => (n && (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) ? n.text : undefined);

/** The messages one file uses: { key, text?, forms?, context?, line }. */
export function messagesIn(file, src) {
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found = [];
  const line = (n) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
  (function visit(node) {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const name = node.expression.text;
      const [a0, a1, a2, a3] = node.arguments;
      if (name === 't' || name === 'tx' || name === 'msg') {
        const text = literal(a0);
        const context = literal(a2);
        if (text !== undefined) found.push({ key: context ? `${context}|${text}` : text, text, context, line: line(node) });
      } else if (name === 'plural' && a1 && ts.isObjectLiteralExpression(a1)) {
        const forms = {};
        for (const p of a1.properties) if (ts.isPropertyAssignment(p) && literal(p.initializer) !== undefined) forms[p.name.getText(sf)] = literal(p.initializer);
        const context = literal(a3);
        if (forms.other) found.push({ key: context ? `${context}|${forms.other}` : forms.other, forms, context, line: line(node) });
      }
    }
    ts.forEachChild(node, visit);
  })(sf);
  return found;
}

export function readJson(p, fallback) {
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    return fallback;
  }
}

/** Every Arabic catalog merged (locales/ar/*.json), as the website loads them. */
export function arabicCatalog() {
  const dir = path.join(LOCALES, 'ar');
  const all = {};
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) if (f.endsWith('.json')) Object.assign(all, readJson(path.join(dir, f), {}));
  return all;
}

/** The finished files (src-relative paths), where every string must have Arabic and the lint rule is on. */
export function finishedFiles() {
  return readJson(path.join(LOCALES, 'finished.json'), { files: [] }).files;
}

export function extract() {
  const source = {};
  const where = {};
  /** key → the call kinds that use it ('plural' / 'text'): a key is one or the other, never both. */
  const kinds = {};
  for (const file of walk(SRC)) {
    const rel = path.relative(SRC, file).replace(/\\/g, '/');
    for (const m of messagesIn(file, fs.readFileSync(file, 'utf8'))) {
      source[m.key] = m.forms ?? m.text;
      (where[m.key] ??= []).push(`${rel}:${m.line}`);
      (kinds[m.key] ??= new Set()).add(m.forms ? 'plural' : 'text');
    }
  }
  return { source, where, kinds };
}

/**
 * Keys whose Arabic entry is the wrong shape for the call (1.42.0): a plural() key needs a plural entry (six forms) and a
 * t()/msg() key a plain string — otherwise the website quietly falls back to English. Also a key used both ways.
 */
export function shapeProblems({ where, kinds }, ar) {
  const out = [];
  for (const [key, set] of Object.entries(kinds)) {
    const at = where[key].join(', ');
    if (set.size > 1) out.push(`${JSON.stringify(key)} is used by both t() and plural() (${at})`);
    else if (key in ar) {
      const isPlural = typeof ar[key] === 'object';
      if (set.has('plural') && !isPlural) out.push(`${JSON.stringify(key)} is a plural() but its Arabic is one string (${at})`);
      if (set.has('text') && isPlural) out.push(`${JSON.stringify(key)} is a t() but its Arabic is plural forms (${at})`);
    }
  }
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const check = process.argv.includes('--check');
  const found = extract();
  const { source, where } = found;
  const sorted = Object.fromEntries(Object.keys(source).sort().map((k) => [k, source[k]]));
  if (!check) fs.writeFileSync(path.join(LOCALES, 'en.json'), `${JSON.stringify(sorted, null, 2)}\n`);
  const ar = arabicCatalog();
  const finished = new Set(finishedFiles());
  const missing = Object.keys(sorted).filter((k) => !(k in ar));
  const missingFinished = missing.filter((k) => where[k].some((w) => finished.has(w.split(':')[0])));
  console.log(`${Object.keys(sorted).length} strings in the website's t()/plural()/msg() calls; ${missing.length} without Arabic (${missingFinished.length} in finished files).`);
  for (const k of missingFinished) console.log(`  missing: ${JSON.stringify(k)}  (${where[k].join(', ')})`);
  const shapes = shapeProblems(found, ar);
  for (const problem of shapes) console.log(`  shape: ${problem}`);
  process.exit(check && (missingFinished.length || shapes.length) ? 1 : 0);
}

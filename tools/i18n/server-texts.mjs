#!/usr/bin/env node
// Arabic version, stage E (Dec 2026) — the server's texts people read, collected.
//
//   node tools/i18n/server-texts.mjs            write Web Portal/backend/src/locales/en.json (the source list:
//                                               every t()/plural()/msg() text and every error message the API can
//                                               answer with) and report which have no Arabic yet
//   node tools/i18n/server-texts.mjs --check    the same report without writing; exit 1 when a t()/plural()/msg()
//                                               text has no Arabic (error messages are reported, not enforced:
//                                               a missing one is shown in English)
//   node tools/i18n/server-texts.mjs --missing  print the missing keys as a JSON object (for translating)
//
// Error messages: the first argument of `new XxxError(…)` and of `super(…)` in an error class, and `message` in an
// `{ code, message }` object. A template literal becomes a pattern — `${task.key}` → `{key}` — which the server
// matches a finished English message against (lib/server-i18n.ts), so the throw sites keep their English.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const ts = require('typescript');

const here = path.dirname(fileURLToPath(import.meta.url));
export const BACKEND = path.resolve(here, '../../Web Portal/backend');
const SRC = path.join(BACKEND, 'src');
const LOCALES = path.join(SRC, 'locales');

function walk(dir, out = []) {
  for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, d.name);
    if (d.isDirectory()) {
      if (!['node_modules', 'locales', '__fixtures__', '__snapshots__'].includes(d.name)) walk(p, out);
    } else if (/\.ts$/.test(d.name) && !/\.(test|spec|fixture|contract)\.ts$/.test(d.name) && !/harness/.test(d.name) && !d.name.endsWith('.d.ts')) out.push(p);
  }
  return out;
}

const literal = (n) => (n && (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) ? n.text : undefined);

/** A name for a `${…}` in a pattern: the identifier, the last property or the called function's name. */
function holeName(expr, used) {
  let e = expr;
  while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e)) e = e.expression;
  let name;
  if (ts.isIdentifier(e)) name = e.text;
  else if (ts.isPropertyAccessExpression(e)) name = e.name.text;
  else if (ts.isCallExpression(e)) {
    const c = e.expression;
    name = ts.isIdentifier(c) ? c.text : ts.isPropertyAccessExpression(c) ? c.name.text : 'value';
  } else if (ts.isElementAccessExpression(e)) name = 'value';
  else name = 'value';
  name = name.replace(/[^A-Za-z0-9_]/g, '') || 'value';
  let n = name;
  for (let i = 2; used.has(n); i++) n = `${name}${i}`;
  used.add(n);
  return n;
}

/** A template literal as a pattern: `Task ${t.key} is gone.` → `Task {key} is gone.` */
function templatePattern(node) {
  const used = new Set();
  let out = node.head.text;
  for (const span of node.templateSpans) out += `{${holeName(span.expression, used)}}${span.literal.text}`;
  return out;
}

/** The text a message argument is: a literal, a template (as a pattern) or a const in the same file. */
function textOf(node, consts) {
  if (!node) return undefined;
  const lit = literal(node);
  if (lit !== undefined) return lit;
  if (ts.isTemplateExpression(node)) return templatePattern(node);
  if (ts.isIdentifier(node) && consts.has(node.text)) return consts.get(node.text);
  if (ts.isParenthesizedExpression(node)) return textOf(node.expression, consts);
  if (ts.isConditionalExpression(node)) {
    const a = textOf(node.whenTrue, consts);
    const b = textOf(node.whenFalse, consts);
    return [a, b].filter((x) => x !== undefined);
  }
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) return textOf(node.right, consts);
  return undefined;
}

const BUILTIN = new Set(['Error', 'TypeError', 'RangeError', 'SyntaxError', 'AbortError']);

/** Is this English worth showing a person (not a code, an id or an empty string)? */
const readable = (s) => typeof s === 'string' && /[A-Za-z]{2}/.test(s) && /\s/.test(s.trim()) && !/^[A-Z0-9_]+$/.test(s);

/** Every text one file uses: { key, kind: 't' | 'error', forms?, line }. */
export function textsIn(file, src, constsAcross = new Map()) {
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const found = [];
  const line = (n) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
  const consts = new Map(constsAcross);
  // const X = '…' / `…` anywhere in the file (messages kept in constants).
  (function collect(node) {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      const v = literal(node.initializer) ?? (ts.isTemplateExpression(node.initializer) ? templatePattern(node.initializer) : undefined);
      if (v !== undefined) consts.set(node.name.text, v);
    }
    ts.forEachChild(node, collect);
  })(sf);
  const add = (v, kind, n) => {
    for (const s of [v].flat()) if (readable(s)) found.push({ key: s, kind, line: line(n) });
  };
  let inErrorClass = 0;
  (function visit(node) {
    let isErrorClass = false;
    if (ts.isClassDeclaration(node) && node.heritageClauses?.some((h) => h.types.some((t) => /Error$/.test(t.expression.getText(sf))))) isErrorClass = true;
    if (isErrorClass) inErrorClass++;
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const name = node.expression.text;
      const [a0, a1, a2, a3] = node.arguments;
      if (name === 't' || name === 'msg') {
        const text = literal(a0);
        const context = literal(a2);
        if (text !== undefined) found.push({ key: context ? `${context}|${text}` : text, kind: 't', line: line(node) });
      } else if (name === 'plural' && a1 && ts.isObjectLiteralExpression(a1)) {
        const forms = {};
        for (const p of a1.properties) if (ts.isPropertyAssignment(p) && literal(p.initializer) !== undefined) forms[p.name.getText(sf)] = literal(p.initializer);
        const context = literal(a3);
        if (forms.other) found.push({ key: context ? `${context}|${forms.other}` : forms.other, kind: 't', forms, line: line(node) });
      }
    }
    // tr.t('…') / tr.plural(n, {…}) on a translator object.
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && ['t', 'plural'].includes(node.expression.name.text)) {
      const [a0, a1, a2, a3] = node.arguments;
      if (node.expression.name.text === 't') {
        const text = literal(a0);
        const context = literal(a2);
        if (text !== undefined) found.push({ key: context ? `${context}|${text}` : text, kind: 't', line: line(node) });
      } else if (a1 && ts.isObjectLiteralExpression(a1)) {
        const forms = {};
        for (const p of a1.properties) if (ts.isPropertyAssignment(p) && literal(p.initializer) !== undefined) forms[p.name.getText(sf)] = literal(p.initializer);
        const context = literal(a3);
        if (forms.other) found.push({ key: context ? `${context}|${forms.other}` : forms.other, kind: 't', forms, line: line(node) });
      }
    }
    if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && /Error$/.test(node.expression.text) && !BUILTIN.has(node.expression.text)) {
      add(textOf(node.arguments?.[0], consts), 'error', node);
    }
    if (inErrorClass && ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.SuperKeyword) {
      add(textOf(node.arguments[0], consts), 'error', node);
    }
    // A parameter default in an error class: constructor(message = 'Not found.').
    if (inErrorClass && ts.isParameter(node) && node.initializer) add(textOf(node.initializer, consts), 'error', node);
    // { code: 'X', message: '…' }
    if (ts.isObjectLiteralExpression(node)) {
      const props = new Map(node.properties.filter(ts.isPropertyAssignment).map((p) => [p.name.getText(sf), p.initializer]));
      if (props.has('code') && props.has('message')) add(textOf(props.get('message'), consts), 'error', node);
    }
    ts.forEachChild(node, visit);
    if (isErrorClass) inErrorClass--;
  })(sf);
  return found;
}

/** Exported constants that name a message (`export const NO_ACCESS = '…'`), so a throw in another file finds it. */
function exportedConsts(files) {
  const all = new Map();
  for (const f of files) {
    const sf = ts.createSourceFile(f, fs.readFileSync(f, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    for (const st of sf.statements) {
      if (!ts.isVariableStatement(st) || !st.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) continue;
      for (const d of st.declarationList.declarations) {
        if (!ts.isIdentifier(d.name) || !d.initializer) continue;
        const v = literal(d.initializer) ?? (ts.isTemplateExpression(d.initializer) ? templatePattern(d.initializer) : undefined);
        if (v !== undefined && readable(v) && /[A-Z]/.test(d.name.text[0])) all.set(d.name.text, v);
      }
    }
  }
  return all;
}

export function collect() {
  const files = walk(SRC);
  const across = exportedConsts(files);
  const byKey = new Map();
  for (const f of files) {
    for (const m of textsIn(f, fs.readFileSync(f, 'utf8'), across)) {
      const prev = byKey.get(m.key);
      const where = `${path.relative(SRC, f).replace(/\\/g, '/')}:${m.line}`;
      if (prev) {
        prev.where.push(where);
        if (m.kind === 't') prev.kind = 't';
      } else byKey.set(m.key, { ...m, where: [where] });
    }
  }
  return byKey;
}

export function arabicCatalog() {
  const dir = path.join(LOCALES, 'ar');
  const out = {};
  if (!fs.existsSync(dir)) return out;
  for (const f of fs.readdirSync(dir).sort()) if (f.endsWith('.json')) Object.assign(out, JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')));
  return out;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const check = process.argv.includes('--check');
  const missingOnly = process.argv.includes('--missing');
  const kindArg = process.argv.find((a) => a.startsWith('--kind='))?.slice(7);
  const byKey = collect();
  const ar = arabicCatalog();
  const en = {};
  for (const [k, m] of [...byKey].sort(([a], [b]) => a.localeCompare(b))) en[k] = m.forms ?? k;
  const missing = [...byKey.values()].filter((m) => !(m.key in ar) && (!kindArg || m.kind === kindArg));
  if (missingOnly) {
    const out = {};
    for (const m of missing) out[m.key] = m.forms ?? m.where[0];
    process.stdout.write(JSON.stringify(out, null, 2) + '\n');
    process.exit(0);
  }
  if (!check) fs.writeFileSync(path.join(LOCALES, 'en.json'), JSON.stringify(en, null, 2) + '\n');
  const tMissing = missing.filter((m) => m.kind === 't');
  const eMissing = missing.filter((m) => m.kind === 'error');
  const total = byKey.size;
  console.log(`server texts: ${total} (${[...byKey.values()].filter((m) => m.kind === 't').length} t(), ${[...byKey.values()].filter((m) => m.kind === 'error').length} error messages)`);
  console.log(`no Arabic yet: ${tMissing.length} t() texts, ${eMissing.length} error messages`);
  for (const m of tMissing.slice(0, 40)) console.log(`  ${m.where[0]}  ${m.key}`);
  if (check && tMissing.length) process.exit(1);
}

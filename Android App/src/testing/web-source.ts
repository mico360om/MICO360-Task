/**
 * Helpers for the drift tests: the website's files beside the app (`Web Portal/…` in the same
 * checkout) and the app's own files. Test-only — nothing in the app imports this folder.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';
import { transformSync } from 'esbuild';
import ts from 'typescript';

/** The website's folder beside `Android App/` (absent when the app is checked out alone). */
export const PORTAL: string = resolve(__dirname, '../../../Web Portal');
const APP = resolve(__dirname, '../..');
const APP_SRC = resolve(APP, 'src');

export function webPath(rel: string): string {
  return resolve(PORTAL, rel);
}

/** True only when every one of the website files is there (drift tests skip themselves otherwise). */
export function hasWeb(...rels: string[]): boolean {
  return rels.every((rel) => existsSync(webPath(rel)));
}

export function readWeb(rel: string): string {
  return readFileSync(webPath(rel), 'utf8');
}

/**
 * The member names of `export interface <name> { … }` in a TypeScript file's text, in order: its
 * own top-level members only (not those of nested object types, not inherited ones), `?` left
 * off. Comments and string literals are skipped, so a brace or a `;` in them changes nothing.
 * Empty when the file has no such interface.
 */
export function interfaceFields(text: string, name: string): string[] {
  const head = new RegExp(`export interface ${name}\\b[^{]*\\{`).exec(text);
  if (!head) return [];
  // The body at its own level: nested brackets kept as empty pairs, comments and strings dropped.
  let top = '';
  let depth = 0;
  for (let i = head.index + head[0].length; i < text.length; i++) {
    const ch = text[i]!;
    const next = text[i + 1];
    if (ch === '/' && next === '/') {
      const end = text.indexOf('\n', i);
      if (end < 0) break;
      i = end - 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? text.length : end + 1;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      let j = i + 1;
      while (j < text.length && text[j] !== ch) j += text[j] === '\\' ? 2 : 1;
      if (depth === 0) top += `${ch}${ch}`;
      i = j;
      continue;
    }
    if (ch === '{' || ch === '(' || ch === '[') {
      if (depth === 0) top += ch;
      depth += 1;
      continue;
    }
    if (ch === '}' || ch === ')' || ch === ']') {
      if (depth === 0) break; // the interface's own closing brace
      depth -= 1;
      if (depth === 0) top += ch;
      continue;
    }
    if (depth === 0) top += ch;
  }
  return top
    .split(/[;,\n]/)
    .map((member) => /^\s*(?:readonly\s+)?([A-Za-z_$][\w$]*)\s*\??\s*[:(<]/.exec(member)?.[1])
    .filter((n): n is string => n !== undefined);
}

/**
 * Run a website TypeScript module and return its exports, without its dependencies: a relative
 * import named in `imports` (specifier → website path) is loaded the same way; any other import
 * comes back as an empty object.
 */
/**
 * The website's translation calls (Arabic version, 1.42.0) as English: `t()`, `plural()` and `msg()` give the English text,
 * so a website module that now words its texts through lib/i18n still runs here and reads as before.
 */
const fill = (text: string, vars?: Record<string, unknown>): string =>
  vars ? text.replace(/\{(\w+)\}/g, (m, k: string) => (vars[k] === undefined ? m : String(vars[k]))) : text;
const ENGLISH_I18N = {
  t: (text: string, vars?: Record<string, unknown>) => fill(text, vars),
  tx: (text: string, vars?: Record<string, unknown>) => fill(text, vars),
  msg: (text: string) => text,
  plural: (count: number, forms: Record<string, string>, vars?: Record<string, unknown>) =>
    fill((count === 1 ? forms.one : undefined) ?? forms.other ?? '', { count, ...(vars ?? {}) }),
  currentLang: () => 'en',
  fmtDate: (at: Date | number | string, opts?: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', opts).format(new Date(at)),
};
const isI18n = (spec: string) => /(^|\/)i18n(\/index|\/format)?$/.test(spec);

export function loadWebTs(rel: string, imports: Record<string, string> = {}): Record<string, unknown> {
  const { code } = transformSync(readWeb(rel), { loader: 'ts', format: 'cjs' });
  const mod = { exports: {} as Record<string, unknown> };
  const load = (spec: string) => (imports[spec] ? loadWebTs(imports[spec]!, imports) : isI18n(spec) ? ENGLISH_I18N : {});
  new Function('module', 'exports', 'require', code)(mod, mod.exports, load);
  return mod.exports;
}

/** A JSX element as `loadWebTsx` builds it. */
export interface JsxNode {
  type: unknown;
  props: Record<string, unknown>;
  children: unknown[];
}

const FRAGMENT = '#fragment';

const flatChildren = (xs: unknown[]): unknown[] =>
  (xs.flat(Infinity) as unknown[]).filter((c) => c !== null && c !== undefined && c !== false && c !== true);

function jsx(type: unknown, props: Record<string, unknown> | null, ...children: unknown[]): JsxNode {
  return { type, props: props ?? {}, children: flatChildren(children) };
}

/** Every import of a TSX module: any property is a function that does nothing. */
const stubModule = (): unknown => new Proxy({}, { get: () => () => undefined });

/**
 * Run a website TSX module without React: its JSX becomes plain `{ type, props, children }` nodes
 * (`type` '#fragment' for <>…</>), every import is a stub — except a plain TS module named in
 * `imports` (specifier → website path), which is loaded with `loadWebTs`. `expose` also returns
 * module-level consts that are not exported (Sidebar's `I`) as `__exposed`.
 */
export function loadWebTsx(rel: string, opts: { expose?: string[]; imports?: Record<string, string> } = {}): Record<string, unknown> {
  let { code } = transformSync(readWeb(rel), { loader: 'tsx', jsx: 'transform', jsxFactory: '__h', jsxFragment: '__f', format: 'cjs' });
  if (opts.expose?.length) code += `\nmodule.exports.__exposed = { ${opts.expose.join(', ')} };`;
  const mod = { exports: {} as Record<string, unknown> };
  const load = (spec: string) => (opts.imports?.[spec] ? loadWebTs(opts.imports[spec]!) : isI18n(spec) ? ENGLISH_I18N : stubModule());
  new Function('module', 'exports', 'require', '__h', '__f', code)(mod, mod.exports, load, jsx, FRAGMENT);
  return mod.exports;
}

type Shape = import('../lib/icons').Shape;

const isFilled = (fill: unknown) => fill !== undefined && fill !== null && fill !== 'none';

/** What may sit inside an <svg> besides the shapes the app draws: a group and the svg's title. */
const SVG_WRAPPERS = new Set([FRAGMENT, 'g', 'title']);

/**
 * The drawing in a JSX tree from `loadWebTsx`: function components are called with their props
 * (children included), fragments and the `svg` unwrapped; path/circle/rect come back with numbers.
 * Also the svg's stroke width, viewBox and whether it is filled. Any other element inside an svg
 * (line, polyline, polygon, ellipse…) throws: the app's Icon can't draw it, so it is never skipped.
 */
export function svgShapes(node: unknown): { shapes: Shape[]; strokeWidth?: number; viewBox?: string; filled?: boolean } {
  const out: { shapes: Shape[]; strokeWidth?: number; viewBox?: string; filled?: boolean } = { shapes: [] };
  const visit = (n: unknown, inSvg = false): void => {
    if (Array.isArray(n)) return n.forEach((k) => visit(k, inSvg));
    if (typeof n === 'function') return visit((n as () => unknown)(), inSvg);
    if (!n || typeof n !== 'object') return;
    const { type, props, children } = n as JsxNode;
    if (typeof type === 'function') {
      return visit((type as (p: object) => unknown)({ ...props, children: children.length === 1 ? children[0] : children }), inSvg);
    }
    if (inSvg && typeof type === 'string' && !['path', 'circle', 'rect'].includes(type) && !SVG_WRAPPERS.has(type)) {
      throw new Error(`svgShapes: <${type}> inside an svg — the app's Icon draws path, circle and rect only (lib/icons Shape)`);
    }
    if (type === 'svg') {
      if (props.strokeWidth !== undefined && out.strokeWidth === undefined) out.strokeWidth = Number(props.strokeWidth);
      if (typeof props.viewBox === 'string' && out.viewBox === undefined) out.viewBox = props.viewBox;
      if (isFilled(props.fill)) out.filled = true;
    } else if (type === 'path') {
      const s: Shape = { el: 'path', d: String(props.d) };
      if (isFilled(props.fill)) s.fill = true;
      if (props.fillOpacity !== undefined) s.fillOpacity = Number(props.fillOpacity);
      out.shapes.push(s);
    } else if (type === 'circle') {
      const s: Shape = { el: 'circle', cx: Number(props.cx), cy: Number(props.cy), r: Number(props.r) };
      if (isFilled(props.fill)) s.fill = true;
      out.shapes.push(s);
    } else if (type === 'rect') {
      const s: Shape = { el: 'rect', x: Number(props.x), y: Number(props.y), width: Number(props.width), height: Number(props.height) };
      if (props.rx !== undefined) s.rx = Number(props.rx);
      out.shapes.push(s);
    }
    children.forEach((k) => visit(k, inSvg || type === 'svg'));
  };
  visit(node);
  return out;
}

/**
 * Every <svg> written in a website TSX file, each read by svgShapes — without running the file
 * (TypeScript's parser): for icons drawn inline inside a component that can't be called on its
 * own (it has hooks). Attributes are read when literal ("2", {2.2}, "currentColor"); a computed
 * one comes back as its source text, so it never equals a number by accident.
 *
 * An icon map drawn through a wrapper (the Dashboard's `<StatIcon>{icon.tasks}</StatIcon>`, whose
 * `<svg …>{children}</svg>` has the stroke and `icon` the shapes): each <svg> holding `{children}`
 * is also read once with each JSX value of an object property in the file that holds only SVG
 * elements (path, circle, rect, line, …; an unsupported one still throws in svgShapes).
 */
export function svgDrawingsIn(rel: string): Array<ReturnType<typeof svgShapes>> {
  const sf = ts.createSourceFile(rel, readWeb(rel), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const value = (init: ts.JsxAttributeValue | undefined): unknown => {
    if (!init) return true;
    if (ts.isStringLiteral(init)) return init.text;
    if (ts.isJsxExpression(init) && init.expression) {
      const e = init.expression;
      if (ts.isNumericLiteral(e)) return Number(e.text);
      if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return e.text;
      return `{${e.getText(sf)}}`;
    }
    return `{${init.getText(sf)}}`;
  };
  // A spread of a module-level object of literals (TemplateCard's `<svg {...ICON}>`): its literal values, in place.
  const literal = (e: ts.Expression): unknown => {
    if (ts.isAsExpression(e) || ts.isParenthesizedExpression(e)) return literal(e.expression);
    if (ts.isNumericLiteral(e)) return Number(e.text);
    if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return e.text;
    if (e.kind === ts.SyntaxKind.TrueKeyword) return true;
    if (e.kind === ts.SyntaxKind.FalseKeyword) return false;
    return `{${e.getText(sf)}}`;
  };
  const spread = (name: string): Record<string, unknown> => {
    for (const st of sf.statements) {
      if (!ts.isVariableStatement(st)) continue;
      for (const d of st.declarationList.declarations) {
        if (!ts.isIdentifier(d.name) || d.name.text !== name || !d.initializer) continue;
        const init = ts.isAsExpression(d.initializer) ? d.initializer.expression : d.initializer;
        if (!ts.isObjectLiteralExpression(init)) return {};
        const out: Record<string, unknown> = {};
        for (const pr of init.properties) if (ts.isPropertyAssignment(pr) && (ts.isIdentifier(pr.name) || ts.isStringLiteral(pr.name))) out[pr.name.text] = literal(pr.initializer);
        return out;
      }
    }
    return {};
  };
  const node = (el: ts.JsxElement | ts.JsxSelfClosingElement): JsxNode => {
    const open = ts.isJsxElement(el) ? el.openingElement : el;
    const props: Record<string, unknown> = {};
    for (const a of open.attributes.properties) {
      if (ts.isJsxAttribute(a)) props[a.name.getText(sf)] = value(a.initializer);
      else if (ts.isJsxSpreadAttribute(a) && ts.isIdentifier(a.expression)) Object.assign(props, spread(a.expression.text));
    }
    const children = ts.isJsxElement(el) ? el.children.filter((c): c is ts.JsxElement | ts.JsxSelfClosingElement => ts.isJsxElement(c) || ts.isJsxSelfClosingElement(c)).map(node) : [];
    return { type: open.tagName.getText(sf), props, children };
  };
  const out: Array<ReturnType<typeof svgShapes>> = [];
  const wrappers: JsxNode[] = [];
  const mapped: JsxNode[] = [];
  const isChildren = (c: ts.JsxChild) =>
    ts.isJsxExpression(c) && !!c.expression && ((ts.isIdentifier(c.expression) && c.expression.text === 'children') || (ts.isPropertyAccessExpression(c.expression) && c.expression.name.text === 'children'));
  const jsxValue = (e: ts.Expression): JsxNode | null => {
    if (ts.isParenthesizedExpression(e)) return jsxValue(e.expression);
    if (ts.isJsxElement(e) || ts.isJsxSelfClosingElement(e)) return node(e);
    if (ts.isJsxFragment(e)) return { type: FRAGMENT, props: {}, children: e.children.filter((c): c is ts.JsxElement | ts.JsxSelfClosingElement => ts.isJsxElement(c) || ts.isJsxSelfClosingElement(c)).map(node) };
    return null;
  };
  const SVG_PARTS = new Set([FRAGMENT, 'path', 'circle', 'rect', 'line', 'polyline', 'polygon', 'ellipse', 'g', 'title']);
  const svgOnly = (n: JsxNode): boolean => SVG_PARTS.has(String(n.type)) && n.children.every((c) => svgOnly(c as JsxNode));
  const visit = (n: ts.Node): void => {
    if ((ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n)) && (ts.isJsxElement(n) ? n.openingElement : n).tagName.getText(sf) === 'svg') {
      out.push(svgShapes(node(n)));
      if (ts.isJsxElement(n) && n.children.some(isChildren)) wrappers.push(node(n));
      return;
    }
    if (ts.isPropertyAssignment(n)) {
      const j = jsxValue(n.initializer);
      if (j && svgOnly(j)) mapped.push(j);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  for (const w of wrappers) for (const m of mapped) out.push(svgShapes({ ...w, children: [...w.children, m] }));
  return out;
}

/** A path under `Android App/`. */
export function appPath(rel: string): string {
  return resolve(APP, rel);
}

/** The text of a file under `Android App/src` (`../App.tsx` reaches the app folder). */
export function appSource(rel: string): string {
  return readFileSync(resolve(APP_SRC, rel), 'utf8');
}

function walk(dir: string, out: string[]): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (/\.tsx?$/.test(entry.name) && !entry.name.endsWith('.test.ts')) out.push(full);
  }
  return out;
}

/** Every app source file — `.ts`/`.tsx` under `src`, without tests and `src/testing` — as [path from src, text]. */
export function appSources(): Array<[rel: string, text: string]> {
  return walk(APP_SRC, [])
    .map((full) => relative(APP_SRC, full).split(sep).join('/'))
    .filter((rel) => !rel.startsWith('testing/'))
    .sort()
    .map((rel) => [rel, appSource(rel)]);
}

/** The SHA-256 of a file's bytes, as hex. */
export function sha256(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/** A file's text with Windows line ends (CRLF) as plain LF, so a copy compares equal on any checkout. */
export function normalise(text: string): string {
  return text.replace(/\r\n/g, '\n');
}

const VERBS: Record<string, string> = { get: 'GET', post: 'POST', put: 'PUT', patch: 'PATCH', del: 'DELETE' };

/**
 * Every call of a calls file (the website's `api/*.ts`, the app's copies) as `name → 'VERB /path'`:
 * `name: (…) =>` followed, across spaces and line breaks, by `client` `.get|post|put|patch|del<…>(` and
 * a `` `path` `` or `'path'`. Each `${…}` becomes `:p` (so `${seg(id)}`, `${encodeURIComponent(id)}`
 * and `${id}` compare equal); a query string is kept. A name that isn't such a call is left out.
 */
export function apiRoutes(text: string): Record<string, string> {
  const call = /(\w+):\s*\((?:[^()]|\([^()]*\))*\)\s*(?::[^=]*?)?=>\s*(?:\w+\()?client\s*\.(get|post|put|patch|del)(?:<[^]*?>)?\(\s*([`'])([^`']*)\3/g;
  const out: Record<string, string> = {};
  for (const m of normalise(text).matchAll(call)) out[m[1]!] = `${VERBS[m[2]!]} ${m[4]!.replace(/\$\{[^}]*\}/g, ':p')}`;
  return out;
}

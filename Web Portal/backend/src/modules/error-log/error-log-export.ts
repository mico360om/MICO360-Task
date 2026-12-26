/**
 * Error Log → Export (Dec 2026): the matching errors as one file, Markdown (.md, to paste into a ticket or give to a
 * developer) or PDF (.pdf). It holds what the page holds and nothing more: every value here was already masked when it
 * was kept (error-redact, db-error). Each error has its latest occurrences.
 */
import { formatDateTime } from '../../lib/export-format';
import { words, type Lang } from '../../lib/export-i18n';
import { TYPE, hexRgb, MUTED, note, pagePdf, type PdfMeta } from '../page-pdfs/page-pdf-kit';
import type { ErrorKind, KindFilter, RangeFilter } from './error-log-rules';
import type { ErrorExport, ErrorExportItem } from './error-log-service';

/** What the file covers, for its heading. */
export interface ExportScope {
  kind: KindFilter;
  range: RangeFilter;
  status: 'open' | 'fixed' | 'all';
  q: string | null;
}

/** The PDF sets this many errors out in full (the newest); the rest are in its list. The .md file sets out every one. */
export const PDF_DETAILS = 150;
/** Lines of a stack the PDF prints (the .md file has all of them). */
const PDF_STACK_LINES = 8;

type W = ReturnType<typeof words>;

const kindWord = (w: W, k: ErrorKind): string =>
  ({ ERROR: w.t('Error'), NETWORK: w.t('Network'), BLOCKED: w.t('Blocked'), SLOW: w.t('Slow'), SERVER: w.t('Server'), UPDATE: w.t('Update restart') })[k];

function scopeWords(w: W, s: ExportScope): string[] {
  const kinds: Record<KindFilter, string> = { all: w.t('All kinds'), errors: w.t('Errors'), blocked: w.t('Blocked'), slow: w.t('Slow'), server: w.t('Server') };
  const ranges: Record<RangeFilter, string> = { today: w.t('Today'), '7d': w.t('Last 7 days'), '30d': w.t('Last 30 days') };
  const status = { open: w.t('Not fixed'), fixed: w.t('Marked fixed'), all: w.t('Fixed and not fixed') }[s.status];
  return [ranges[s.range], kinds[s.kind], status, ...(s.q ? [w.t('Search: {words}', { words: s.q })] : [])];
}

const seconds = (w: W, ms: number) => w.t('{seconds} s', { seconds: (ms / 1000).toFixed(1) });

/** "Took 10.2 s · server 9.9 s · database 9.7 s · …": only the parts that were said. */
function timingWords(w: W, t: ErrorExportItem['events'][number]['timing']): string {
  if (!t) return '';
  const part = (text: string, ms: number | null | undefined) => (ms === null || ms === undefined ? '' : w.t(text, { time: seconds(w, ms) }));
  return [
    part('Took {time}', t.totalMs),
    part('server {time}', t.serverMs),
    part('database {time}', t.dbMs),
    part('waiting for a connection {time}', t.queueMs),
    part('connecting {time}', t.connectMs),
    part('waiting for the first byte {time}', t.waitMs),
    part('downloading {time}', t.downloadMs),
    // 27 Dec 2026: what tells the connection, the hosting and a stuck server apart.
    part('server busy with other work {time}', t.busyMs),
    part('waited while the server was busy {time}', t.stallMs),
    t.protocol ? (t.priorProtocol ? w.t('over {protocol} (the request before it: {prior})', { protocol: t.protocol, prior: t.priorProtocol }) : w.t('over {protocol}', { protocol: t.protocol })) : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

function personWords(w: W, e: ErrorExportItem['events'][number]): string {
  if (e.person) return e.person.name ?? w.t('Someone no longer here');
  return e.kind === 'SERVER' || e.kind === 'UPDATE' ? '' : w.t('Not signed in');
}

/** A slow page's or click's own measure: how long it took, or how much the page jumped. */
function measureWords(w: W, e: ErrorExportItem['events'][number]): string {
  if (e.kind !== 'SLOW' || e.timing || typeof e.value !== 'number') return '';
  if (e.detail === 'cls') return w.t('Jump score {score}', { score: e.value.toFixed(2) });
  return w.t('Took {time}', { time: seconds(w, e.value) });
}

/** One occurrence in a line: when, who, where, with what. */
function occurrenceWords(w: W, e: ErrorExportItem['events'][number], when: (d: Date) => string): string {
  const device = [e.browser, e.system].filter(Boolean).join(', ');
  return [
    when(e.at),
    personWords(w, e),
    e.job ?? e.page ?? '',
    device,
    e.screen ? w.t('Window {size}', { size: e.screen.replace('x', '×') }) : '',
    e.version ? w.t('Version {version}', { version: e.version }) : '',
    timingWords(w, e.timing) || measureWords(w, e),
  ]
    .filter(Boolean)
    .join(' · ');
}

const frameWords = (g: ErrorExportItem): string => (!g.topFile ? '' : `${g.topFile}${g.topLine ? `:${g.topLine}` : ''}${g.topFunction ? ` (${g.topFunction})` : ''}`);
/** What the database, MICO360 AI or the browser said the latest time something was said. */
const saidOf = (g: ErrorExportItem): string => {
  const e = g.events.find((x) => x.database ?? x.ai ?? x.resource);
  return e ? (e.database ?? e.ai ?? e.resource ?? '') : '';
};
const stateWords = (w: W, g: ErrorExportItem): string =>
  g.status === 'FIXED' ? (g.fixedInVersion ? w.t('Marked fixed in version {version}', { version: g.fixedInVersion }) : w.t('Marked fixed')) : g.reopenedAt ? w.t('Back again') : w.t('Not fixed');

/** The facts of one error, the same in both files. */
function facts(w: W, g: ErrorExportItem, when: (d: Date) => string): { label: string; value: string; code?: boolean }[] {
  return [
    { label: w.t('Kind'), value: kindWord(w, g.kind) },
    { label: w.t('Status'), value: stateWords(w, g) },
    { label: w.t('Happened'), value: w.plural(g.count, { one: '{count} time', other: '{count} times' }) },
    { label: w.t('People affected'), value: String(g.people) },
    { label: w.t('First seen'), value: when(g.firstSeenAt) },
    { label: w.t('Last seen'), value: when(g.lastSeenAt) },
    { label: w.t('Page or job'), value: g.page ?? '', code: true },
    { label: w.t('Version'), value: g.version ?? '' },
    { label: w.t('Where in the code'), value: frameWords(g), code: true },
    { label: w.t('Details'), value: saidOf(g), code: true },
  ].filter((f) => f.value);
}

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();
/** Text from an error as plain Markdown words: it can't make a heading, a link, a picture or HTML. */
export const mdText = (s: string): string => oneLine(s).replace(/[\\`*_[\]<>#|~!]/g, '\\$&');
/** A code span or block whose fence is longer than any run of backticks inside it. */
const fence = (s: string, least: number) => '`'.repeat(Math.max(least, ...[...s.matchAll(/`+/g)].map((m) => m[0].length + 1)));
const mdCode = (s: string): string => {
  const text = oneLine(s);
  const f = fence(text, 1);
  return f.length > 1 ? `${f} ${text} ${f}` : `${f}${text}${f}`;
};

export function buildErrorLogMarkdown(data: ErrorExport, scope: ExportScope, meta: PdfMeta): string {
  const lang: Lang = meta.lang ?? 'en';
  const w = words(lang);
  const when = (d: Date) => formatDateTime(d, meta.timeZone, lang);
  const out: string[] = [
    `# ${w.t('Error Log')}`,
    '',
    `- ${w.t('Exported')}: ${when(meta.generatedAt)}${meta.generatedBy ? ` · ${mdText(meta.generatedBy)}` : ''}`,
    `- ${w.t('Shows')}: ${scopeWords(w, scope).map(mdText).join(' · ')}`,
    `- ${w.t('Errors in this file')}: ${data.items.length}`,
    ...(data.more ? [`- ${w.t('There are more errors than fit in one file: these are the newest.')}`] : []),
    '',
  ];
  if (!data.items.length) out.push(w.t('No errors match.'), '');
  data.items.forEach((g, i) => {
    out.push(`## ${i + 1}. ${mdText(g.title)}`, '');
    for (const f of facts(w, g, when)) out.push(`- **${f.label}:** ${f.code ? mdCode(f.value) : mdText(f.value)}`);
    if (g.events.length) {
      out.push('', `**${w.t('Latest occurrences')}**`, '');
      for (const e of g.events) out.push(`- ${mdText(occurrenceWords(w, e, when))}`);
    }
    const stack = g.events.find((e) => e.stack)?.stack;
    if (stack) {
      const f = fence(stack, 3);
      out.push('', `**${w.t('Stack (latest)')}**`, '', `${f}text`, stack.replace(/\r\n?/g, '\n').trimEnd(), f);
    }
    out.push('');
  });
  return out.join('\n');
}

export function buildErrorLogPdf(data: ErrorExport, scope: ExportScope, meta: PdfMeta): Buffer {
  const lang: Lang = meta.lang ?? 'en';
  const w = words(lang);
  const when = (d: Date) => formatDateTime(d, meta.timeZone, lang);
  const doc = pagePdf(w.t('Error Log'), meta, { subtitle: w.plural(data.items.length, { one: '{count} error', other: '{count} errors' }), filters: scopeWords(w, scope) });
  if (!data.items.length) {
    note(doc, w.t('No errors match.'));
    return doc.build();
  }
  if (data.more) note(doc, w.t('There are more errors than fit in one file: these are the newest.'));
  doc.table(
    [
      { header: '#', align: 'right', nowrap: true },
      { header: w.t('Error') },
      { header: w.t('Kind'), nowrap: true },
      { header: w.t('Times'), align: 'right', nowrap: true },
      { header: w.t('People'), align: 'right', nowrap: true },
      { header: w.t('Page or job') },
      { header: w.t('Version'), nowrap: true },
      { header: w.t('Last seen'), nowrap: true },
    ],
    data.items.map((g, i) => [String(i + 1), oneLine(g.title), kindWord(w, g.kind), String(g.count), String(g.people), g.page ?? '—', g.version ?? '—', when(g.lastSeenAt)]),
    { wide: 1 },
  );
  const full = data.items.slice(0, PDF_DETAILS);
  doc.partBand(w.t('Details'), { topGap: 12, keepWith: 80 });
  if (full.length < data.items.length) note(doc, w.t('The newest {count} errors are set out here. The Markdown file (.md) sets out every one.', { count: full.length }));
  const muted = hexRgb(MUTED);
  full.forEach((g, i) => {
    doc.subheading(`${i + 1}. ${oneLine(g.title)}`, { topGap: 8, keepWith: 60 });
    const list = facts(w, g, when);
    const half = Math.ceil(list.length / 2);
    const row = (f: { label: string; value: string }) => [f.label, oneLine(f.value)] as const;
    doc.keyValueColumns(list.slice(0, half).map(row), list.slice(half).map(row));
    for (const e of g.events) doc.bullet(oneLine(occurrenceWords(w, e, when)), { size: TYPE.small });
    const stack = g.events.find((e) => e.stack)?.stack?.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, PDF_STACK_LINES);
    if (stack?.length) for (const line of stack) doc.text(line, { size: TYPE.small, color: muted, indent: 10, direction: 'ltr' });
  });
  return doc.build();
}

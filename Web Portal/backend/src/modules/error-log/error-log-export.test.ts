import { describe, expect, it } from 'vitest';
import { createErrorLogService } from './error-log-service';
import { createMemoryErrorLogRepository, type NewOccurrence } from './error-log-repository';
import { createMapStore } from './stack';
import { buildErrorLogMarkdown, buildErrorLogPdf, mdText, type ExportScope } from './error-log-export';
import { readPdfText } from '../../lib/pdf-read-text';

const NOW = new Date('2026-12-24T10:00:00Z');
const ALL: ExportScope = { kind: 'all', range: '30d', status: 'all', q: null };
const META = { generatedAt: NOW, timeZone: 'Asia/Muscat', generatedBy: 'Hana Test', company: null };

const occurrence = (n: number, over: Partial<NewOccurrence['event']> = {}, title = `TypeError: broken ${n}`): NewOccurrence => ({
  fingerprint: `f${n}`,
  kind: over.kind ?? 'ERROR',
  title,
  topFile: 'src/pages/BoardPage.tsx',
  topLine: 12,
  topFunction: 'BoardPage',
  event: { at: new Date(NOW.getTime() - n * 60_000), kind: 'ERROR', detail: 'error', message: title, stack: 'TypeError\n    at BoardPage (src/pages/BoardPage.tsx:12:3)', page: '/board', job: null, resource: null, value: null, count: 1, version: '1.53.0', browser: 'Chrome 143', system: 'Windows', screen: '1440x900', userId: 'u1', signedIn: true, ...over },
});
const setup = (exportRows?: number) => {
  const repo = createMemoryErrorLogRepository();
  const service = createErrorLogService({ repo, maps: createMapStore({ webRoot: null }), timeZone: 'Asia/Muscat', serverVersion: () => '1.53.0', collecting: async () => true, warn: () => {}, now: () => NOW, userNames: async () => new Map([['u1', 'Omar Example']]), limits: { exportRows } });
  return { repo, service };
};

describe('Error Log export: how long', () => {
  it('says how long a slow page took, the connection used and a stuck server', async () => {
    const { repo, service } = setup();
    await repo.record(occurrence(1, { kind: 'SLOW', detail: 'lcp', stack: null, value: 9_240 }, 'Slow to show the page'));
    await repo.record(occurrence(2, { kind: 'SLOW', detail: 'cls', stack: null, value: 0.31 }, 'The page jumped around'));
    await repo.record(occurrence(3, { kind: 'NETWORK', detail: 'way', value: 12_700, stack: 'Server-Timing: app;dur=60\nRequest-Timing: queue;dur=0, connect;dur=0, wait;dur=12700, download;dur=1\nRequest-Protocol: h2; before=h3\nServer-Stuck: stall;dur=1200' }, 'Requests were held up on the way'));
    const md = buildErrorLogMarkdown(await service.exportRows(ALL), ALL, META);
    expect(md).toContain('Took 9.2 s');
    expect(md).toContain('Jump score 0.31');
    expect(md).toContain('waiting for the first byte 12.7 s');
    expect(md).toContain('over h2 (the request before it: h3)');
    expect(md).toContain('waited while the server was busy 1.2 s');
    expect(md).not.toContain('Server-Timing');
  });
});

describe('Error Log export: which errors', () => {
  it('every matching error, past the page’s 100 rows, newest first, fixed ones too', async () => {
    const { repo, service } = setup();
    for (let i = 0; i < 230; i++) await repo.record(occurrence(i));
    await repo.setFixed(repo.groups[7]!.id, 'admin1', '1.53.0', NOW);
    const all = await service.exportRows({ kind: 'all', range: '30d', q: null, status: 'all' });
    expect(all.items).toHaveLength(230);
    expect(all.more).toBe(false);
    expect(all.items.map((i) => i.title)).toEqual(Array.from({ length: 230 }, (_, i) => `TypeError: broken ${i}`));
    expect((await service.exportRows({ kind: 'all', range: '30d', q: null, status: 'open' })).items).toHaveLength(229);
    expect((await service.exportRows({ kind: 'all', range: '30d', q: null, status: 'fixed' })).items.map((i) => i.title)).toEqual(['TypeError: broken 7']);
    expect((await service.exportRows({ kind: 'server', range: '30d', q: null, status: 'all' })).items).toEqual([]);
    expect((await service.exportRows({ kind: 'all', range: '30d', q: 'broken 229', status: 'all' })).items).toHaveLength(1);
  });

  it('keeps the newest three occurrences, with the person’s name', async () => {
    const { repo, service } = setup();
    for (let i = 5; i > 0; i--) await repo.record(occurrence(1, { at: new Date(NOW.getTime() - i * 60_000) }));
    const [g] = (await service.exportRows(ALL)).items;
    expect(g!.count).toBe(5);
    expect(g!.events.map((e) => e.at.getTime())).toEqual([1, 2, 3].map((i) => NOW.getTime() - i * 60_000));
    expect(g!.events[0]!.person).toEqual({ id: 'u1', name: 'Omar Example' });
  });

  it('says so when there are more than fit in a file', async () => {
    const { repo, service } = setup(120);
    for (let i = 0; i < 130; i++) await repo.record(occurrence(i));
    const r = await service.exportRows(ALL);
    expect(r.items).toHaveLength(120);
    expect(r.more).toBe(true);
    expect(buildErrorLogMarkdown(r, ALL, META)).toContain('There are more errors than fit in one file: these are the newest.');
  });
});

describe('Error Log export: the Markdown file', () => {
  it('says what it covers, then each error with its facts, occurrences and stack', async () => {
    const { repo, service } = setup();
    await repo.record(occurrence(1));
    await repo.record(occurrence(2, { kind: 'SERVER', detail: 'job', job: 'nightly-backup', page: null, resource: 'P2010 · code 1366', stack: null, userId: null, signedIn: false, browser: null, system: null, screen: null }, 'nightly backup failed'));
    const md = buildErrorLogMarkdown(await service.exportRows(ALL), ALL, META);
    expect(md).toContain('# Error Log\n\n- Exported: 24 Dec 2026, 14:00 · Hana Test\n- Shows: Last 30 days · All kinds · Fixed and not fixed\n- Errors in this file: 2');
    expect(md).toContain('## 1. TypeError: broken 1');
    expect(md).toContain('- **Page or job:** `/board`');
    expect(md).toContain('- **Where in the code:** `src/pages/BoardPage.tsx:12 (BoardPage)`');
    expect(md).toContain('Omar Example');
    expect(md).toContain('```text\nTypeError\n    at BoardPage (src/pages/BoardPage.tsx:12:3)\n```');
    expect(md).toContain('## 2. nightly backup failed');
    expect(md).toContain('- **Details:** `P2010 · code 1366`');
  });

  it('an error’s own text can’t add headings, links, pictures or HTML, or end its code block', async () => {
    expect(mdText('# a\n![x](http://e) <img src=x>')).toBe('\\# a \\!\\[x\\](http://e) \\<img src=x\\>');
    const { repo, service } = setup();
    await repo.record(occurrence(1, { stack: 'x\n```\n# not a heading' }));
    expect(buildErrorLogMarkdown(await service.exportRows(ALL), ALL, META)).toContain('````text\nx\n```\n# not a heading\n````');
  });

  it('nothing matches: the file says so', () => {
    expect(buildErrorLogMarkdown({ items: [], more: false }, { ...ALL, q: 'zzz' }, META)).toMatch(/Search: zzz[\s\S]*No errors match\./);
  });

  it('is in Arabic for a person who uses Arabic', () => {
    const md = buildErrorLogMarkdown({ items: [], more: false }, ALL, { ...META, lang: 'ar' });
    expect(md).not.toMatch(/Exported|Shows|No errors match/);
  });
});

describe('Error Log export: the PDF file', () => {
  it('lists every error and sets the newest out in full', async () => {
    const { repo, service } = setup();
    for (let i = 0; i < 160; i++) await repo.record(occurrence(i));
    const pdf = buildErrorLogPdf(await service.exportRows(ALL), ALL, META);
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    const text = readPdfText(pdf, { maxPages: 200 } as never).text.replace(/\s+/g, ' ');
    expect(text).toContain('160 errors');
    expect(text).toContain('TypeError: broken 159');
    expect(text).toContain('The newest 150 errors are set out here.');
    expect(text).toContain('Omar Example');
  });

  it('no errors: one page that says so', () => {
    const pdf = buildErrorLogPdf({ items: [], more: false }, ALL, META);
    expect(readPdfText(pdf).text).toContain('No errors match.');
  });
});

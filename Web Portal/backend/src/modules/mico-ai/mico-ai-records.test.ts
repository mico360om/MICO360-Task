import { describe, it, expect } from 'vitest';
import { createMicoAiTools, TOOL_NAMES } from './mico-ai-tools';
import { company, createMemoryMicoAiData, NOW, ADMIN, OMAR, SARA } from './mico-ai-data.fixture';
import AR_MAIN from '../../locales/ar/f-exports.json';
import AR_A from '../../locales/ar/f-exports-a.json';
import AR_B from '../../locales/ar/f-exports-b.json';
import { RECORD_TOOL_NAMES, REPORT_STATUS_WORDS, type AiReportRec, type MicoAiRecordsPort } from './mico-ai-records';
import type { StoredResult } from './mico-ai-types';

const AR: Record<string, unknown> = { ...AR_MAIN, ...AR_A, ...AR_B };
const rig = company().projects.find((p) => p.code === 'RIG')!;
const rec = (over: Partial<AiReportRec>): AiReportRec => ({ id: 'mr1', kind: 'PROJECT', name: rig.name, month: '2026-10', status: 'DRAFT', dueOn: '2026-11-05', overdue: false, role: { submitter: true, reviewer: false }, ...over });

function setup(reports: AiReportRec[] = [rec({}), rec({ id: 'mr2', month: '2026-09', status: 'APPROVED' }), rec({ id: 'mr3', kind: 'DEPARTMENT', name: 'Engineering', status: 'SUBMITTED', role: { submitter: false, reviewer: true } }), rec({ id: 'mr4', month: '2026-08', status: 'RETURNED', overdue: true })]) {
  const asked: Array<{ who: string; q: unknown }> = [];
  const records: MicoAiRecordsPort = {
    monthlyReports: async (v, q) => (asked.push({ who: v.userId, q }), reports),
    departments: async (v) => (asked.push({ who: v.userId, q: null }), [
      { id: 'd1', name: 'Engineering', code: 'ENG', scope: 'company', companyName: 'Contoso', heads: [{ name: 'Omar Said' }], people: 4, projects: 2 },
      { id: 'd2', name: 'Finance', code: null, scope: 'shared', companyName: null, heads: [], people: 1, projects: 0 },
    ]),
  };
  return { asked, t: createMicoAiTools({ data: createMemoryMicoAiData(company()), timeZone: 'Asia/Muscat', now: () => NOW, records }) };
}
const ids = (r: { rows: Array<{ ref: { id: string } | null }> }) => r.rows.map((x) => x.ref!.id);

describe('MICO AI: monthly reports and departments', () => {
  it('both lookups join only when wired, read-only and short', () => {
    const { t } = setup();
    expect(t.catalogue.map((c) => c.name)).toEqual([...TOOL_NAMES, ...RECORD_TOOL_NAMES]);
    for (const c of t.catalogue.filter((x) => (RECORD_TOOL_NAMES as readonly string[]).includes(x.name))) expect(`${c.purpose} ${c.args}`.length).toBeLessThan(200);
  });

  it('a project’s reports are asked for that project, as the person asking, with a link to each', async () => {
    const { t, asked } = setup();
    const r = await t.run(OMAR, 'monthly_reports', { project: 'RIG', month: '2026-10' });
    expect(r.error).toBeUndefined();
    expect(asked).toEqual([{ who: OMAR.userId, q: { month: '2026-10', projectId: rig.id, scope: 'all' } }]);
    expect(r.rows[0]).toEqual({ ref: { type: 'page', id: 'mr1', label: `${rig.name} · 2026-10`, url: '/monthly-reports/mr1' }, values: { name: rig.name, kind: 'Project', month: '2026-10', status: 'Draft', due: '2026-11-05', overdue: 'No', yourPart: 'Writes it' } });
  });

  it('to fill in, to review, overdue and approved', async () => {
    const { t, asked } = setup();
    expect(ids(await t.run(SARA, 'monthly_reports', { show: 'to fill' }))).toEqual(['mr1', 'mr4']);
    expect(ids(await t.run(SARA, 'monthly_reports', { show: 'to_review' }))).toEqual(['mr3']);
    expect(ids(await t.run(SARA, 'monthly_reports', { show: 'overdue' }))).toEqual(['mr4']);
    expect(ids(await t.run(SARA, 'monthly_reports', { show: 'approved' }))).toEqual(['mr2']);
    expect(asked.map((x) => (x.q as { scope: string }).scope)).toEqual(['mine', 'review', 'all', 'all']);
    expect(ids(await t.run(SARA, 'monthly_reports', { department: 'engin' }))).toEqual(['mr3']);
  });

  it('a project the person can’t see is not named, and nothing is read', async () => {
    const { t, asked } = setup();
    expect((await t.run(OMAR, 'monthly_reports', { project: 'FAL' })).error).toMatch(/No project you can see/);
    expect(asked).toEqual([]);
  });

  it('an empty answer says only the person’s own reports were looked at', async () => {
    const r = await setup([]).t.run(OMAR, 'monthly_reports', {});
    expect(JSON.stringify(r.details)).toMatch(/Never say that no others exist/);
  });

  it('departments, by name or code; bad arguments are said', async () => {
    const { t } = setup();
    expect((await t.run(ADMIN, 'departments', { name: 'eng' })).rows.map((x) => x.values)).toEqual([{ name: 'Engineering', company: 'Contoso', heads: 'Omar Said', people: 4, projects: 2 }]);
    expect((await t.run(ADMIN, 'departments', {})).total).toBe(2);
    expect((await t.run(ADMIN, 'monthly_reports', { month: 'December' })).error).toMatch(/Check the arguments: month/);
  });

  it('its headings and words have Arabic for the PDF report', async () => {
    const { t } = setup();
    const results = [await t.run(ADMIN, 'monthly_reports', {}), await t.run(ADMIN, 'departments', {})];
    const words = [...results.flatMap((r) => [r.title, ...r.columns.map((c) => c.label)]), ...Object.values(REPORT_STATUS_WORDS)];
    expect(words.filter((w) => !(w in AR))).toEqual([]);
  });

  it('kept results are never reused: a status or a part may have changed', async () => {
    const { t } = setup();
    const r = await t.run(ADMIN, 'monthly_reports', {});
    expect(await t.recheck(ADMIN, [{ ...r, id: 'r1' } as StoredResult])).toEqual([]);
  });
});

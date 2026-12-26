import { describe, it, expect } from 'vitest';
import type { AiJobRecord, NewAiJob } from '../ai-jobs/ai-job-store';
import { createManagementService, type ManagementServiceDeps } from './management-service';
import { createMemoryReportStore, type MemoryReportSeed } from './memory-report-store';
import type { ReportFigures } from './report-figures';
import type { ReportViewer } from './report-service';
import type { ManagementContent } from './consolidate';
import type { ManagementSummary } from './summary-ai';
import type { TemplateSection } from './template-rules';

const ZONE = 'Asia/Muscat';
const SECTIONS: TemplateSection[] = [
  {
    id: 's1',
    title: 'Progress',
    fields: [
      { id: 'f_rev', type: 'MONEY', label: 'Revenue', required: false, better: 'HIGHER' },
      { id: 'f_done', type: 'LONG_TEXT', label: 'What was achieved', required: true },
    ],
  },
];
const figures = (over: Partial<ReportFigures> = {}): ReportFigures => ({
  tasks: { opened: 4, finished: 5, overdue: 1, onTimePct: 80 },
  milestones: { due: 2, finished: 1 },
  health: { rag: 'GREEN', reasons: [] },
  risks: [],
  meetings: { held: 3, openActions: 2 },
  inspections: { done: 2, failedItems: 1 },
  kpis: [],
  projectKpis: [],
  ...over,
});

const ADMIN: ReportViewer = { id: 'admin1', roles: ['ADMIN'] };
const staff = (id: string): ReportViewer => ({ id, roles: ['EMPLOYEE'] });
const manager = (id: string): ReportViewer => ({ id, roles: ['MANAGER'] });

const rep = (id: string, target: string, status: MemoryReportSeed['status'], over: Partial<MemoryReportSeed> = {}): MemoryReportSeed => {
  const [kind, tid] = target.split(':') as [string, string];
  return {
    id,
    templateId: 'tpl',
    structure: SECTIONS,
    assignmentId: 'a1',
    targetKey: target,
    kind: kind === 'project' ? 'PROJECT' : 'DEPARTMENT',
    projectId: kind === 'project' ? tid : null,
    departmentId: kind === 'department' ? tid : null,
    month: '2027-03',
    status,
    dueOn: '2027-04-05',
    figures: figures(),
    figuresFinal: status === 'APPROVED',
    answers: { f_rev: 1200, f_done: '<p>Level 3 handed over.</p>' },
    version: 2,
    ...over,
  };
};

/** Muscat 08:00 on a day. */
const at = (day: string) => new Date(`${day}T04:00:00Z`);

function world(opts: { reports?: MemoryReportSeed[]; aiReady?: boolean; withAi?: boolean } = {}) {
  let now = at('2027-04-03');
  const mem = createMemoryReportStore({
    companies: [
      { id: 'co-c', name: 'Contoso', active: true },
      { id: 'co-f', name: 'Fabrikam', active: true },
      { id: 'co-x', name: 'Northwind', active: false },
    ],
    projects: [
      { id: 'p1', code: 'CHQ', name: 'Contoso HQ', live: true, companyIds: ['co-c', 'co-f'], managerIds: [] },
      { id: 'p2', code: 'FTW', name: 'Fabrikam Tower', live: true, companyIds: ['co-f'], managerIds: [] },
      { id: 'p3', code: 'NWD', name: 'Northwind Depot', live: true, companyIds: ['co-x'], managerIds: [] },
    ],
    departments: [
      { id: 'eng', name: 'Engineering', active: true, companyId: 'co-c', headIds: [] },
      { id: 'hr', name: 'Shared Services', active: true, companyId: null, headIds: [] },
    ],
    people: ['admin1', 'admin2', 'mgrC', 'mgrF', 'user1', 'user2', 'member'].map((id) => ({ id, name: `Acme ${id}`, active: true, client: false })),
    managers: { 'co-c': ['mgrC'], 'co-f': ['mgrF'] },
    admins: ['admin1', 'admin2'],
    templates: [{ id: 'tpl', name: 'Monthly', sections: SECTIONS }],
    reports: opts.reports ?? [],
    clock: () => now,
  });
  const jobs: NewAiJob[] = [];
  const cancelled: string[] = [];
  const audits: Array<{ action: string; userId: string | null }> = [];
  const notices: Array<{ userId: string; type: string; body?: string | null; entityId?: string | null }> = [];
  let aiReady = opts.aiReady ?? true;
  let answer = '{}';
  const chats: Array<{ userId: string; prompt: string }> = [];
  const deps: ManagementServiceDeps = {
    store: mem.store,
    zone: ZONE,
    now: () => now,
    langOf: async (id) => (id === 'admin2' ? 'ar' : 'en'),
    audit: async (e) => void audits.push({ action: e.action, userId: e.userId }),
    notify: async (n) => void notices.push(n),
    ...(opts.withAi === false
      ? {}
      : {
          ai: {
            ready: async () => aiReady,
            chat: async (call, who) => {
              chats.push({ userId: who.userId, prompt: call.prompt });
              return answer;
            },
          },
          jobs: {
            enqueue: async (job) => {
              jobs.push(job);
              return { job: { id: `job${jobs.length}` } };
            },
            cancel: async (_kind, subjectId) => void cancelled.push(subjectId),
          },
        }),
  };
  const svc = createManagementService(deps);
  /** Runs the queued AI job the way the job runner would. */
  async function runJob(job: NewAiJob) {
    const record = { id: 'job-x', kind: job.kind, subjectId: job.subjectId, requestedById: job.requestedById, input: job.input } as unknown as AiJobRecord;
    const result = await svc.summaryJob.run(record, new AbortController().signal);
    return svc.summaryJob.save(record, result);
  }
  return {
    mem,
    svc,
    jobs,
    cancelled,
    audits,
    notices,
    chats,
    runJob,
    setNow: (d: string) => (now = at(d)),
    setAnswer: (a: unknown) => (answer = JSON.stringify(a)),
    setAiReady: (on: boolean) => (aiReady = on),
    settings: (scopeKey: string, s: { consolidationDay?: number; autoBuild?: boolean; autoById?: string | null; autoAi?: boolean; autoAiById?: string | null }, dist: Array<{ kind: 'ADMINS' | 'MANAGERS' | 'USER'; userId: string | null }> = []) =>
      mem.store.saveSettings({ scopeKey, consolidationDay: s.consolidationDay ?? 10, autoBuild: s.autoBuild ?? true, autoSend: false, autoById: s.autoById ?? null, autoAi: s.autoAi ?? false, autoAiById: s.autoAiById ?? null }, dist),
  };
}

const contentOf = (m: { content: unknown }) => m.content as ManagementContent;

describe('automatic building (autoRun)', () => {
  it('no reports: nothing is built and no AI job is queued', async () => {
    const w = world();
    expect(await w.svc.autoRun('2027-04-10')).toEqual([]);
    expect(w.mem.management()).toEqual([]);
    expect(w.jobs).toEqual([]);
    await expect(w.svc.build(ADMIN, 'company:co-c', '2027-03')).rejects.toMatchObject({ status: 409 });
  });

  it('once every report of a scope is approved: version 1, and a second sweep makes no version 2', async () => {
    const w = world({ reports: [rep('hq', 'project:p1', 'APPROVED'), rep('tw', 'project:p2', 'DRAFT')] });
    const built = await w.svc.autoRun('2027-04-03');
    // Contoso has only Contoso HQ (approved); Fabrikam and All companies still wait for Fabrikam Tower.
    expect(built.map((b) => `${b.scopeKey}@${b.version}`)).toEqual(['company:co-c@1']);
    expect(await w.svc.autoRun('2027-04-03')).toEqual([]);
    expect(w.mem.management()).toHaveLength(1);
    const m = w.mem.management()[0]!;
    expect(m).toMatchObject({ builtAuto: true, builtById: null, summarySource: 'plain', companyId: 'co-c' });
    // Plain only: nobody switched automatic building on.
    expect(w.jobs).toEqual([]);
  });

  it('a reopened and re-approved report makes version 2; version 1 is kept', async () => {
    const w = world({ reports: [rep('hq', 'project:p1', 'APPROVED')] });
    await w.svc.autoRun('2027-04-03');
    w.mem.patchReport('hq', { status: 'RETURNED', reopenCount: 1 });
    expect(await w.svc.autoRun('2027-04-04')).toEqual([]);
    w.mem.patchReport('hq', { status: 'APPROVED', answers: { f_rev: 1500 } });
    const built = await w.svc.autoRun('2027-04-05');
    expect(built.map((b) => `${b.scopeKey}@${b.version}`).sort()).toEqual(['all@2', 'company:co-c@2', 'company:co-f@2']);
    const both = w.mem.management().filter((m) => m.scopeKey === 'company:co-c');
    expect(both.map((m) => m.version).sort()).toEqual([1, 2]);
    expect(contentOf(both.find((m) => m.version === 2)!).projects[0]!.numbers[0]!.value).toBe(1500);
    expect(contentOf(both.find((m) => m.version === 1)!).projects[0]!.numbers[0]!.value).toBe(1200);
  });

  it('on the consolidation day it builds with whatever is approved and lists what is missing', async () => {
    const w = world({ reports: [rep('hq', 'project:p1', 'APPROVED'), rep('tw', 'project:p2', 'DRAFT')] });
    await w.settings('company:co-f', { consolidationDay: 12 });
    await w.svc.autoRun('2027-04-09');
    expect(w.mem.management().map((m) => m.scopeKey)).toEqual(['company:co-c']);
    const on10 = await w.svc.autoRun('2027-04-10');
    expect(on10.map((b) => b.scopeKey)).toEqual(['all']);
    const on12 = await w.svc.autoRun('2027-04-12');
    expect(on12.map((b) => b.scopeKey)).toEqual(['company:co-f']);
    const f = contentOf(w.mem.management().find((m) => m.scopeKey === 'company:co-f')!);
    expect(f.missing).toEqual([expect.objectContaining({ target: expect.objectContaining({ key: 'project:p2', name: 'Fabrikam Tower' }), status: 'DRAFT', overdue: true })]);
    expect(f.projects.map((p) => p.name)).toEqual(['Contoso HQ']);
    // Nothing changed since: no new versions.
    expect(await w.svc.autoRun('2027-04-13')).toEqual([]);
  });

  it('automatic building switched off: nothing for that scope', async () => {
    const w = world({ reports: [rep('hq', 'project:p1', 'APPROVED')] });
    await w.settings('company:co-c', { autoBuild: false });
    const built = await w.svc.autoRun('2027-04-10');
    expect(built.map((b) => b.scopeKey).sort()).toEqual(['all', 'company:co-f']);
  });

  it('a project in two companies is in both, and once in All companies; a shared department only in All companies; an inactive company has none', async () => {
    const w = world({ reports: [rep('hq', 'project:p1', 'APPROVED'), rep('hr', 'department:hr', 'APPROVED'), rep('eng', 'department:eng', 'APPROVED'), rep('nw', 'project:p3', 'APPROVED')] });
    await w.svc.autoRun('2027-04-03');
    const by = (k: string) => contentOf(w.mem.management().find((m) => m.scopeKey === k)!);
    expect(w.mem.management().map((m) => m.scopeKey).sort()).toEqual(['all', 'company:co-c', 'company:co-f']);
    expect(by('company:co-c').projects.map((p) => p.name)).toEqual(['Contoso HQ']);
    expect(by('company:co-c').departments.map((d) => d.name)).toEqual(['Engineering']);
    expect(by('company:co-f').projects.map((p) => p.name)).toEqual(['Contoso HQ']);
    expect(by('company:co-f').departments).toEqual([]);
    expect(by('all').projects.map((p) => p.name)).toEqual(['Contoso HQ', 'Northwind Depot']);
    expect(by('all').departments.map((d) => d.name)).toEqual(['Engineering', 'Shared Services']);
    expect(by('all').kpis.find((t) => t.key === 'projects')!.value).toBe(2);
    expect(by('all').kpis.find((t) => t.key === 'tasksFinished')!.value).toBe(10);
  });

  it('the AI switch off (the default): automatic builds are plain — no AI job, even when an administrator switched automatic building on', async () => {
    const w = world({ reports: [rep('hq', 'project:p1', 'APPROVED')] });
    await w.settings('company:co-c', { autoById: 'admin2' });
    const built = await w.svc.autoRun('2027-04-03');
    expect(built.length).toBeGreaterThan(0);
    expect(w.jobs).toEqual([]);
    for (const m of w.mem.management()) expect(m).toMatchObject({ builtAuto: true, summarySource: 'plain' });
  });

  it('the AI switch on: the AI job is requested by the administrator who switched it on (in their language)', async () => {
    const w = world({ reports: [rep('hq', 'project:p1', 'APPROVED')] });
    await w.settings('company:co-c', { autoById: 'admin1', autoAi: true, autoAiById: 'admin2' });
    await w.settings('company:co-f', { autoAi: true, autoAiById: 'user1' }); // not an administrator (any more): plain only
    await w.svc.autoRun('2027-04-03');
    expect(w.jobs.map((j) => [j.kind, j.requestedById, (j.input as { lang: string }).lang])).toEqual([['monthly-summary', 'admin2', 'ar']]);
    const m = w.mem.management().find((x) => x.scopeKey === 'company:co-c')!;
    expect(w.jobs[0]!.subjectId).toBe(m.id);
    expect(m.summaryLang).toBe('ar');
  });
});

describe('building by an administrator', () => {
  it('always a new version, a plain summary at once, the AI job for the builder, audited', async () => {
    const w = world({ reports: [rep('hq', 'project:p1', 'APPROVED'), rep('tw', 'project:p2', 'SUBMITTED')] });
    const v1 = await w.svc.build(ADMIN, 'company:co-f', '2027-03');
    const v2 = await w.svc.build(ADMIN, 'company:co-f', '2027-03');
    expect([v1.version, v2.version]).toEqual([1, 2]);
    expect(v1).toMatchObject({ summarySource: 'plain', builtAuto: false, aiMarked: false });
    expect((v1.summary as ManagementSummary).highlights.length).toBeGreaterThan(0);
    expect(w.jobs.map((j) => [j.kind, j.subjectId, j.requestedById])).toEqual([
      ['monthly-summary', v1.id, 'admin1'],
      ['monthly-summary', v2.id, 'admin1'],
    ]);
    expect(w.audits.filter((a) => a.action === 'management.build')).toHaveLength(2);
    expect(v1.content.missing.map((m) => m.target.name)).toEqual(['Fabrikam Tower']);
  });

  it('refused to anyone who doesn’t run that scope, and for a scope that isn’t an active company', async () => {
    const w = world({ reports: [rep('hq', 'project:p1', 'APPROVED')] });
    await expect(w.svc.build(manager('mgrF'), 'company:co-c', '2027-03')).rejects.toMatchObject({ status: 403 });
    await expect(w.svc.build(manager('mgrC'), 'all', '2027-03')).rejects.toMatchObject({ status: 403 });
    await expect(w.svc.build(staff('member'), 'company:co-c', '2027-03')).rejects.toMatchObject({ status: 403 });
    await expect(w.svc.build({ id: 'admin1', roles: ['ADMIN'], managerView: true }, 'company:co-c', '2027-03')).rejects.toMatchObject({ status: 403 });
    await expect(w.svc.build(ADMIN, 'company:co-x', '2027-03')).rejects.toMatchObject({ status: 404 });
    await expect(w.svc.build(ADMIN, 'company:co-c', '2027-13')).rejects.toMatchObject({ status: 400 });
  });

  it('AI off: the plain summary, no job', async () => {
    const w = world({ reports: [rep('hq', 'project:p1', 'APPROVED')], aiReady: false });
    const m = await w.svc.build(ADMIN, 'company:co-c', '2027-03');
    expect(m.summarySource).toBe('plain');
    expect(w.jobs).toEqual([]);
    const w2 = world({ reports: [rep('hq', 'project:p1', 'APPROVED')], withAi: false });
    expect((await w2.svc.build(ADMIN, 'company:co-c', '2027-03')).summarySource).toBe('plain');
  });
});

describe('the AI summary job (Review Focus 5)', () => {
  it('an invented number or an unknown source is replaced by the plain item; the rest is kept and cached', async () => {
    const w = world({ reports: [rep('hq', 'project:p1', 'APPROVED')] });
    const m = await w.svc.build(ADMIN, 'company:co-c', '2027-03');
    const plain = m.summary as ManagementSummary;
    w.setAnswer({
      highlights: [{ text: 'Revenue rose 42%.', kind: 'project', id: 'p1' }, { text: 'Contoso HQ finished 5 tasks.', kind: 'project', id: 'p1' }],
      risks: [{ text: 'Acme Plaza is behind.', kind: 'project', id: 'p-acme' }],
    });
    expect(await w.runJob(w.jobs[0]!)).toEqual({ outcome: 'SAVED' });
    expect(w.chats[0]!.userId).toBe('admin1');
    const after = await w.svc.get(ADMIN, m.id);
    const s = after.summary as ManagementSummary;
    expect(after.summarySource).toBe('ai');
    expect(after.aiMarked).toBe(true);
    expect(s.highlights[0]).toEqual(plain.highlights[0]);
    expect(s.highlights[1]).toEqual({ text: 'Contoso HQ finished 5 tasks.', source: { kind: 'project', id: 'p1', name: 'Contoso HQ' } });
    expect(s.risks[0]).toEqual(plain.risks[0]);
    expect(w.mem.summaryCacheSize()).toBe(1);
  });

  it('an answer with nothing usable fails the job; the plain summary stays', async () => {
    const w = world({ reports: [rep('hq', 'project:p1', 'APPROVED')] });
    const m = await w.svc.build(ADMIN, 'company:co-c', '2027-03');
    w.setAnswer({ highlights: [{ text: 'Revenue rose 42%.', kind: 'project', id: 'p1' }] });
    await expect(w.runJob(w.jobs[0]!)).rejects.toMatchObject({ status: 422 });
    expect((await w.svc.get(ADMIN, m.id)).summarySource).toBe('plain');
  });

  it('a rebuild with the same figures uses the cache: no AI job', async () => {
    const w = world({ reports: [rep('hq', 'project:p1', 'APPROVED')] });
    await w.svc.build(ADMIN, 'company:co-c', '2027-03');
    w.setAnswer({ highlights: [{ text: 'Contoso HQ finished 5 tasks.', kind: 'project', id: 'p1' }] });
    await w.runJob(w.jobs[0]!);
    const again = await w.svc.build(ADMIN, 'company:co-c', '2027-03');
    expect(again.version).toBe(2);
    expect(again.summarySource).toBe('ai');
    expect((again.summary as ManagementSummary).highlights[0]!.text).toBe('Contoso HQ finished 5 tasks.');
    expect(w.jobs).toHaveLength(1);
    expect(w.chats).toHaveLength(1);
  });
});

describe('review fixes (round 1)', () => {
  const cacheIt = async (w: ReturnType<typeof world>) => {
    await w.svc.build(ADMIN, 'company:co-c', '2027-03');
    w.setAnswer({ highlights: [{ text: 'Contoso HQ finished 5 tasks.', kind: 'project', id: 'p1' }] });
    expect(await w.runJob(w.jobs[0]!)).toEqual({ outcome: 'SAVED' });
    expect(w.mem.summaryCacheSize()).toBe(1);
  };

  it('a cached AI summary is not used when AI is off', async () => {
    const w = world({ reports: [rep('hq', 'project:p1', 'APPROVED')] });
    await cacheIt(w);
    w.setAiReady(false);
    const again = await w.svc.build(ADMIN, 'company:co-c', '2027-03');
    expect(again).toMatchObject({ version: 2, summarySource: 'plain', aiMarked: false });
    expect(w.jobs).toHaveLength(1);
    const r = await w.svc.regenerate(ADMIN, again.id, 'en');
    expect(r).toMatchObject({ summarySource: 'plain', aiMarked: false });
  });

  it('a cached AI summary is not used for an automatic build with nobody who switched it on', async () => {
    const w = world({ reports: [rep('hq', 'project:p1', 'APPROVED')] });
    await cacheIt(w);
    // The same facts (a reopen and approval again changes the inputs, not the words), autoById null.
    w.mem.patchReport('hq', { reopenCount: 1 });
    await w.svc.autoRun('2027-04-03');
    const c = w.mem.management().filter((m) => m.scopeKey === 'company:co-c').sort((a, b) => b.version - a.version)[0]!;
    expect(c).toMatchObject({ version: 2, builtAuto: true, summarySource: 'plain' });
    // Automatic building switched on by an administrator, AI switch still off: still plain.
    await w.settings('company:co-c', { autoById: 'admin1' });
    w.mem.patchReport('hq', { reopenCount: 2 });
    await w.svc.autoRun('2027-04-04');
    expect(w.mem.management().filter((m) => m.scopeKey === 'company:co-c').sort((a, b) => b.version - a.version)[0]).toMatchObject({ version: 3, summarySource: 'plain' });
    // The AI switch on by an active administrator: the cache may be used.
    await w.settings('company:co-c', { autoById: 'admin1', autoAi: true, autoAiById: 'admin1' });
    w.mem.patchReport('hq', { reopenCount: 3 });
    await w.svc.autoRun('2027-04-05');
    const c4 = w.mem.management().filter((m) => m.scopeKey === 'company:co-c').sort((a, b) => b.version - a.version)[0]!;
    expect(c4).toMatchObject({ version: 4, summarySource: 'ai' });
  });

  it('a report reopened two months later: nothing while it waits, version 2 once approved again', async () => {
    const w = world({ reports: [rep('hq', 'project:p1', 'APPROVED')] });
    await w.svc.autoRun('2027-04-03');
    expect(w.mem.management()).toHaveLength(3);
    w.setNow('2027-05-15');
    w.mem.patchReport('hq', { status: 'RETURNED', reopenCount: 1 });
    expect(await w.svc.autoRun('2027-05-15')).toEqual([]);
    w.mem.patchReport('hq', { status: 'UNDER_REVIEW' });
    expect(await w.svc.autoRun('2027-05-16')).toEqual([]);
    w.mem.patchReport('hq', { status: 'APPROVED', approvedAt: at('2027-05-17'), answers: { f_rev: 1500 } });
    const built = await w.svc.autoRun('2027-05-17');
    expect(built.map((b) => `${b.scopeKey}@${b.month}@${b.version}`).sort()).toEqual(['all@2027-03@2', 'company:co-c@2027-03@2', 'company:co-f@2027-03@2']);
    expect(await w.svc.autoRun('2027-05-18')).toEqual([]);
  });

  it('an earlier month without a version is not built; one more than 12 months back is left alone', async () => {
    const w = world({ reports: [rep('hq', 'project:p1', 'APPROVED')] });
    // Never consolidated (built neither in April nor since): not built late.
    expect(await w.svc.autoRun('2027-06-01')).toEqual([]);
    await w.svc.autoRun('2027-04-03');
    w.mem.patchReport('hq', { status: 'APPROVED', reopenCount: 1, approvedAt: at('2028-04-01') });
    // 2027-03 is 13 months before April 2028: untouched.
    expect(await w.svc.autoRun('2028-04-10')).toEqual([]);
    // 12 months before March 2028: looked at again.
    expect((await w.svc.autoRun('2028-03-10')).map((b) => b.version)).toEqual([2, 2, 2]);
  });

  it('after the consolidation day a reopened report makes no in-between version listing it as missing', async () => {
    const w = world({ reports: [rep('hq', 'project:p1', 'APPROVED'), rep('tw', 'project:p2', 'DRAFT')] });
    expect((await w.svc.autoRun('2027-04-10')).map((b) => b.scopeKey)).toEqual(['company:co-c', 'company:co-f', 'all']);
    w.mem.patchReport('hq', { status: 'RETURNED', reopenCount: 1 });
    expect(await w.svc.autoRun('2027-04-11')).toEqual([]);
    w.mem.patchReport('hq', { status: 'APPROVED', approvedAt: at('2027-04-12') });
    expect((await w.svc.autoRun('2027-04-12')).map((b) => b.version)).toEqual([2, 2, 2]);
    const f2 = w.mem.management().find((m) => m.scopeKey === 'company:co-f' && m.version === 2)!;
    expect(contentOf(f2).missing.map((m) => m.target.name)).toEqual(['Fabrikam Tower']);
  });
});

describe('editing and regenerating the summary', () => {
  it('an edit is kept as edited (from AI when it was), and a late AI answer never overwrites it', async () => {
    const w = world({ reports: [rep('hq', 'project:p1', 'APPROVED')] });
    const m = await w.svc.build(ADMIN, 'company:co-c', '2027-03');
    const edited = { highlights: [{ text: 'A strong month for Contoso HQ.', source: { kind: 'project', id: 'p1' } }], challenges: [], risks: [], delays: [], recommendations: [] };
    const e = await w.svc.editSummary(ADMIN, m.id, edited);
    expect(e).toMatchObject({ summarySource: 'edited', aiMarked: false });
    w.setAnswer({ highlights: [{ text: 'Contoso HQ finished 5 tasks.', kind: 'project', id: 'p1' }] });
    expect(await w.runJob(w.jobs[0]!)).toEqual({ outcome: 'DISCARDED' });
    expect(((await w.svc.get(ADMIN, m.id)).summary as ManagementSummary).highlights[0]!.text).toBe('A strong month for Contoso HQ.');
    await expect(w.svc.editSummary(staff('user1'), m.id, edited)).rejects.toMatchObject({ status: 404 });
    await expect(w.svc.editSummary(ADMIN, m.id, { highlights: [{ text: 'x', source: { kind: 'project', id: 'p-acme' } }] })).rejects.toMatchObject({ status: 400 });
  });

  it('editing an AI summary keeps "Prepared with AI"', async () => {
    const w = world({ reports: [rep('hq', 'project:p1', 'APPROVED')] });
    const m = await w.svc.build(ADMIN, 'company:co-c', '2027-03');
    w.setAnswer({ highlights: [{ text: 'Contoso HQ finished 5 tasks.', kind: 'project', id: 'p1' }] });
    await w.runJob(w.jobs[0]!);
    const e = await w.svc.editSummary(ADMIN, m.id, { highlights: [{ text: 'Contoso HQ finished 5 tasks on time.', source: { kind: 'project', id: 'p1' } }] });
    expect(e).toMatchObject({ summarySource: 'edited', aiMarked: true });
  });

  it('regenerate in Arabic: the plain Arabic summary at once, the old job cancelled, a new one in Arabic', async () => {
    const w = world({ reports: [rep('hq', 'project:p1', 'APPROVED')] });
    const m = await w.svc.build(ADMIN, 'company:co-c', '2027-03');
    const r = await w.svc.regenerate(ADMIN, m.id, 'ar');
    expect(r).toMatchObject({ summarySource: 'plain', summaryLang: 'ar', version: 1 });
    expect(JSON.stringify(r.summary)).toMatch(/[؀-ۿ]/);
    expect(w.cancelled).toEqual([m.id]);
    expect(w.jobs.map((j) => (j.input as { lang: string }).lang)).toEqual(['en', 'ar']);
    // The English job finishing late is not kept over the Arabic summary.
    w.setAnswer({ highlights: [{ text: 'Contoso HQ finished 5 tasks.', kind: 'project', id: 'p1' }] });
    expect(await w.runJob(w.jobs[0]!)).toEqual({ outcome: 'DISCARDED' });
    await expect(w.svc.regenerate(staff('member'), m.id, 'en')).rejects.toMatchObject({ status: 404 });
  });
});

describe('who sees a consolidated report', () => {
  async function seen() {
    const w = world({ reports: [rep('hq', 'project:p1', 'APPROVED'), rep('hr', 'department:hr', 'APPROVED')] });
    await w.settings('company:co-c', {}, [{ kind: 'USER', userId: 'user1' }]);
    await w.settings('company:co-f', {}, [{ kind: 'MANAGERS', userId: null }, { kind: 'ADMINS', userId: null }]);
    await w.settings('all', {}, [{ kind: 'USER', userId: 'user2' }]);
    await w.svc.autoRun('2027-04-03');
    for (const m of w.mem.management()) await w.svc.approve(ADMIN, m.id, m.rev);
    const id = (k: string) => w.mem.management().find((m) => m.scopeKey === k)!.id;
    return { w, c: id('company:co-c'), f: id('company:co-f'), all: id('all') };
  }

  it('the distribution table', async () => {
    const { w, c, f, all } = await seen();
    const sees = async (v: ReportViewer, id: string) => w.svc.get(v, id).then(() => true, (err: { status?: number }) => (err.status === 404 ? false : Promise.reject(err)));
    const table: Array<[string, ReportViewer, boolean, boolean, boolean]> = [
      ['administrator', ADMIN, true, true, true],
      ['named person on Contoso', staff('user1'), true, false, false],
      ['named person on All companies', staff('user2'), false, false, true],
      ['Fabrikam Manager (MANAGERS on Fabrikam)', manager('mgrF'), false, true, false],
      ['Contoso Manager not on any list (runs their company’s report)', manager('mgrC'), true, false, false],
      ['project member', staff('member'), false, false, false],
      ['client', { id: 'user1', roles: ['CLIENT'] }, false, false, false],
      ['administrator in Manager View', { id: 'admin2', roles: ['ADMIN'], managerView: true }, false, false, false],
    ];
    for (const [who, v, sc, sf, sa] of table) {
      expect([await sees(v, c), await sees(v, f), await sees(v, all)], who).toEqual([sc, sf, sa]);
    }
    expect((await w.svc.list(staff('user1'))).map((r) => r.scopeKey)).toEqual(['company:co-c']);
    expect((await w.svc.list(manager('mgrC'))).map((r) => r.scopeKey)).toEqual(['company:co-c']);
    expect(await w.svc.list({ ...manager('mgrC'), pick: 'co-f' })).toEqual([]);
    expect((await w.svc.list(ADMIN)).map((r) => r.scopeKey).sort()).toEqual(['all', 'company:co-c', 'company:co-f']);
    await expect(w.svc.versions(manager('mgrC'), f)).rejects.toMatchObject({ status: 404 });
    // A picked company narrows the list to its own consolidated report ('All companies' waits for no pick).
    expect((await w.svc.list({ ...ADMIN, pick: 'co-f' })).map((r) => r.scopeKey)).toEqual(['company:co-f']);
    expect(await w.svc.list({ ...staff('user1'), pick: 'co-f' })).toEqual([]);
    expect((await w.svc.list({ ...staff('user1'), pick: 'co-c' })).map((r) => r.scopeKey)).toEqual(['company:co-c']);
  });

  it('the list shows the newest version per scope and month; versions lists them all', async () => {
    const { w, c } = await seen();
    const v2 = await w.svc.build(ADMIN, 'company:co-c', '2027-03');
    // Version 2 is a draft: only administrators see it; the list goes on reading version 1.
    expect((await w.svc.list(staff('user1'))).map((r) => [r.id, r.version, r.versions])).toEqual([[c, 1, 1]]);
    expect((await w.svc.list(ADMIN)).filter((r) => r.scopeKey === 'company:co-c').map((r) => [r.version, r.state])).toEqual([[2, 'DRAFT']]);
    await expect(w.svc.get(staff('user1'), v2.id)).rejects.toMatchObject({ status: 404 });
    expect((await w.svc.versions(staff('user1'), c)).map((r) => r.version)).toEqual([1]);
    expect(await w.svc.get(ADMIN, v2.id)).toMatchObject({ newestVersion: 2, newestApproved: 1 });
    await w.svc.approve(ADMIN, v2.id, v2.rev);
    const list = await w.svc.list(staff('user1'));
    expect(list.map((r) => [r.id, r.version, r.versions])).toEqual([[v2.id, 2, 2]]);
    expect((await w.svc.versions(staff('user1'), c)).map((r) => r.version)).toEqual([2, 1]);
    const one = await w.svc.get(staff('user1'), c);
    expect(one.can).toEqual({ edit: false, approve: false, askApproval: false, build: false, send: false, openReports: false });
    expect(one.newestVersion).toBe(2);
    expect(JSON.stringify(one.content)).not.toContain('workload');
  });

  it('whoever runs the report gets the recipient count of its list (for the Send confirm); nobody else does', async () => {
    const { w, c, f, all } = await seen();
    // Contoso: one named person. Fabrikam: every administrator + its Managers (admin1, admin2, mgrF). All companies: one named person.
    expect((await w.svc.get(ADMIN, c)).recipientCount).toBe(1);
    expect((await w.svc.get(ADMIN, f)).recipientCount).toBe(3);
    expect((await w.svc.get(ADMIN, all)).recipientCount).toBe(1);
    expect('recipientCount' in (await w.svc.get(staff('user1'), c))).toBe(false);
    expect((await w.svc.get(manager('mgrF'), f)).recipientCount).toBe(3);
    await w.settings('company:co-c', {}, []);
    expect((await w.svc.get(ADMIN, c)).recipientCount).toBe(0);
  });
});

describe('a company Manager runs their company’s report (owner, 26 Dec 2026)', () => {
  const EDIT = { highlights: [{ text: 'A strong month for Contoso HQ.', source: { kind: 'project', id: 'p1' } }] };
  const M = manager('mgrC');
  async function drafted() {
    const w = world({ reports: [rep('hq', 'project:p1', 'APPROVED')] });
    return { w, m: await w.svc.build(M, 'company:co-c', '2027-03') };
  }

  it('builds, reads the draft, edits it, and can’t approve or send it yet', async () => {
    const { w, m } = await drafted();
    expect(m).toMatchObject({ state: 'DRAFT', builtBy: 'Acme mgrC', can: { edit: true, approve: false, askApproval: true, build: true, send: false, openReports: false } });
    expect(JSON.stringify(m.content)).not.toContain('workload');
    expect((await w.svc.overview(M, 'company:co-c', '2027-03')).scopeKey).toBe('company:co-c');
    const e = await w.svc.editNotes(M, m.id, { note: 'Read page 4.', rev: m.rev });
    const s = await w.svc.editSummary(M, m.id, EDIT, e.rev);
    expect(s).toMatchObject({ summarySource: 'edited', note: 'Read page 4.' });
    expect((await w.svc.versions(M, m.id)).map((v) => v.version)).toEqual([1]);
    await expect(w.svc.approve(M, m.id, s.rev)).rejects.toMatchObject({ status: 403 });
    await expect(w.svc.send(M, m.id)).rejects.toMatchObject({ code: 'NOT_APPROVED' });
    expect(w.audits.filter((a) => a.userId === 'mgrC').map((a) => a.action)).toEqual(expect.arrayContaining(['management.notes.edit', 'management.summary.edit']));
  });

  it('nothing of another company or of All companies', async () => {
    const { w, m } = await drafted();
    const F = manager('mgrF');
    for (const run of [() => w.svc.get(F, m.id), () => w.svc.editNotes(F, m.id, { note: 'x', rev: 0 }), () => w.svc.editSummary(F, m.id, EDIT, 0), () => w.svc.regenerate(F, m.id, 'en'), () => w.svc.askApproval(F, m.id), () => w.svc.preview(F, m.id), () => w.svc.send(F, m.id)])
      await expect(run()).rejects.toMatchObject({ status: 404 });
    for (const scope of ['all', 'company:co-f', 'company:nope']) await expect(w.svc.overview(M, scope, '2027-03')).rejects.toMatchObject({ status: 403 });
    const all = await w.svc.build(ADMIN, 'all', '2027-03');
    await expect(w.svc.get(M, all.id)).rejects.toMatchObject({ status: 404 });
  });

  it('someone who only reads the report can’t edit, ask, see its receivers or send it', async () => {
    const { w, m } = await drafted();
    await w.settings('company:co-c', {}, [{ kind: 'USER', userId: 'user1' }]);
    await w.svc.approve(ADMIN, m.id, m.rev);
    const R = staff('user1');
    expect((await w.svc.get(R, m.id)).can).toMatchObject({ edit: false, askApproval: false, build: false, send: false });
    for (const run of [() => w.svc.editNotes(R, m.id, { note: 'x', rev: 0 }), () => w.svc.askApproval(R, m.id), () => w.svc.preview(R, m.id), () => w.svc.send(R, m.id)]) await expect(run()).rejects.toMatchObject({ status: 403 });
  });

  it('asks for approval once a version: administrators are told, and who asked shows', async () => {
    const { w, m } = await drafted();
    const both = await Promise.allSettled([w.svc.askApproval(M, m.id), w.svc.askApproval(M, m.id)]);
    expect(both.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect((both.find((x) => x.status === 'rejected') as PromiseRejectedResult).reason).toMatchObject({ status: 409, code: 'ALREADY_ASKED' });
    const asked = w.notices.filter((n) => n.type === 'MANAGEMENT_REPORT_APPROVAL');
    expect(asked.map((n) => n.userId).sort()).toEqual(['admin1', 'admin2']);
    expect(asked[0]!.body).toBe('Acme mgrC asks you to approve the Contoso management report for March 2027. It can be sent once it is approved.');
    expect(await w.svc.get(M, m.id)).toMatchObject({ approvalAsked: { by: 'Acme mgrC' }, can: { askApproval: false } });
    expect((await w.svc.get(ADMIN, m.id)).approvalAsked).toMatchObject({ by: 'Acme mgrC' });
    await expect(w.svc.askApproval(ADMIN, m.id)).rejects.toMatchObject({ status: 409, code: 'CAN_APPROVE' });
    // A corrected version is asked for again.
    const v2 = await w.svc.build(M, 'company:co-c', '2027-03');
    expect(v2).toMatchObject({ approvalAsked: null, can: { askApproval: true } });
  });

  it('is told once it is approved, and then sends it; an edit meanwhile doesn’t', async () => {
    const { w, m } = await drafted();
    await w.settings('company:co-c', {}, [{ kind: 'USER', userId: 'user1' }]);
    await w.svc.askApproval(M, m.id);
    await w.svc.approve(ADMIN, m.id, m.rev);
    expect(w.notices.filter((n) => n.type === 'MANAGEMENT_REPORT_APPROVED')).toEqual([expect.objectContaining({ userId: 'mgrC', entityId: m.id, body: 'The Contoso management report for March 2027 was approved by Acme admin1. You can send it now.' })]);
    expect(await w.svc.get(M, m.id)).toMatchObject({ can: { edit: false, send: true, askApproval: false }, recipientCount: 1 });
    await expect(w.svc.askApproval(M, m.id)).rejects.toMatchObject({ code: 'REPORT_LOCKED' });
    expect((await w.svc.preview(M, m.id)).people).toHaveLength(1);
    expect(await w.svc.send(M, m.id)).toMatchObject({ recipients: 1 });
    expect((await w.svc.get(M, m.id)).sends[0]).toMatchObject({ by: 'Acme mgrC' });
  });

  it('someone who no longer manages the company isn’t told, and an approval nobody asked for tells nobody', async () => {
    const { w, m } = await drafted();
    await w.svc.askApproval(M, m.id);
    w.mem.patchManagement(m.id, { approvalAskedById: 'mgrF' });
    await w.svc.approve(ADMIN, m.id, m.rev);
    const v2 = await w.svc.build(ADMIN, 'company:co-c', '2027-03');
    await w.svc.approve(ADMIN, v2.id, v2.rev);
    expect(w.notices.filter((n) => n.type === 'MANAGEMENT_REPORT_APPROVED')).toEqual([]);
  });
});

describe('approve and lock (owner, 21 Dec 2026)', () => {
  const EDIT = { highlights: [{ text: 'A strong month for Contoso HQ.', source: { kind: 'project', id: 'p1' } }] };
  async function draft() {
    const w = world({ reports: [rep('hq', 'project:p1', 'APPROVED')] });
    const m = await w.svc.build(ADMIN, 'company:co-c', '2027-03');
    return { w, m };
  }

  it('an approved version refuses every change, a late AI answer included; a correction is a new draft with the same note', async () => {
    const { w, m } = await draft();
    const noted = await w.svc.editNotes(ADMIN, m.id, { note: '  Read page 4 first. ', decisions: 'Approve the crane.', rev: m.rev });
    expect(noted).toMatchObject({ state: 'DRAFT', note: 'Read page 4 first.', decisions: 'Approve the crane.' });
    const a = await w.svc.approve({ id: 'admin2', roles: ['ADMIN'] }, m.id, noted.rev);
    expect(a).toMatchObject({ state: 'APPROVED', approvedBy: 'Acme admin2', builtBy: 'Acme admin1', can: { edit: false, approve: false, send: true } });
    expect(w.cancelled).toContain(m.id);
    const before = structuredClone(await w.mem.store.managementReport(m.id));
    const LOCKED = { status: 409, code: 'REPORT_LOCKED' };
    await expect(w.svc.editSummary(ADMIN, m.id, EDIT, a.rev)).rejects.toMatchObject(LOCKED);
    await expect(w.svc.editNotes(ADMIN, m.id, { note: 'x', rev: a.rev })).rejects.toMatchObject(LOCKED);
    await expect(w.svc.regenerate(ADMIN, m.id, 'ar')).rejects.toMatchObject(LOCKED);
    w.setAnswer({ highlights: [{ text: 'Contoso HQ finished 5 tasks.', kind: 'project', id: 'p1' }] });
    expect(await w.runJob(w.jobs[0]!)).toEqual({ outcome: 'DISCARDED' });
    expect(await w.mem.store.managementReport(m.id)).toEqual(before);
    const v2 = await w.svc.build(ADMIN, 'company:co-c', '2027-03');
    expect(v2).toMatchObject({ version: 2, state: 'DRAFT', note: 'Read page 4 first.', decisions: 'Approve the crane.' });
    expect(await w.mem.store.managementReport(m.id)).toEqual(before);
  });

  it('two administrators approve at once: one does, the other is told who did', async () => {
    const { w, m } = await draft();
    const both = await Promise.allSettled([w.svc.approve(ADMIN, m.id, m.rev), w.svc.approve({ id: 'admin2', roles: ['ADMIN'] }, m.id, m.rev)]);
    expect(both.map((x) => x.status)).toEqual(['fulfilled', 'rejected']);
    expect((both[1] as PromiseRejectedResult).reason).toMatchObject({ status: 409, code: 'ALREADY_APPROVED', message: 'Acme admin1 already approved this version.' });
    expect(w.audits.filter((x) => x.action === 'management.approve')).toHaveLength(1);
  });

  it('only the copy that was read is approved or changed', async () => {
    const { w, m } = await draft();
    const e = await w.svc.editSummary(ADMIN, m.id, EDIT, m.rev);
    expect(e.rev).toBeGreaterThan(m.rev);
    const STALE = { status: 409, code: 'REPORT_CHANGED' };
    await expect(w.svc.approve(ADMIN, m.id, m.rev)).rejects.toMatchObject(STALE);
    await expect(w.svc.editSummary(ADMIN, m.id, EDIT, m.rev)).rejects.toMatchObject(STALE);
    await expect(w.svc.editNotes(ADMIN, m.id, { note: 'x', rev: m.rev })).rejects.toMatchObject(STALE);
    await expect(w.svc.editNotes(ADMIN, m.id, { note: 'x'.repeat(4001), rev: e.rev })).rejects.toMatchObject({ status: 400 });
    await expect(w.svc.approve(staff('user1'), m.id, e.rev)).rejects.toMatchObject({ status: 404 });
    expect((await w.svc.approve(ADMIN, m.id, e.rev)).state).toBe('APPROVED');
  });

  it('a report made before approvals stays readable by its list, and may be approved', async () => {
    const { w, m } = await draft();
    await w.settings('company:co-c', {}, [{ kind: 'USER', userId: 'user1' }]);
    w.mem.patchManagement(m.id, { needsApproval: false });
    expect(await w.svc.get(staff('user1'), m.id)).toMatchObject({ state: 'LEGACY', approvedAt: null });
    await expect(w.svc.send(ADMIN, m.id)).rejects.toMatchObject({ code: 'NOT_APPROVED' });
    expect((await w.svc.approve(ADMIN, m.id, m.rev)).state).toBe('APPROVED');
  });
});

describe('the cards (overview)', () => {
  it('counts what is handed in, pending, overdue and approved, as the reports are', async () => {
    const w = world({
      reports: [
        rep('a', 'project:p1', 'APPROVED'),
        rep('b', 'department:eng', 'UNDER_REVIEW'),
        rep('c', 'department:hr', 'RETURNED', { dueOn: '2027-04-01' }),
        // Reopened after it was approved: pending again, never overdue.
        rep('d', 'project:p2', 'RETURNED', { dueOn: '2027-04-01', reopenCount: 1 }),
      ],
    });
    expect(await w.svc.overview(ADMIN, 'all', '2027-03')).toEqual({ scopeKey: 'all', month: '2027-03', expected: 4, projects: 2, departments: 2, submitted: 2, pending: 2, overdue: 1, approved: 1, percent: 50 });
    // A company's cards count its own reports only (the shared department is on "All companies").
    expect(await w.svc.overview(ADMIN, 'company:co-c', '2027-03')).toMatchObject({ expected: 2, projects: 1, departments: 1, submitted: 2, pending: 0, percent: 100 });
    expect(await w.svc.overview(ADMIN, 'all', '2027-01')).toMatchObject({ expected: 0, percent: null });
    await expect(w.svc.overview(manager('mgrF'), 'company:co-c', '2027-03')).rejects.toMatchObject({ status: 403 });
    await expect(w.svc.overview(ADMIN, 'company:nope', '2027-03')).rejects.toMatchObject({ status: 404 });
  });
});

describe('company separation in the 12 sections', () => {
  it('a company’s report never holds another company’s name or words', async () => {
    const w = world({ reports: [rep('hq', 'project:p1', 'APPROVED', { answers: { f_done: '<p>Joint site.</p>' } }), rep('ft', 'project:p2', 'APPROVED', { answers: { f_done: '<p>Secret of Fabrikam Tower.</p>' } }), rep('old', 'project:p2', 'APPROVED', { month: '2027-02', answers: { f_done: '<p>Secret of Fabrikam Tower.</p>' } })] });
    const c = await w.svc.build(ADMIN, 'company:co-c', '2027-03');
    expect(JSON.stringify(c)).not.toMatch(/Fabrikam/);
    expect(c.content.companies!.map((x) => x.name)).toEqual(['Contoso']);
    const all = await w.svc.build(ADMIN, 'all', '2027-03');
    expect(all.content.companies!.map((x) => [x.name, x.approved])).toEqual([['Contoso', 1], ['Fabrikam', 2]]);
    expect(all.content).not.toHaveProperty('earlier');
  });
});

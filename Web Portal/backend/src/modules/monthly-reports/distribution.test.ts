import { describe, it, expect, vi } from 'vitest';
import { createNotificationService } from '../notifications/notification-service';
import { readPdfText } from '../../lib/pdf-read-text';
import type { EmailContent } from '../email/email-templates';
import { createManagementService, type ManagementServiceDeps } from './management-service';
import { createMemoryReportStore, type MemoryReportSeed } from './memory-report-store';
import { createMemoryReportFileStore } from './report-files';
import { managementReportPdf } from './management-report-pdf';
import { PdfFailedError } from '../../lib/pdf-worker';
import type { RenderManagementPdf } from './management-pdf-run';
import type { ReportFigures } from './report-figures';
import type { ReportViewer } from './report-service';
import type { TemplateSection } from './template-rules';
import { distributionEmail, distributionPlan, nextSending, AUTO_SEND_KEY, AWAITING_KEY, type MailOptions } from './distribution';
import type { CcRow } from './report-store';

const SECTIONS: TemplateSection[] = [{ id: 's1', title: 'Progress', fields: [{ id: 'f_rev', type: 'MONEY', label: 'Revenue', required: false, better: 'HIGHER' }] }];
const figures: ReportFigures = {
  tasks: { opened: 4, finished: 5, overdue: 1, onTimePct: 80 },
  milestones: { due: 2, finished: 1 },
  health: { rag: 'GREEN', reasons: [] },
  risks: [],
  meetings: { held: 3, openActions: 2 },
  inspections: { done: 2, failedItems: 1 },
  kpis: [],
  projectKpis: [],
};
const rep = (id: string, projectId: string, status: MemoryReportSeed['status'] = 'APPROVED'): MemoryReportSeed => ({
  id,
  templateId: 'tpl',
  structure: SECTIONS,
  assignmentId: 'a1',
  targetKey: `project:${projectId}`,
  kind: 'PROJECT',
  projectId,
  departmentId: null,
  month: '2027-03',
  status,
  dueOn: '2027-04-05',
  figures,
  figuresFinal: status === 'APPROVED',
  answers: { f_rev: 1200 },
  version: 2,
});

const ADMIN: ReportViewer = { id: 'admin1', roles: ['ADMIN'] };
const at = (day: string) => new Date(`${day}T04:00:00Z`);

function world(opts: { reports?: MemoryReportSeed[]; workStart?: string; pdfMaxBytes?: number; renderPdf?: RenderManagementPdf } = {}) {
  let now = at('2027-04-03');
  const mem = createMemoryReportStore({
    companies: [
      { id: 'co-c', name: 'Contoso', active: true },
      { id: 'co-f', name: 'Fabrikam', active: true },
    ],
    projects: [
      { id: 'p1', code: 'CHQ', name: 'Contoso HQ', live: true, companyIds: ['co-c'], managerIds: [] },
      { id: 'p2', code: 'FTW', name: 'Fabrikam Tower', live: true, companyIds: ['co-f'], managerIds: [] },
    ],
    people: [
      ...['admin1', 'admin2', 'mgrC', 'mgrF', 'user1', 'member'].map((id) => ({ id, name: `Acme ${id}`, active: true, client: false })),
      { id: 'client1', name: 'Northwind Client', active: true, client: true },
      { id: 'gone', name: 'Acme Gone', active: false, client: false },
      { id: 'noMail', name: 'Acme No Mail', active: true, client: false, email: null },
      // The same address as user1 (one email to an address).
      { id: 'user1b', name: 'Acme user1 twin', active: true, client: false, email: 'USER1@contoso.test' },
    ],
    managers: { 'co-c': ['mgrC'], 'co-f': ['mgrF'] },
    admins: ['admin1', 'admin2'],
    templates: [{ id: 'tpl', name: 'Monthly', sections: SECTIONS }],
    reports: opts.reports ?? [rep('hq', 'p1')],
    clock: () => now,
  });
  const files = createMemoryReportFileStore();
  const mails: Array<{ to: string; content: EmailContent; template: string; opts?: MailOptions }> = [];
  const notices: Array<{ userId: string; type: string; entityType: string; entityId: string; title: string; noEmail: boolean }> = [];
  const audits: Array<{ action: string; userId: string | null; newValue?: unknown }> = [];
  const claimed = mem.claims;
  let failFor: string | null = null;
  let renders = 0;
  const deps: ManagementServiceDeps = {
    store: mem.store,
    zone: 'Asia/Muscat',
    now: () => now,
    langOf: async (id) => (id === 'admin2' ? 'ar' : 'en'),
    audit: async (e) => void audits.push({ action: e.action, userId: e.userId, newValue: e.newValue }),
    appUrl: 'https://tasks.contoso.test/',
    files,
    // Made here, not in a worker (management-pdf-run.test.ts and the database tests use the real one).
    renderPdf: opts.renderPdf ?? (async (c, s, m) => managementReportPdf(c, s, m)),
    pdfBrand: async (companyId) => {
      renders++;
      return { companyName: companyId === 'co-c' ? 'Contoso' : null, logo: null };
    },
    mail: async (to, content, template, o) => {
      if (failFor && to === failFor) throw new Error('provider down');
      mails.push({ to, content, template, ...(o ? { opts: o } : {}) });
    },
    emailOptions: async (companyId) => (companyId === 'co-c' ? { fromName: 'Contoso' } : undefined),
    notify: async (n, o) => void notices.push({ userId: n.userId, type: n.type, entityType: n.entityType, entityId: n.entityId, title: n.title, noEmail: o?.noEmail === true }),
    claimKey: async (key) => (claimed.has(key) ? false : (claimed.add(key), true)),
    ...(opts.pdfMaxBytes ? { pdfMaxBytes: opts.pdfMaxBytes } : {}),
    ...(opts.workStart ? { workStart: async () => opts.workStart! } : {}),
  };
  const svc = createManagementService(deps);
  /** Approves every version that isn't yet. */
  const approveAll = async () => {
    for (const m of mem.management()) if (!m.approvedAt) await svc.approve(ADMIN, m.id, m.rev);
  };
  return {
    mem,
    svc,
    approveAll,
    /** Build and approve. */
    build: async (scopeKey: string, month = '2027-03') => {
      const b = await svc.build(ADMIN, scopeKey, month);
      return svc.approve(ADMIN, b.id, b.rev);
    },
    /** A daily run, everything it built approved, and the run after. */
    runApproved: async (day: string) => {
      await svc.autoRun(day);
      await approveAll();
      await svc.autoRun(day);
    },
    files,
    mails,
    notices,
    audits,
    claimed,
    brandReads: () => renders,
    failFor: (to: string | null) => (failFor = to),
    setNow: (d: string) => (now = at(d)),
    setNowAt: (d: Date) => (now = d),
    settings: (scopeKey: string, s: { consolidationDay?: number; autoSend?: boolean; autoBuild?: boolean; attachPdf?: boolean }, dist: Array<{ kind: 'ADMINS' | 'MANAGERS' | 'USER'; userId: string | null }> = [], cc?: CcRow[]) =>
      mem.store.saveSettings({ scopeKey, consolidationDay: s.consolidationDay ?? 10, autoBuild: s.autoBuild ?? true, autoSend: s.autoSend ?? false, autoById: null, attachPdf: s.attachPdf ?? false }, dist, cc ? { rows: cc, by: 'admin1' } : undefined),
  };
}

const FULL_LIST = [
  { kind: 'ADMINS' as const, userId: null },
  { kind: 'MANAGERS' as const, userId: null },
  { kind: 'USER' as const, userId: 'admin1' },
  { kind: 'USER' as const, userId: 'user1' },
  { kind: 'USER' as const, userId: 'user1b' },
  { kind: 'USER' as const, userId: 'client1' },
  { kind: 'USER' as const, userId: 'gone' },
  { kind: 'USER' as const, userId: 'noMail' },
];

describe('Send to management (design §4 "Distribution", §7)', () => {
  it('one email each to the account holders on the list — deduplicated, no attachment, a sign-in link — plus a bell notice, logged', async () => {
    const w = world();
    const built = await w.build('company:co-c');
    await w.settings('company:co-c', {}, FULL_LIST);
    const out = await w.svc.send(ADMIN, built.id);
    expect(out).toMatchObject({ version: 1, recipients: 5, emailed: 4, failed: 0 });
    // ADMINS + the named admin1 = one email; the company's Managers; one email to user1's address (user1b shares it);
    // never a client, an inactive account or one without an address.
    expect(w.mails.map((m) => m.to).sort()).toEqual(['admin1@contoso.test', 'admin2@contoso.test', 'mgrC@contoso.test', 'user1@contoso.test']);
    for (const m of w.mails) {
      expect(m.template).toBe('management-report');
      expect(m.opts).toEqual({ fromName: 'Contoso' });
      expect(m.content.html).toContain(`https://tasks.contoso.test/management-reports/${built.id}`);
      expect(m.content.text).toContain(`https://tasks.contoso.test/management-reports/${built.id}`);
      expect(m.content).not.toHaveProperty('attachments');
    }
    expect(w.mails.find((m) => m.to === 'admin1@contoso.test')!.content.subject).toBe('Contoso management report — March 2027 (version 1)');
    // admin2 reads Arabic.
    expect(w.mails.find((m) => m.to === 'admin2@contoso.test')!.content.subject).toMatch(/مارس 2027/);
    // The bell notice: once to each person (user1b too); the policy's own email is not sent again.
    expect(w.notices.map((n) => n.userId).sort()).toEqual(['admin1', 'admin2', 'mgrC', 'user1', 'user1b']);
    for (const n of w.notices) expect(n).toMatchObject({ type: 'MANAGEMENT_REPORT_READY', entityType: 'management-report', entityId: built.id, noEmail: true });
    expect(await w.mem.store.sends(built.id)).toEqual([expect.objectContaining({ reportId: built.id, sentById: 'admin1', auto: false, recipients: 5, version: 1 })]);
    expect(w.audits.filter((a) => a.action === 'management.send')).toEqual([expect.objectContaining({ userId: 'admin1', newValue: expect.objectContaining({ version: 1, recipients: 5, emailed: 4, auto: false }) })]);
    // The report says who it was sent to and when.
    expect((await w.svc.get(ADMIN, built.id)).sends).toEqual([expect.objectContaining({ by: 'Acme admin1', auto: false, recipients: 5, version: 1 })]);
  });

  it('"All companies": ADMINS and named people; a MANAGERS row there names no one', async () => {
    const w = world();
    const built = await w.build('all');
    await w.settings('all', {}, [{ kind: 'ADMINS', userId: null }, { kind: 'MANAGERS', userId: null }, { kind: 'USER', userId: 'member' }]);
    const out = await w.svc.send(ADMIN, built.id);
    expect(out.recipients).toBe(3);
    expect(w.mails.map((m) => m.to).sort()).toEqual(['admin1@contoso.test', 'admin2@contoso.test', 'member@contoso.test']);
    expect(w.mails.find((m) => m.to === 'member@contoso.test')!.content.subject).toBe('All companies management report — March 2027 (version 1)');
  });

  it('two Sends at once (a double-click): one goes — one email each — the other is a 409', async () => {
    const w = world();
    const built = await w.build('company:co-c');
    await w.settings('company:co-c', {}, [{ kind: 'ADMINS', userId: null }, { kind: 'USER', userId: 'user1' }]);
    const both = await Promise.allSettled([w.svc.send(ADMIN, built.id), w.svc.send(ADMIN, built.id)]);
    expect(both.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect((both.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason).toMatchObject({ status: 409, code: 'ALREADY_SENT' });
    expect(w.mails.map((m) => m.to).sort()).toEqual(['admin1@contoso.test', 'admin2@contoso.test', 'user1@contoso.test']);
    expect(await w.mem.store.sends(built.id)).toHaveLength(1);
    // Half a minute later, still refused; once the minute after it is over, it can be sent again.
    w.setNow('2027-04-03');
    await expect(w.svc.send(ADMIN, built.id)).rejects.toMatchObject({ code: 'ALREADY_SENT' });
    w.setNowAt(new Date(at('2027-04-03').getTime() + 2 * 60_000));
    await expect(w.svc.send(ADMIN, built.id)).resolves.toMatchObject({ recipients: 3 });
    expect(w.mails).toHaveLength(6);
  });

  it('an administrator\'s Send and the automatic sending of the same version at the same moment: only one goes', async () => {
    const w = world();
    await w.settings('company:co-c', { autoSend: true }, [{ kind: 'USER', userId: 'user1' }]);
    await w.svc.autoRun('2027-04-03');
    await w.approveAll();
    const v1 = w.mem.management().find((m) => m.scopeKey === 'company:co-c')!;
    w.setNow('2027-04-10');
    const both = await Promise.allSettled([w.svc.send(ADMIN, v1.id), w.svc.autoRun('2027-04-10')]);
    expect(w.mails).toHaveLength(1);
    expect(await w.mem.store.sends(v1.id)).toHaveLength(1);
    const manual = both[0]!;
    if (manual.status === 'rejected') expect(manual.reason).toMatchObject({ code: 'ALREADY_SENT' });
  });

  it('a recipient who switched the email on and is in quiet hours: the bell, no held email (Ruling B)', async () => {
    const w = world();
    const built = await w.build('company:co-c');
    await w.settings('company:co-c', {}, [{ kind: 'USER', userId: 'user1' }]);
    const delivery = {
      decide: async () => ({ kind: 'monthlyReports' as const, bell: true, push: 'hold' as const, email: 'hold' as const, releaseAt: new Date('2027-04-04T04:00:00Z') }),
      hold: vi.fn(async () => {}),
      email: vi.fn(async () => {}),
    };
    const stored: unknown[] = [];
    const notifications = createNotificationService({
      notifications: {
        create: async (d: object) => { const r = { id: `n${stored.length}`, read: false, createdAt: new Date(), ...d }; stored.push(r); return r; },
      } as unknown as Parameters<typeof createNotificationService>[0]['notifications'],
      delivery: delivery as unknown as Parameters<typeof createNotificationService>[0]['delivery'],
    });
    const svc = createManagementService({ store: w.mem.store, zone: 'Asia/Muscat', now: () => at('2027-04-03'), appUrl: 'https://tasks.contoso.test', mail: async () => undefined, notify: (n, o) => notifications.notify(n, o) });
    await svc.send(ADMIN, built.id);
    expect(stored).toHaveLength(1);
    expect(delivery.hold.mock.calls.map((c) => (c as unknown as [{ channel: string }])[0].channel)).toEqual(['PUSH']);
    expect(delivery.email).not.toHaveBeenCalled();
  });

  it('an email that fails is counted; the others and every notice still go', async () => {
    const w = world();
    const built = await w.build('company:co-c');
    await w.settings('company:co-c', {}, [{ kind: 'ADMINS', userId: null }]);
    w.failFor('admin2@contoso.test');
    expect(await w.svc.send(ADMIN, built.id)).toMatchObject({ recipients: 2, emailed: 1, failed: 1 });
    expect(w.notices).toHaveLength(2);
  });

  it('only administrators send; an empty list is refused and sends nothing', async () => {
    const w = world();
    const built = await w.build('company:co-c');
    await expect(w.svc.send(ADMIN, built.id)).rejects.toMatchObject({ status: 409, code: 'NO_RECIPIENTS' });
    await w.settings('company:co-c', {}, [{ kind: 'USER', userId: 'user1' }, { kind: 'MANAGERS', userId: null }]);
    // On the list but not an administrator: 403; not on it: 404; a client: 404; Manager View: 404 (not on the list).
    await expect(w.svc.send({ id: 'user1', roles: ['EMPLOYEE'] }, built.id)).rejects.toMatchObject({ status: 403 });
    await expect(w.svc.send({ id: 'member', roles: ['EMPLOYEE'] }, built.id)).rejects.toMatchObject({ status: 404 });
    await expect(w.svc.send({ id: 'client1', roles: ['CLIENT'] }, built.id)).rejects.toMatchObject({ status: 404 });
    await expect(w.svc.send({ id: 'admin1', roles: ['ADMIN'], managerView: true }, built.id)).rejects.toMatchObject({ status: 404 });
    expect(w.mails).toEqual([]);
    expect(w.notices).toEqual([]);
    expect(await w.mem.store.sends(built.id)).toEqual([]);
  });
});

describe('people who moved (coordinator ruling 21 Dec): no access, never sent it', () => {
  const EMP = (id: string): ReportViewer => ({ id, roles: ['EMPLOYEE'] });
  const LIST = [
    { kind: 'USER' as const, userId: 'user1' },
    { kind: 'USER' as const, userId: 'member' },
    { kind: 'USER' as const, userId: 'admin2' },
  ];

  it('Send skips a named person who no longer belongs to the company — no email, no notice — and the count, GET and the list agree', async () => {
    const w = world();
    const built = await w.build('company:co-c');
    await w.settings('company:co-c', {}, LIST);
    // member moved to Fabrikam; admin2 belongs to no company but is an administrator (always reads it).
    w.mem.setMembers('co-c', ['user1']);
    w.mem.setMembers('co-f', ['member']);
    expect((await w.svc.get(ADMIN, built.id)).recipientCount).toBe(2);
    await expect(w.svc.get(EMP('member'), built.id)).rejects.toMatchObject({ status: 404 });
    expect(await w.svc.list(EMP('member'))).toEqual([]);
    expect((await w.svc.get(EMP('user1'), built.id)).id).toBe(built.id);
    expect((await w.svc.list(EMP('user1'))).map((r) => r.id)).toEqual([built.id]);
    const out = await w.svc.send(ADMIN, built.id);
    expect(out.recipients).toBe(2);
    expect(w.mails.map((m) => m.to).sort()).toEqual(['admin2@contoso.test', 'user1@contoso.test']);
    expect(w.notices.map((n) => n.userId).sort()).toEqual(['admin2', 'user1']);
  });

  it('automatic sending skips them too', async () => {
    const w = world();
    await w.settings('company:co-c', { autoSend: true, consolidationDay: 10 }, LIST);
    w.mem.setMembers('co-c', ['user1']);
    w.mem.setMembers('co-f', ['member']);
    await w.runApproved('2027-04-10');
    w.notices.splice(0, w.notices.length, ...w.notices.filter((n) => n.type === 'MANAGEMENT_REPORT_READY'));
    expect(w.mails.map((m) => m.to).sort()).toEqual(['admin2@contoso.test', 'user1@contoso.test']);
    expect(w.notices.map((n) => n.userId)).not.toContain('member');
  });

  it('"All companies": a named person needs no particular company', async () => {
    const w = world();
    const built = await w.build('all');
    await w.settings('all', {}, [{ kind: 'USER', userId: 'member' }]);
    w.mem.setMembers('co-c', []);
    w.mem.setMembers('co-f', []);
    expect((await w.svc.get(ADMIN, built.id)).recipientCount).toBe(1);
    expect((await w.svc.get(EMP('member'), built.id)).id).toBe(built.id);
  });
});

describe('automatic sending (autoRun)', () => {
  it('nothing set up (the upgrade): automatic building happens, nothing is sent — 0 emails, 0 notices', async () => {
    const w = world();
    expect((await w.svc.autoRun('2027-04-10')).length).toBeGreaterThan(0);
    await w.svc.autoRun('2027-04-11');
    expect(w.mails).toEqual([]);
    expect(w.notices).toEqual([]);
    expect(w.claimed.size).toBe(0);
  });

  it('automatic sending off (the default) with a list: autoRun sends nothing', async () => {
    const w = world();
    await w.settings('company:co-c', { autoSend: false }, [{ kind: 'ADMINS', userId: null }]);
    await w.svc.autoRun('2027-04-10');
    await w.svc.autoRun('2027-04-15');
    expect(w.mails).toEqual([]);
    expect(w.notices).toEqual([]);
  });

  it('on: once, on (or after) the consolidation day, the newest version then; a later version only by Send', async () => {
    const w = world();
    await w.settings('company:co-c', { autoSend: true, consolidationDay: 10 }, [{ kind: 'USER', userId: 'user1' }]);
    // Built on the 3rd (everything approved) — but not sent before the consolidation day.
    expect((await w.svc.autoRun('2027-04-03')).map((b) => b.scopeKey)).toContain('company:co-c');
    expect(w.mails).toEqual([]);
    // An administrator's Build makes version 2 meanwhile.
    const v2 = await w.build('company:co-c');
    await w.svc.autoRun('2027-04-10');
    expect(w.mails.map((m) => m.content.subject)).toEqual(['Contoso management report — March 2027 (version 2)']);
    expect(w.notices).toEqual([expect.objectContaining({ userId: 'user1', entityId: v2.id })]);
    expect(await w.mem.store.sends(v2.id)).toEqual([expect.objectContaining({ auto: true, sentById: null, recipients: 1, version: 2 })]);
    expect([...w.claimed]).toContain(AUTO_SEND_KEY('company:co-c', '2027-03'));
    // Never again for this month, even with a newer version.
    await w.build('company:co-c');
    await w.svc.autoRun('2027-04-11');
    await w.svc.autoRun('2027-04-20');
    expect(w.mails).toHaveLength(1);
  });

  it('the newest version was already sent by an administrator: no second email on the consolidation day', async () => {
    const w = world();
    await w.settings('company:co-c', { autoSend: true, consolidationDay: 10 }, [{ kind: 'USER', userId: 'user1' }]);
    await w.svc.autoRun('2027-04-03');
    await w.approveAll();
    const v1 = w.mem.management().find((m) => m.scopeKey === 'company:co-c')!;
    await w.svc.send(ADMIN, v1.id);
    await w.svc.autoRun('2027-04-10');
    await w.svc.autoRun('2027-04-11');
    expect(w.mails).toHaveLength(1);
    expect((await w.mem.store.sends(v1.id)).map((s) => s.auto)).toEqual([false]);
  });

  it('waits for the company\'s working hours on the consolidation day (and after)', async () => {
    const w = world({ workStart: '09:00' });
    await w.settings('company:co-c', { autoSend: true, consolidationDay: 10 }, [{ kind: 'USER', userId: 'user1' }]);
    w.setNowAt(new Date('2027-04-10T00:30:00Z')); // 04:30 in Muscat
    await w.svc.autoRun('2027-04-10');
    await w.approveAll();
    w.setNowAt(new Date('2027-04-11T04:59:00Z')); // 08:59 the next day
    await w.svc.autoRun('2027-04-11');
    expect(w.mails).toEqual([]);
    w.setNowAt(new Date('2027-04-11T05:00:00Z')); // 09:00
    await w.svc.autoRun('2027-04-11');
    expect(w.mails).toHaveLength(1);
  });

  it('a day missed (the server was off): it goes on the first run after the consolidation day', async () => {
    const w = world();
    await w.settings('company:co-c', { autoSend: true, consolidationDay: 10 }, [{ kind: 'USER', userId: 'user1' }]);
    await w.runApproved('2027-04-14');
    expect(w.mails).toHaveLength(1);
  });

  it('on, but nobody on the list yet: nothing is claimed, so it goes once people are added', async () => {
    const w = world();
    await w.settings('company:co-c', { autoSend: true }, []);
    await w.runApproved('2027-04-10');
    expect(w.claimed.size).toBe(0);
    await w.settings('company:co-c', { autoSend: true }, [{ kind: 'USER', userId: 'user1' }]);
    await w.svc.autoRun('2027-04-11');
    expect(w.mails).toHaveLength(1);
  });
});

describe('the PDF (private folder, access-checked, cached)', () => {
  it('is read through the report\'s own access check, cached under pdf/, and made again after the summary changes', async () => {
    const w = world();
    const built = await w.svc.build(ADMIN, 'company:co-c', '2027-03');
    await expect(w.svc.pdf({ id: 'member', roles: ['EMPLOYEE'] }, built.id)).rejects.toMatchObject({ status: 404 });
    await expect(w.svc.pdf({ id: 'client1', roles: ['CLIENT'] }, built.id)).rejects.toMatchObject({ status: 404 });
    const first = await w.svc.pdf(ADMIN, built.id);
    expect(first.pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(first.fileName).toMatch(/\.pdf$/);
    expect(readPdfText(first.pdf).text).toContain('Contoso');
    const keys = [...w.files.files.keys()];
    expect(keys).toEqual([expect.stringMatching(new RegExp(`^pdf/${built.id}-[0-9a-f]{16}\\.pdf$`))]);
    expect(w.mem.management()[0]!.pdfKey).toBe(keys[0]);
    expect(readPdfText(first.pdf).text).toContain('Draft, not approved yet');
    // An edited summary: a new file; the old one is removed and never served.
    const g = await w.svc.get(ADMIN, built.id);
    const summary = g.summary as Record<string, Array<{ text: string; source: unknown }>>;
    await w.svc.editSummary(ADMIN, built.id, { ...summary, highlights: [{ text: 'Contoso HQ handed over Level 3.', source: summary.highlights![0]!.source }] });
    const edited = await w.svc.pdf(ADMIN, built.id);
    const now = [...w.files.files.keys()];
    expect(now).toHaveLength(1);
    expect(now[0]).not.toBe(keys[0]);
    expect(readPdfText(edited.pdf).text.replace(/\s+/g, ' ')).toContain('Contoso HQ handed over Level 3.');
    // Regenerated in Arabic: new again, in Arabic.
    await w.svc.regenerate(ADMIN, built.id, 'ar');
    const ar = await w.svc.pdf(ADMIN, built.id);
    expect(readPdfText(ar.pdf).text).toContain('المحتويات');
    expect([...w.files.files.keys()]).toHaveLength(1);
    // Approved: the draft's file is never served as the approved one; a person on the list reads the same cached file.
    await w.settings('company:co-c', {}, [{ kind: 'USER', userId: 'user1' }]);
    const m = w.mem.management()[0]!;
    await expect(w.svc.pdf({ id: 'user1', roles: ['EMPLOYEE'] }, built.id)).rejects.toMatchObject({ status: 404 });
    await w.svc.approve(ADMIN, built.id, m.rev);
    const final = await w.svc.pdf(ADMIN, built.id);
    const text = readPdfText(final.pdf).text;
    expect(text).toContain('Acme admin1');
    expect(text).not.toContain('مسودة');
    const again = await w.svc.pdf({ id: 'user1', roles: ['EMPLOYEE'] }, built.id);
    expect(again.pdf.equals(final.pdf)).toBe(true);
    expect([...w.files.files.keys()]).toHaveLength(1);
  });

  it('asked for by several people at the same moment, it is made once', async () => {
    let made = 0;
    let go = () => {};
    const gate = new Promise<void>((r) => (go = r));
    const w = world({ renderPdf: async (c, s, m) => (made++, await gate, managementReportPdf(c, s, m)) });
    const built = await w.build('company:co-c');
    const all = Promise.all([w.svc.pdf(ADMIN, built.id), w.svc.pdf(ADMIN, built.id), w.svc.pdf(ADMIN, built.id)]);
    await vi.waitFor(() => expect(made).toBe(1));
    go();
    const [a, b, c] = await all;
    expect(made).toBe(1);
    expect(a.pdf.equals(b.pdf) && a.pdf.equals(c.pdf)).toBe(true);
  });

  it('it can’t be made: a plain error and nothing is sent; the next try makes it', async () => {
    let broken = true;
    const w = world({ renderPdf: async (c, s, m) => { if (broken) throw new PdfFailedError(); return managementReportPdf(c, s, m); } });
    const built = await w.build('company:co-c');
    await w.settings('company:co-c', { attachPdf: true, autoSend: true }, [{ kind: 'USER', userId: 'user1' }]);
    for (const go of [() => w.svc.pdf(ADMIN, built.id), () => w.svc.preview(ADMIN, built.id), () => w.svc.send(ADMIN, built.id)]) await expect(go()).rejects.toMatchObject({ status: 503, code: 'PDF_FAILED' });
    await w.svc.autoRun('2027-04-10');
    expect(w.mails).toEqual([]);
    expect(w.claimed.size).toBe(0);
    broken = false;
    await w.svc.autoRun('2027-04-10');
    expect(w.mails[0]!.opts!.attachments).toHaveLength(1);
  });

  it('a cached file that went missing is made again', async () => {
    const w = world();
    const built = await w.build('company:co-c');
    await w.svc.pdf(ADMIN, built.id);
    w.files.files.clear();
    expect((await w.svc.pdf(ADMIN, built.id)).pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(w.files.files.size).toBe(1);
  });
});

describe('the distribution email (pure)', () => {
  it('a subject, a sign-in link and no PDF; Arabic words by key', () => {
    const en = distributionEmail({ id: 'm1', scopeKey: 'company:co-c', scopeName: 'Contoso', month: '2027-03', version: 3, appUrl: 'https://tasks.contoso.test' }, 'en');
    expect(en.subject).toBe('Contoso management report — March 2027 (version 3)');
    expect(en.html).toContain('https://tasks.contoso.test/management-reports/m1');
    expect(en.text).toMatch(/sign in/i);
    const ar = distributionEmail({ id: 'm1', scopeKey: 'all', scopeName: 'All companies', month: '2027-03', version: 3, appUrl: 'https://tasks.contoso.test' }, 'ar');
    expect(ar.subject).toContain('جميع الشركات');
    expect(ar.subject).toContain('مارس 2027');
    expect(ar.subject).not.toMatch(/management report/);
  });
});

describe('approval before sending (owner, 21 Dec 2026)', () => {
  it('a draft is never sent by hand; automatic sending waits, tells administrators once, and goes once after approval', async () => {
    const w = world();
    await w.settings('company:co-c', { autoSend: true, consolidationDay: 10 }, [{ kind: 'USER', userId: 'user1' }]);
    await w.svc.autoRun('2027-04-03');
    const m = w.mem.management().find((x) => x.scopeKey === 'company:co-c')!;
    await expect(w.svc.send(ADMIN, m.id)).rejects.toMatchObject({ status: 409, code: 'NOT_APPROVED' });
    // Before the send day nobody is told anything.
    expect(w.notices).toEqual([]);
    for (const day of ['2027-04-10', '2027-04-10', '2027-04-11']) await w.svc.autoRun(day);
    expect(w.mails).toEqual([]);
    expect(w.notices.map((n) => [n.userId, n.type, n.entityId])).toEqual([
      ['admin1', 'MANAGEMENT_REPORT_APPROVAL', m.id],
      ['admin2', 'MANAGEMENT_REPORT_APPROVAL', m.id],
    ]);
    expect([...w.claimed]).toEqual([AWAITING_KEY('company:co-c', '2027-03')]);
    await w.approveAll();
    await Promise.all([w.svc.autoRun('2027-04-12'), w.svc.autoRun('2027-04-12')]);
    await w.svc.autoRun('2027-04-13');
    expect(w.mails.map((x) => x.to)).toEqual(['user1@contoso.test']);
    expect(await w.mem.store.sends(m.id)).toHaveLength(1);
  });

  it('a month approved after the next one began still goes, once; the setup page shows it waits', async () => {
    const w = world();
    const co = 'company:co-c';
    await w.settings(co, { autoSend: true, consolidationDay: 10 }, [{ kind: 'USER', userId: 'user1' }]);
    await w.svc.autoRun('2027-04-10');
    const m = w.mem.management().find((x) => x.scopeKey === co)!;
    // May: March is not last month any more, and was never approved.
    await w.svc.autoRun('2027-05-12');
    expect(w.mails).toEqual([]);
    expect(await nextSending(w.mem.store, co, 10, '2027-05-12')).toMatchObject({ month: '2027-04', waiting: [{ month: '2027-03', version: 1, approved: false }] });
    await w.svc.approve(ADMIN, m.id, m.rev);
    expect((await nextSending(w.mem.store, co, 10, '2027-05-12')).waiting).toEqual([{ month: '2027-03', version: 1, approved: true }]);
    // Switched off meanwhile: it stays.
    await w.settings(co, { autoSend: false, consolidationDay: 10 });
    await w.svc.autoRun('2027-05-12');
    expect(w.mails).toEqual([]);
    await w.settings(co, { autoSend: true, consolidationDay: 10 }, [{ kind: 'USER', userId: 'user1' }]);
    await Promise.all([w.svc.autoRun('2027-05-13'), w.svc.autoRun('2027-05-13')]);
    await w.svc.autoRun('2027-05-14');
    expect(w.mails.map((x) => x.content.subject)).toEqual(['Contoso management report — March 2027 (version 1)']);
    expect((await nextSending(w.mem.store, co, 10, '2027-05-14')).waiting).toEqual([]);
  });

  it('an older month goes only when it was announced as waiting, was never sent, and is a year old at most', async () => {
    const co = 'company:co-c';
    const start = async (today: string, meanwhile: (w: ReturnType<typeof world>, m: { id: string; rev: number }) => Promise<unknown> = async () => undefined, announced = true) => {
      const w = world();
      await w.settings(co, { autoSend: true, consolidationDay: 10 }, [{ kind: 'USER', userId: 'user1' }]);
      // Not announced: built, but its day hadn't come (automatic sending was switched on later, say).
      await w.svc.autoRun(announced ? '2027-04-10' : '2027-04-03');
      const m = w.mem.management().find((x) => x.scopeKey === co)!;
      await meanwhile(w, m);
      if (!w.mem.management().find((x) => x.id === m.id)!.approvedAt) await w.svc.approve(ADMIN, m.id, m.rev);
      const before = w.mails.length;
      await w.svc.autoRun(today);
      return w.mails.length - before;
    };
    expect(await start('2027-06-01')).toBe(1);
    expect(await start('2028-03-20')).toBe(1);
    expect(await start('2028-04-20')).toBe(0);
    expect(await start('2027-06-01', undefined, false)).toBe(0);
    // Sent by hand since: not again, not even a newer version of it.
    expect(
      await start('2027-06-01', async (w, m) => {
        await w.svc.approve(ADMIN, m.id, m.rev);
        await w.svc.send(ADMIN, m.id);
        const v2 = await w.svc.build(ADMIN, co, '2027-03');
        await w.svc.approve(ADMIN, v2.id, v2.rev);
      }),
    ).toBe(0);
  });

  it('nobody on the list: administrators aren’t asked for anything', async () => {
    const w = world();
    await w.settings('company:co-c', { autoSend: true }, []);
    await w.svc.autoRun('2027-04-10');
    expect(w.notices).toEqual([]);
    expect(w.claimed.size).toBe(0);
  });

  it('a newer draft doesn’t hold back the approved version', async () => {
    const w = world();
    await w.settings('company:co-c', { autoSend: true, consolidationDay: 10 }, [{ kind: 'USER', userId: 'user1' }]);
    const v1 = await w.build('company:co-c');
    await w.svc.build(ADMIN, 'company:co-c', '2027-03'); // version 2, a draft
    await w.svc.autoRun('2027-04-10');
    expect(w.mails.map((m) => m.content.subject)).toEqual(['Contoso management report — March 2027 (version 1)']);
    expect(await w.mem.store.sends(v1.id)).toHaveLength(1);
  });
});

describe('CC, the PDF switch and the preview (owner, 21 Dec 2026)', () => {
  const staffCc = (userId: string): CcRow => ({ userId, email: null, name: `Acme ${userId}` });
  const outside = (email: string, name = 'Northwind Partner'): CcRow => ({ userId: null, email, name });
  const TO = [{ kind: 'ADMINS' as const, userId: null }, { kind: 'USER' as const, userId: 'user1' }];

  it('each person gets a separate email; staff a link, an outside person the PDF and never a link', async () => {
    const w = world();
    const m = await w.build('company:co-c');
    w.mem.setMembers('co-c', ['user1', 'member']);
    await w.settings('company:co-c', {}, TO, [staffCc('member'), staffCc('user1'), outside('board@northwind.test')]);
    const preview = await w.svc.preview(ADMIN, m.id);
    expect(preview.people.map((p) => [p.role, p.email, p.via])).toEqual([
      ['TO', 'admin1@contoso.test', 'LINK'],
      ['TO', 'admin2@contoso.test', 'LINK'],
      ['TO', 'user1@contoso.test', 'LINK'],
      ['CC', 'member@contoso.test', 'LINK'],
      ['CC', 'board@northwind.test', 'PDF'],
    ]);
    const out = await w.svc.send(ADMIN, m.id, preview.key);
    expect(out).toMatchObject({ recipients: 5, emailed: 5, failed: 0 });
    expect(w.mails.map((x) => x.to)).toEqual(preview.people.map((p) => p.email));
    const ext = w.mails.at(-1)!;
    expect(ext.content.html).not.toContain('/management-reports/');
    expect(ext.content.text).not.toContain('/management-reports/');
    expect(ext.opts!.attachments).toHaveLength(1);
    expect(ext.opts!.attachments![0]!.content.subarray(0, 5).toString()).toBe('%PDF-');
    for (const x of w.mails.slice(0, -1)) expect(x.opts?.attachments).toBeUndefined();
    // Nobody sees anyone else's address.
    for (const x of w.mails) for (const other of preview.people) if (other.email !== x.to) expect(x.content.html + x.content.text).not.toContain(other.email);
    expect(w.mails[3]!.content.text).toContain('(CC)');
    // Someone outside has no account, so no bell.
    expect(w.notices.map((n) => n.userId)).toEqual(['admin1', 'admin2', 'user1', 'member']);
    // The history names everyone, and how it went; other readers never see it.
    const sent = (await w.svc.get(ADMIN, m.id)).sends[0]!;
    expect(sent.people!.map((p) => [p.email, p.role, p.via, p.result])).toEqual(preview.people.map((p) => [p.email, p.role, p.via, 'SENT']));
    const asReader = await w.svc.get({ id: 'member', roles: ['EMPLOYEE'] }, m.id);
    expect(asReader.sends[0]).not.toHaveProperty('people');
    expect(JSON.stringify(asReader)).not.toContain('@');
  });

  it('attach PDF on: staff get the link and the PDF', async () => {
    const w = world();
    const m = await w.build('company:co-c');
    await w.settings('company:co-c', { attachPdf: true }, [{ kind: 'USER', userId: 'user1' }]);
    await w.svc.send(ADMIN, m.id);
    expect(w.mails[0]!.opts!.attachments).toHaveLength(1);
    expect(w.mails[0]!.content.html).toContain(`/management-reports/${m.id}`);
  });

  it('a PDF that is too large: staff still get the link; an outside person is kept as not sent, with the reason', async () => {
    const w = world({ pdfMaxBytes: 100 });
    const m = await w.build('company:co-c');
    await w.settings('company:co-c', { attachPdf: true }, [{ kind: 'USER', userId: 'user1' }], [outside('board@northwind.test')]);
    const preview = await w.svc.preview(ADMIN, m.id);
    expect(preview).toMatchObject({ tooLarge: true, people: [{ email: 'user1@contoso.test', via: 'LINK' }], skipped: [{ email: 'board@northwind.test', via: 'NONE', reason: 'file_too_large' }] });
    await w.svc.send(ADMIN, m.id, preview.key);
    expect(w.mails.map((x) => [x.to, x.opts?.attachments])).toEqual([['user1@contoso.test', undefined]]);
    expect(w.mails[0]!.content.text).toContain('too large');
    const g = await w.svc.get(ADMIN, m.id);
    expect(g.sends[0]!.people!.at(-1)).toMatchObject({ email: 'board@northwind.test', result: 'SKIPPED', reason: 'file_too_large' });
    expect(g.distribution).toMatchObject({ recipients: 1, failed: 1 });
  });

  it('the preview names who is skipped and why, and a list changed since is refused', async () => {
    const w = world();
    const m = await w.build('company:co-c');
    w.mem.setMembers('co-c', ['user1', 'noMail', 'gone', 'client1']);
    await w.settings('company:co-c', {}, [{ kind: 'USER', userId: 'user1' }, { kind: 'USER', userId: 'gone' }, { kind: 'USER', userId: 'noMail' }, { kind: 'USER', userId: 'member' }]);
    const preview = await w.svc.preview(ADMIN, m.id);
    expect(preview.people.map((p) => p.userId)).toEqual(['user1']);
    expect(Object.fromEntries(preview.skipped.map((p) => [p.userId, p.reason]))).toEqual({ gone: 'left', noMail: 'no_email', member: 'no_company' });
    await expect(w.svc.preview({ id: 'user1', roles: ['EMPLOYEE'] }, m.id)).rejects.toMatchObject({ status: 403 });
    await w.settings('company:co-c', {}, TO);
    await expect(w.svc.send(ADMIN, m.id, preview.key)).rejects.toMatchObject({ status: 409, code: 'DISTRIBUTION_CHANGED' });
    expect(w.mails).toEqual([]);
  });

  it('the preview is exactly what is sent, by hand and automatically, whatever the lists hold', async () => {
    const lists: Array<[Array<{ kind: 'ADMINS' | 'MANAGERS' | 'USER'; userId: string | null }>, CcRow[], boolean]> = [
      [FULL_LIST, [staffCc('member'), outside('a@northwind.test'), outside('USER1@contoso.test')], false],
      [TO, [staffCc('gone'), staffCc('client1'), staffCc('mgrF')], true],
      [[{ kind: 'MANAGERS', userId: null }], [staffCc('user1b'), staffCc('user1')], true],
    ];
    for (const [to, cc, attachPdf] of lists)
      for (const auto of [false, true]) {
        const w = world();
        await w.settings('company:co-c', { autoSend: auto, attachPdf }, to, cc);
        const m = await w.build('company:co-c');
        const p = await w.svc.preview(ADMIN, m.id);
        if (auto) await w.svc.autoRun('2027-04-10');
        else await w.svc.send(ADMIN, m.id, p.key);
        expect(w.mails.map((x) => [x.to, x.opts?.attachments?.length ?? 0, x.content.html.includes('/management-reports/')])).toEqual(
          p.people.filter((x) => x.via !== 'NONE').map((x) => [x.email, x.via === 'LINK' ? 0 : 1, x.via !== 'PDF']),
        );
        expect(new Set(w.mails.map((x) => x.to.toLowerCase())).size).toBe(w.mails.length);
      }
  });

  it('a CC member of staff may open the report; one who moved to another company may not and is skipped', async () => {
    const w = world();
    const m = await w.build('company:co-c');
    w.mem.setMembers('co-c', ['member']);
    await w.settings('company:co-c', {}, [{ kind: 'ADMINS', userId: null }], [staffCc('member'), staffCc('mgrF')]);
    expect((await w.svc.get({ id: 'member', roles: ['EMPLOYEE'] }, m.id)).id).toBe(m.id);
    await expect(w.svc.get({ id: 'mgrF', roles: ['EMPLOYEE'] }, m.id)).rejects.toMatchObject({ status: 404 });
    expect((await w.svc.preview(ADMIN, m.id)).skipped).toMatchObject([{ userId: 'mgrF', reason: 'no_company' }]);
  });

  it('the preview says when this version already went, and to how many', async () => {
    const w = world();
    const m = await w.build('company:co-c');
    await w.settings('company:co-c', {}, TO);
    expect((await w.svc.preview(ADMIN, m.id)).lastSent).toBeNull();
    await w.svc.send(ADMIN, m.id);
    w.setNow('2027-04-05');
    await w.settings('company:co-c', {}, [{ kind: 'USER', userId: 'user1' }]);
    await w.svc.send(ADMIN, m.id);
    w.setNow('2027-04-06');
    // The newest sending, not the list as it is now.
    await w.settings('company:co-c', {}, TO);
    expect((await w.svc.preview(ADMIN, m.id)).lastSent).toEqual({ at: at('2027-04-05').toISOString(), recipients: 1, sending: false });
  });

  it('while a sending is still going out a second one is refused; one that stopped half-way doesn’t block for ever', async () => {
    const w = world();
    const m = await w.build('company:co-c');
    await w.settings('company:co-c', {}, TO);
    const minutes = (n: number) => w.setNowAt(new Date(at('2027-04-03').getTime() + n * 60_000));
    // The first person's email went after 8 minutes (a slow email service); the others are still to go.
    const person = (email: string) => ({ userId: null, name: email, email, role: 'TO' as const, via: 'LINK' as const, result: 'SENDING' as const, reason: null });
    const s = await w.mem.store.openSend({ reportId: m.id, sentById: 'admin2', auto: false, recipients: 2, version: 1 }, [person('a@contoso.test'), person('b@contoso.test')]);
    minutes(8);
    await w.mem.store.setSendPerson(s.peopleIds[0]!, { result: 'SENT', reason: null });
    minutes(15);
    expect((await w.svc.preview(ADMIN, m.id)).lastSent).toMatchObject({ recipients: 2, sending: true });
    await expect(w.svc.send(ADMIN, m.id)).rejects.toMatchObject({ status: 409, code: 'STILL_SENDING' });
    expect(w.mails).toEqual([]);
    // Nothing moved for ten minutes: the server stopped in the middle.
    minutes(19);
    expect((await w.svc.preview(ADMIN, m.id)).lastSent).toMatchObject({ sending: false });
    expect(await w.svc.send(ADMIN, m.id)).toMatchObject({ emailed: 3 });
  });

  it('an outside address that now belongs to a staff account follows the staff rules when it is sent', async () => {
    const w = world();
    const m = await w.build('company:co-c');
    w.mem.setMembers('co-c', ['user1', 'member', 'gone']);
    // Added as outside addresses; since then each got an account here. The client's stays outside.
    await w.settings('company:co-c', {}, [{ kind: 'USER', userId: 'user1' }], [outside('Member@contoso.test'), outside('gone@contoso.test'), outside('mgrF@contoso.test'), outside('user1@contoso.test'), outside('client1@contoso.test')]);
    const p = await w.svc.preview(ADMIN, m.id);
    expect(p.people.map((x) => [x.userId, x.email.toLowerCase(), x.role, x.via])).toEqual([
      ['user1', 'user1@contoso.test', 'TO', 'LINK'],
      ['member', 'member@contoso.test', 'CC', 'LINK'],
      [null, 'client1@contoso.test', 'CC', 'PDF'],
    ]);
    expect(p.skipped.map((x) => [x.userId, x.reason])).toEqual([['gone', 'left'], ['mgrF', 'no_company']]);
    await w.svc.send(ADMIN, m.id, p.key);
    expect(w.mails.map((x) => x.to.toLowerCase())).toEqual(['user1@contoso.test', 'member@contoso.test', 'client1@contoso.test']);
    // Whoever gets the link may open it; the others still may not.
    expect((await w.svc.get({ id: 'member', roles: ['EMPLOYEE'] }, m.id)).id).toBe(m.id);
    for (const id of ['mgrF', 'client1']) await expect(w.svc.get({ id, roles: [id === 'client1' ? 'CLIENT' : 'EMPLOYEE'] }, m.id)).rejects.toMatchObject({ status: 404 });
  });

  it('…and no PDF is made for it', async () => {
    const w = world();
    const m = await w.build('company:co-c');
    w.mem.setMembers('co-c', ['member']);
    await w.settings('company:co-c', {}, [], [outside('member@contoso.test')]);
    await w.svc.preview(ADMIN, m.id);
    expect(w.files.files.size).toBe(0);
  });

  it('the next automatic sending: last month’s until it went, then this month’s', async () => {
    const w = world();
    expect(await nextSending(w.mem.store, 'company:co-c', 10, '2027-04-03')).toEqual({ month: '2027-03', on: '2027-04-10', due: false, version: null, approved: false, waiting: [] });
    const m = await w.build('company:co-c');
    expect(await nextSending(w.mem.store, 'company:co-c', 10, '2027-04-12')).toEqual({ month: '2027-03', on: '2027-04-10', due: true, version: 1, approved: true, waiting: [] });
    await w.settings('company:co-c', {}, [{ kind: 'USER', userId: 'user1' }]);
    await w.svc.send(ADMIN, m.id);
    expect(await nextSending(w.mem.store, 'company:co-c', 10, '2027-04-12')).toMatchObject({ month: '2027-04', on: '2027-05-10', due: false });
  });

  it('the plan’s key changes with anyone on it, how they get it, and who is skipped', async () => {
    const w = world();
    const plan = (cc: CcRow[], attachPdf = false) => distributionPlan(w.mem.store, { scopeKey: 'all', companyId: null, rows: [{ kind: 'USER', userId: 'user1' }], cc, attachPdf });
    const keys = [(await plan([])).key, (await plan([], true)).key, (await plan([staffCc('member')])).key, (await plan([staffCc('gone')])).key, (await plan([outside('x@northwind.test')])).key];
    expect(new Set(keys).size).toBe(5);
    expect((await plan([])).key).toBe(keys[0]);
  });
});

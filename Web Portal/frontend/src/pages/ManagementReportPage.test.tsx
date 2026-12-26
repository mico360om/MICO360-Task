import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ManagementReportPage } from './ManagementReportPage';
import { useAuthStore } from '../stores/auth-store';
import type { ManagementContent, ManagementReportDetail, ManagementReportMeta, ManagementSummary } from '../api/monthly-reports';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const fail = (status: number, code: string, message: string) => json({ error: { code, message } }, status);

const content = (): ManagementContent => ({
  cover: { scopeKey: 'company:co-c', scopeName: 'Contoso', month: '2027-03', reports: 3, approved: 2, missing: 1, builtOn: '2027-04-03' },
  kpis: [
    { key: 'projects', label: 'Project reports', value: 1 },
    { key: 'tasksFinished', label: 'Tasks finished', value: 5 },
  ],
  projects: [
    {
      reportId: 'r1', targetKey: 'project:p1', kind: 'PROJECT', id: 'p1', name: 'Contoso HQ', status: 'APPROVED', version: 2, reopenCount: 0, approvedAt: '2027-04-02T05:00:00.000Z',
      numbers: [{ fieldId: 'f_rev', label: 'Revenue', type: 'MONEY', value: 1200, last: 1000, target: null, better: 'HIGHER', rag: null, change: 200, arrow: 'up', good: true }],
      texts: [{ fieldId: 'f_done', label: 'What was achieved', text: 'Level 3 handed over.', cut: false }],
      figures: { tasks: { opened: 4, finished: 5, overdue: 1, onTimePct: 80 }, milestones: { due: 2, finished: 1 }, health: { rag: 'GREEN', reasons: [] }, risks: [], meetings: { held: 3, openActions: 2 }, inspections: { done: 2, failedItems: 1 }, kpis: [], projectKpis: [] },
    },
  ],
  departments: [
    { reportId: 'r2', targetKey: 'department:eng', kind: 'DEPARTMENT', id: 'eng', name: 'Engineering', status: 'APPROVED', version: 1, reopenCount: 0, approvedAt: null, numbers: [], texts: [], figures: null },
  ],
  monthOnMonth: [
    { key: 'projects', label: 'Project reports', now: 1, last: 1, change: 0, good: null },
    { key: 'tasksFinished', label: 'Tasks finished', now: 5, last: 3, change: 2, good: true },
  ],
  missing: [{ target: { key: 'project:p2', kind: 'PROJECT', id: 'p2', name: 'Fabrikam Tower' }, reportId: 'r3', status: 'DRAFT', dueOn: '2027-04-05', overdue: false }],
});

const summary = (): ManagementSummary => ({
  highlights: [{ text: 'Contoso HQ finished 5 tasks.', source: { kind: 'project', id: 'p1', name: 'Contoso HQ' } }],
  challenges: [],
  risks: [{ text: 'No risks were flagged.', source: { kind: 'scope', id: 'company:co-c', name: 'Contoso' } }],
  delays: [],
  recurring: [],
  kpiChanges: [],
  attention: [],
  recommendations: [],
  priorities: [],
});

const detail = (over: Partial<ManagementReportDetail> = {}): ManagementReportDetail => ({
  id: 'm1', scopeKey: 'company:co-c', scopeName: 'Contoso', companyId: 'co-c', month: '2027-03', version: 2, builtAt: '2027-04-03T05:00:00.000Z', builtAuto: false, builtById: 'admin1',
  summarySource: 'ai', summaryLang: 'en', aiMarked: true, reports: 3, approved: 2, missing: 1,
  builtBy: 'Acme Admin', newestVersion: 2, content: content(), summary: summary(), sends: [], can: { edit: true, approve: true, build: true, send: false }, recipientCount: 3,
  state: 'DRAFT', approvedAt: null, approvedBy: null, distribution: null, newestApproved: null, rev: 4, note: null, decisions: null,
  ...over,
});
const APPROVED = { state: 'APPROVED', approvedAt: '2027-04-04T05:00:00.000Z', approvedBy: 'Northwind Admin', newestApproved: 2, can: { edit: false, approve: false, build: true, send: true } } as const;
const plan = (over: object = {}) => ({
  scopeKey: 'company:co-c', scopeName: 'Contoso', month: '2027-03', version: 2, approved: true, attachPdf: false, tooLarge: false, key: 'k1',
  people: [
    { userId: 'u1', name: 'Acme Reader', email: 'reader@acme.test', role: 'TO', via: 'LINK' },
    { userId: 'u2', name: 'Acme Copy', email: 'copy@acme.test', role: 'CC', via: 'LINK' },
    { userId: null, name: 'Board', email: 'board@northwind.test', role: 'CC', via: 'PDF' },
  ],
  skipped: [{ userId: 'u3', name: 'Acme Mover', email: 'mover@acme.test', role: 'TO', via: 'NONE', reason: 'no_company' }],
  ...over,
});
const META_KEYS = ['builtBy', 'state', 'approvedAt', 'approvedBy', 'distribution', 'id', 'scopeKey', 'scopeName', 'companyId', 'month', 'version', 'builtAt', 'builtAuto', 'builtById', 'summarySource', 'summaryLang', 'aiMarked', 'reports', 'approved', 'missing'] as const;
const meta = (d: ManagementReportDetail): ManagementReportMeta => Object.fromEntries(META_KEYS.map((k) => [k, d[k]])) as unknown as ManagementReportMeta;

let calls: Array<{ method: string; url: string; body: unknown }>;
function server(d: ManagementReportDetail, handlers: { send?: () => Response; summary?: (body: unknown) => Response; regenerate?: (body: unknown) => Response; get?: () => ManagementReportDetail; plan?: () => Response; approve?: (body: unknown) => Response; ask?: () => Response; notes?: (body: unknown) => Response } = {}) {
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url);
      const method = (init?.method ?? 'GET').toUpperCase();
      const body = init?.body && typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
      calls.push({ method, url: u, body });
      if (u.endsWith('/management-reports/m1/versions')) return json({ data: [meta(d)] });
      if (u.endsWith('/management-reports/m1/distribution')) return handlers.plan ? handlers.plan() : json({ data: plan() });
      if (u.endsWith('/management-reports/m1/approve')) return handlers.approve!(body);
      if (u.endsWith('/management-reports/m1/ask-approval')) return handlers.ask!();
      if (u.endsWith('/management-reports/m1/notes')) return handlers.notes!(body);
      if (u.endsWith('/management-reports/m1/send') && method === 'POST') return handlers.send ? handlers.send() : json({ data: { version: 2, recipients: 3, emailed: 3, failed: 0, sentAt: '2027-04-03T06:00:00.000Z' } });
      if (u.endsWith('/management-reports/m1/summary') && method === 'PUT') return handlers.summary ? handlers.summary(body) : json({ data: d });
      if (u.endsWith('/management-reports/m1/summary/regenerate')) return handlers.regenerate ? handlers.regenerate(body) : json({ data: d });
      if (u.endsWith('/management-reports/m1')) return json({ data: handlers.get ? handlers.get() : d });
      return json({ data: [] });
    }),
  );
}

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/management-reports/m1']}>
        <Routes>
          <Route path="/management-reports/:id" element={<ManagementReportPage />} />
          <Route path="/management-reports" element={<p>List page</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  useAuthStore.getState().setSession({ user: { id: 'admin1', email: 'admin@acme.test', username: 'admin', roles: ['ADMIN'] }, accessToken: 'at', refreshToken: 'rt' });
});
afterEach(() => {
  vi.unstubAllGlobals();
  useAuthStore.getState().logout();
});

describe('ManagementReportPage', () => {
  it('someone on the distribution list reads it and downloads the PDF, but sees no Build, Send, Edit or Regenerate', async () => {
    const d = detail({ can: { edit: false, approve: false, build: false, send: false } });
    delete d.recipientCount;
    server(d);
    renderPage();
    expect(await screen.findByRole('heading', { name: 'Summary' })).toBeInTheDocument();
    expect(screen.getByText('Contoso HQ finished 5 tasks.')).toBeInTheDocument();
    expect(screen.getAllByText('Prepared with AI').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Download PDF' })).toBeInTheDocument();
    for (const name of ['Build a new version', 'Send to management', 'Edit summary', 'Write again in English', 'Write again in Arabic']) expect(screen.queryByRole('button', { name })).toBeNull();
    // Counts only, and the reports themselves aren't linked for someone who can't open them.
    expect(screen.queryByRole('link', { name: 'Contoso HQ' })).toBeNull();
    expect(screen.getByText('What is missing')).toBeInTheDocument();
    expect(within(screen.getByText('Fabrikam Tower').closest('li')!).getByText('Draft')).toBeInTheDocument();
    // Month on month: bars and the same figures as a table.
    const row = screen.getByRole('rowheader', { name: 'Tasks finished' }).closest('tr')!;
    expect(within(row).getByText('+2')).toBeInTheDocument();
  });

  it('Send to management: the list as the server will send it, person by person, before anything is sent; then exactly that list is named', async () => {
    server(detail({ ...APPROVED, can: { ...APPROVED.can } }));
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Send to management' }));
    const dialog = await screen.findByRole('dialog', { name: 'Send to management?' });
    expect(await within(dialog).findByText('3 people receive it')).toBeInTheDocument();
    const row = (email: string) => dialog.querySelector<HTMLElement>(`[data-recipient="${email}"]`)!;
    expect(row('copy@acme.test')).toHaveTextContent(/CC.*Sign-in link/);
    expect(row('board@northwind.test')).toHaveTextContent(/CC.*Outside address.*PDF attached/);
    expect(dialog.querySelector('[data-skipped]')).toHaveTextContent(/Acme Mover.*No longer in this company/);
    expect(calls.some((c) => c.url.endsWith('/send'))).toBe(false);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send' }));
    expect(await screen.findByText('Version 2 was sent to 3 people.')).toBeInTheDocument();
    expect(calls.filter((c) => c.method === 'POST' && c.url.endsWith('/management-reports/m1/send')).map((c) => c.body)).toEqual([{ previewKey: 'k1' }]);
  });

  it('Send: nobody on the list blocks the confirm; when the list changed meanwhile, the new one is shown', async () => {
    server(detail({ ...APPROVED, can: { ...APPROVED.can } }), { plan: () => json({ data: plan({ people: [], skipped: [] }) }) });
    const view = renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Send to management' }));
    let dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText(/Nobody is on this report’s distribution list yet/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Send' })).toBeDisabled();
    view.unmount();

    const words = 'Who receives this report changed since you looked. Check the list again, then send.';
    server(detail({ ...APPROVED, can: { ...APPROVED.can } }), { send: () => fail(409, 'DISTRIBUTION_CHANGED', words) });
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Send to management' }));
    dialog = await screen.findByRole('dialog');
    await within(dialog).findByText('3 people receive it');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send' }));
    expect(await within(dialog).findByText(words)).toBeInTheDocument();
    await waitFor(() => expect(calls.filter((c) => c.url.endsWith('/distribution'))).toHaveLength(2));
  });

  it('a draft: Approve asks first, names the copy that was read, and locks it; there is no Send before', async () => {
    let now = detail();
    server(now, { get: () => now, approve: () => json({ data: (now = detail({ ...APPROVED, can: { ...APPROVED.can } })) }) });
    renderPage();
    expect(await screen.findByText(/Check the report, then approve it/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send to management' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Approve this report?' });
    expect(dialog).toHaveTextContent('1 report is still missing and is not part of it.');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Approve' }));
    expect(await screen.findByText('Approved. This version is locked and can be sent to management.')).toBeInTheDocument();
    expect(calls.find((c) => c.url.endsWith('/approve'))!.body).toEqual({ rev: 4 });
    for (const name of ['Edit summary', 'Write again in English', 'Approve', 'Add note and decisions']) expect(screen.queryByRole('button', { name })).toBeNull();
    expect(screen.getByRole('button', { name: 'Send to management' })).toBeInTheDocument();
    expect(screen.getAllByText(/Approved by Northwind Admin on/).length).toBeGreaterThan(0);
  });

  it('a company Manager: edits, asks for the approval once, waits, and can’t approve; the single reports aren’t linked', async () => {
    const can = { edit: true, approve: false, build: true, send: false, askApproval: true, openReports: false };
    let now = detail({ can });
    server(now, { get: () => now, ask: () => json({ data: (now = detail({ can: { ...can, askApproval: false }, approvalAsked: { at: '2027-04-03T06:00:00.000Z', by: 'Acme Manager' } })) }) });
    renderPage();
    expect(await screen.findByText(/then ask for approval/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Edit summary' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Contoso HQ' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Ask for approval' }));
    expect(await screen.findByText('The administrators were asked to approve this version.')).toBeInTheDocument();
    expect(screen.getByText(/Acme Manager asked for approval on/)).toBeInTheDocument();
    expect(screen.getByText(/Waiting for an administrator to approve it/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ask for approval' })).toBeNull();
  });

  it('an administrator sees who asked for the approval, and approves', async () => {
    server(detail({ approvalAsked: { at: '2027-04-03T06:00:00.000Z', by: 'Acme Manager' } }));
    renderPage();
    expect(await screen.findByText(/Acme Manager asked for approval on/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Approve' })).toBeInTheDocument();
  });

  it('two administrators at once: the second one is told, and sees the report as it is now', async () => {
    let now = detail();
    server(now, { get: () => now, approve: () => { now = detail({ ...APPROVED, can: { ...APPROVED.can } }); return fail(409, 'ALREADY_APPROVED', 'Northwind Admin already approved this version.'); } });
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Approve' }));
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Approve' }));
    expect(await screen.findByText('Northwind Admin already approved this version.')).toBeInTheDocument();
    expect(await screen.findByText(/Approved and locked/)).toBeInTheDocument();
  });

  it('the management note and the decisions asked: saved together with the copy they were written on', async () => {
    server(detail(), { notes: (body) => json({ data: detail({ rev: 5, note: (body as { note: string }).note, decisions: null }) }) });
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Add note and decisions' }));
    const dialog = await screen.findByRole('dialog', { name: 'Management note and decisions' });
    await userEvent.type(within(dialog).getByLabelText('Management note'), 'A good month.');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save note' }));
    expect(await screen.findByText('A good month.')).toBeInTheDocument();
    expect(calls.find((c) => c.url.endsWith('/notes'))!.body).toEqual({ note: 'A good month.', decisions: null, rev: 4 });
  });

  it('the 12 sections: numbered, each with what its reports gave, an empty one naming what is missing, and nothing shown twice', async () => {
    const c = content();
    c.projects[0]!.texts[0]!.routed = true;
    const from = { reportId: 'r1', targetKey: 'project:p1', kind: 'PROJECT' as const, id: 'p1', name: 'Contoso HQ' };
    c.sections = {
      projects: [{ ...from, title: 'Achievements', fields: [{ fieldId: 'f_done', type: 'LONG_TEXT', label: 'What was achieved', text: 'Level 3 handed over.' }] }],
      hse: [{ ...from, title: 'Safety', fields: [{ fieldId: 'f_near', type: 'NUMBER', label: 'Near misses', number: { value: 2, last: 1, target: null, rag: null, change: 1, good: false } }, { fieldId: 'f_t', type: 'TABLE', label: 'Actions', table: { columns: ['Action', 'Days'], rows: [['Clean up', '3']], more: 2 } }] }],
    };
    c.companies = [{ companyId: 'co-c', name: 'Contoso', reports: 3, approved: 2, overdue: 0, tasksFinished: 5, tasksOverdue: 1, milestonesDue: 2, milestonesFinished: 1, healthGreen: 1, healthAmber: 0, healthRed: 0 }];
    const s = { ...summary(), recurring: [{ text: 'Late deliveries.', source: { kind: 'project' as const, id: 'p1', name: 'Contoso HQ' }, places: [{ kind: 'project' as const, id: 'p1', name: 'Contoso HQ', month: '2027-03' }, { kind: 'project' as const, id: 'p1', name: 'Contoso HQ', month: '2027-02' }] }], priorities: [{ text: 'Finish level 4.', source: { kind: 'project' as const, id: 'p1', name: 'Contoso HQ' } }] };
    server(detail({ content: c, summary: s, decisions: 'Approve the crane.' }));
    const view = renderPage();
    await screen.findByRole('heading', { name: '1. Executive summary' });
    const section = (k: string) => view.container.querySelector<HTMLElement>(`[data-report-section="${k}"]`)!;
    expect([...view.container.querySelectorAll('[data-report-section]')].map((x) => x.querySelector('h2')!.textContent)).toEqual([
      '2. Company-wise performance', '3. Department achievements', '4. Project progress', '5. HR and manpower', '6. Finance', '7. Operations and activities', '8. HSE', '9. Challenges and risks', '10. Pending matters', '11. Management decisions required', '12. Plans and priorities for next month',
    ]);
    expect(screen.getAllByText('Level 3 handed over.')).toHaveLength(1);
    expect(within(section('projects')).getByText('Level 3 handed over.')).toBeInTheDocument();
    expect(within(section('companies')).getAllByText('2 of 3').length).toBeGreaterThan(0);
    expect(within(section('hse')).getByText('Near misses')).toBeInTheDocument();
    expect(within(section('hse')).getByText('2 more rows are in the report.')).toBeInTheDocument();
    expect(section('finance')).toHaveTextContent('No approved report gave information for this section.');
    expect(section('finance')).toHaveTextContent('Reports still missing: Fabrikam Tower.');
    expect(section('challenges')).toHaveTextContent(/Late deliveries\..*Contoso HQ.*Contoso HQ · February 2027/);
    expect(section('decisions')).toHaveTextContent('Approve the crane.');
    expect(section('plans')).toHaveTextContent('Finish level 4.');
    // The KPI changes are the system's own: not in the editor.
    await userEvent.click(screen.getByRole('button', { name: 'Edit summary' }));
    expect(view.container.querySelector('[data-edit-part="recurring"]')).not.toBeNull();
    expect(view.container.querySelector('[data-edit-part="kpiChanges"]')).toBeNull();
  });

  it('Send says when this version already went, and to how many', async () => {
    server(detail({ ...APPROVED, can: { ...APPROVED.can } }), { plan: () => json({ data: plan({ lastSent: { at: '2027-04-05T05:00:00.000Z', recipients: 7, sending: false } }) }) });
    const view = renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Send to management' }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText(/^Already sent on .*2027.* to 7 people\.$/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Send' })).toBeEnabled();
    view.unmount();
    // Still going out (another administrator pressed Send): not a second time.
    server(detail({ ...APPROVED, can: { ...APPROVED.can } }), { plan: () => json({ data: plan({ lastSent: { at: '2027-04-05T05:00:00.000Z', recipients: 7, sending: true } }) }) });
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Send to management' }));
    expect(await screen.findByText('This version is being sent right now. Wait until that is finished before sending it again.')).toBeInTheDocument();
    expect(within(screen.getByRole('dialog')).getByRole('button', { name: 'Send' })).toBeDisabled();
  });

  describe('someone else changes the report while a window is open', () => {
    const CHANGED = 'This report changed since you opened it. Reload it to read the latest copy, then try again.';
    /** A server that refuses an old `rev`, like the real one; `elsewhere` changes the report behind the page's back. */
    function shared() {
      let now = detail({ note: 'First words', summarySource: 'plain', aiMarked: false });
      const write = (body: unknown, next: (b: Record<string, unknown>) => Partial<ManagementReportDetail>) => {
        const b = body as Record<string, unknown> & { rev: number };
        if (b.rev !== now.rev) return fail(409, 'REPORT_CHANGED', CHANGED);
        now = { ...now, ...next(b), rev: now.rev + 1 };
        return json({ data: now });
      };
      server(now, {
        get: () => now,
        notes: (b) => write(b, (x) => ({ note: x.note as string })),
        approve: (b) => write(b, () => ({ ...APPROVED, can: { ...APPROVED.can } })),
        summary: (b) => write(b, (x) => ({ summary: x.summary as ManagementSummary, summarySource: 'edited' })),
        regenerate: () => json({ data: now }),
      });
      return { now: () => now, elsewhere: (over: Partial<ManagementReportDetail>) => (now = { ...now, ...over, rev: now.rev + 1 }) };
    }
    /** The page reads the report again by itself (as it does when its window is looked at again). */
    const readAgain = async (words: string) => {
      window.dispatchEvent(new Event('visibilitychange'));
      await waitFor(() => expect(document.body).toHaveTextContent(words));
    };
    const revs = (path: string) => calls.filter((c) => c.method !== 'GET' && c.url.endsWith(path)).map((c) => (c.body as { rev: number }).rev);

    it('the note: the copy that was opened is named, though the page has read a newer one; the newest words are loaded before saving again', async () => {
      const s = shared();
      renderPage();
      await userEvent.click(await screen.findByRole('button', { name: 'Edit note and decisions' }));
      const dialog = await screen.findByRole('dialog', { name: 'Management note and decisions' });
      const box = () => within(dialog).getByLabelText('Management note');
      await userEvent.type(box(), ' and mine');
      s.elsewhere({ note: 'Words by a colleague' });
      await readAgain('Words by a colleague');
      expect(box()).toHaveValue('First words and mine');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Save note' }));
      expect(await within(dialog).findByText(/Somebody changed this report while you were writing/)).toBeInTheDocument();
      expect(revs('/notes')).toEqual([4]);
      expect(s.now().note).toBe('Words by a colleague');
      // My words stay to be copied, but can't be saved over theirs.
      expect(box()).toHaveValue('First words and mine');
      expect(within(dialog).queryByRole('button', { name: 'Save note' })).toBeNull();
      await userEvent.click(within(dialog).getByRole('button', { name: 'Load the newest text' }));
      await waitFor(() => expect(box()).toHaveValue('Words by a colleague'));
      expect(box()).toHaveFocus();
      await userEvent.type(box(), ' and mine');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Save note' }));
      await waitFor(() => expect(s.now().note).toBe('Words by a colleague and mine'));
      expect(revs('/notes')).toEqual([4, 5]);
    });

    it('Approve: names the copy that was read when the question opened; refused, it closes and says why', async () => {
      const s = shared();
      renderPage();
      await userEvent.click(await screen.findByRole('button', { name: 'Approve' }));
      const dialog = await screen.findByRole('alertdialog', { name: 'Approve this report?' });
      s.elsewhere({ note: 'Words by a colleague' });
      await readAgain('Words by a colleague');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Approve' }));
      expect(await screen.findByText(CHANGED)).toBeInTheDocument();
      expect(revs('/approve')).toEqual([4]);
      expect(s.now().state).toBe('DRAFT');
      expect(screen.queryByRole('alertdialog')).toBeNull();
      // Read, and asked again: now it is that copy.
      await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
      await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Approve' }));
      expect(await screen.findByText(/Approved and locked/)).toBeInTheDocument();
      expect(revs('/approve')).toEqual([4, 5]);
    });

    it('the summary: an old copy can’t replace a colleague’s; the newest is loaded first', async () => {
      const s = shared();
      renderPage();
      await userEvent.click(await screen.findByRole('button', { name: 'Edit summary' }));
      await userEvent.type(screen.getByLabelText('Highlights: item 1'), ' Mine.');
      // The note and the approval wait for it: they would change the copy under the editor.
      expect(screen.getByRole('button', { name: 'Approve' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Edit note and decisions' })).toBeDisabled();
      s.elsewhere({ builtBy: 'Northwind Admin', summary: { ...summary(), highlights: [{ text: 'Theirs.', source: { kind: 'project', id: 'p1', name: 'Contoso HQ' } }] }, summarySource: 'edited' });
      await readAgain('Prepared by Northwind Admin');
      await userEvent.click(screen.getByRole('button', { name: 'Save summary' }));
      expect(await screen.findByText(/Somebody changed this report while you were writing/)).toBeInTheDocument();
      expect(screen.getByLabelText('Highlights: item 1')).toHaveValue('Contoso HQ finished 5 tasks. Mine.');
      expect(screen.queryByRole('button', { name: 'Save summary' })).toBeNull();
      await userEvent.click(screen.getByRole('button', { name: 'Load the newest text' }));
      await waitFor(() => expect(screen.getByLabelText('Highlights: item 1')).toHaveValue('Theirs.'));
      await waitFor(() => expect(screen.getByLabelText('Highlights: item 1')).toHaveFocus());
      await userEvent.type(screen.getByLabelText('Highlights: item 1'), ' And mine.');
      await userEvent.click(screen.getByRole('button', { name: 'Save summary' }));
      await waitFor(() => expect(s.now().summary?.highlights[0]?.text).toBe('Theirs. And mine.'));
      expect(revs('/summary')).toEqual([4, 5]);
      expect(await screen.findByRole('button', { name: 'Approve' })).toBeEnabled();
    });

    it('the page doesn’t look for the AI’s wording while a window or the editor is open, and does again after', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        shared();
        renderPage();
        await userEvent.click(await screen.findByRole('button', { name: 'Write AI summary' }));
        expect(await screen.findByText(/The plain summary is shown now/)).toBeInTheDocument();
        const gets = () => calls.filter((c) => c.method === 'GET' && c.url.endsWith('/management-reports/m1')).length;
        const quietThenAgain = async (open: string, close: string) => {
          await userEvent.click(screen.getByRole('button', { name: open }));
          const before = gets();
          // Longer than the page would have looked at all (3 minutes).
          await vi.advanceTimersByTimeAsync(200_000);
          expect(gets()).toBe(before);
          await userEvent.click(screen.getByRole('button', { name: close }));
          await vi.advanceTimersByTimeAsync(16_000);
          await waitFor(() => expect(gets()).toBeGreaterThan(before));
        };
        await quietThenAgain('Edit summary', 'Cancel');
        await quietThenAgain('Edit note and decisions', 'Cancel');
        await quietThenAgain('Approve', 'Cancel');
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it('distribution history: every person, how, and what happened; “Sent” is explained', async () => {
    server(detail({ ...APPROVED, state: 'SENT', can: { ...APPROVED.can }, sends: [{ sentAt: '2027-04-04T06:00:00.000Z', by: null, auto: true, recipients: 2, version: 2, people: [
      { name: 'Acme Reader', email: 'reader@acme.test', role: 'TO', via: 'LINK', result: 'SENT', reason: null },
      { name: 'Board', email: 'board@northwind.test', role: 'CC', via: 'PDF', result: 'SKIPPED', reason: 'file_too_large' },
    ] }, { sentAt: '2027-04-04T05:30:00.000Z', by: 'Acme Admin', auto: false, recipients: 3, version: 2 }] }));
    const view = renderPage();
    await screen.findByRole('heading', { name: 'Distribution history' });
    const sends = view.container.querySelectorAll<HTMLElement>('[data-send]');
    expect(sends).toHaveLength(2);
    expect(sends[0]).toHaveTextContent(/Automatic.*2 people/);
    expect(within(sends[0]!).getByText('Board').closest('li')).toHaveTextContent(/CC · PDF attached · Not sent: file too large.*Not sent/);
    expect(sends[1]!.querySelector('[data-send-people]')).toBeNull();
    expect(screen.getByText(/our email service accepted it/)).toBeInTheDocument();
  });

  it('an administrator edits the summary: the edit is sent with each item’s source and the summary is marked Edited', async () => {
    const d = detail();
    server(d, {
      summary: (body) => {
        const s = (body as { summary: ManagementSummary }).summary;
        return json({ data: detail({ summarySource: 'edited', aiMarked: true, summary: { ...summary(), highlights: s.highlights.map((i) => ({ text: i.text, source: { ...i.source, name: 'Contoso HQ' } })), aiOrigin: true } }) });
      },
    });
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Edit summary' }));
    const box = screen.getByLabelText('Highlights: item 1');
    await userEvent.clear(box);
    await userEvent.type(box, 'Contoso HQ handed over level 3.');
    await userEvent.click(screen.getByRole('button', { name: 'Save summary' }));
    expect(await screen.findByText('Edited')).toBeInTheDocument();
    expect(screen.getByText('Contoso HQ handed over level 3.')).toBeInTheDocument();
    expect(screen.getAllByText('Prepared with AI').length).toBeGreaterThan(0);
    const put = calls.find((c) => c.method === 'PUT')!;
    expect(put.url).toMatch(/\/management-reports\/m1\/summary$/);
    expect((put.body as { summary: Record<string, unknown> }).summary).toEqual({
      highlights: [{ text: 'Contoso HQ handed over level 3.', source: { kind: 'project', id: 'p1' } }],
      challenges: [],
      risks: [{ text: 'No risks were flagged.', source: { kind: 'scope', id: 'company:co-c' } }],
      delays: [],
      recurring: [],
      kpiChanges: [],
      attention: [],
      recommendations: [],
      priorities: [],
    });
    expect((put.body as { rev: number }).rev).toBe(4);
  });

  it('a blank item blocks Save; a refused edit shows the server’s words and keeps the editor open', async () => {
    server(detail(), { summary: () => fail(400, 'VALIDATION', 'Every item of the summary must point to a project or department of this report.') });
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Edit summary' }));
    await userEvent.click(screen.getByRole('button', { name: 'Add to Delays' }));
    expect(screen.getByRole('button', { name: 'Save summary' })).toBeDisabled();
    expect(screen.getByText('Every item needs some words. Write them, or remove the item.')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Delays: item 1'), 'Fabrikam Tower is late.');
    expect(screen.getByRole('button', { name: 'Save summary' })).toBeEnabled();
    await userEvent.click(screen.getByRole('button', { name: 'Save summary' }));
    expect(await screen.findByText('Every item of the summary must point to a project or department of this report.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save summary' })).toBeInTheDocument();
  });

  it('regenerate: the same facts and language say nothing changed; Arabic asks for lang ar', async () => {
    server(detail());
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Write again in English' }));
    expect(await screen.findByText(/Nothing changed: the figures and the language are the same/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Write again in Arabic' }));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/summary/regenerate') && (c.body as { lang: string }).lang === 'ar')).toBe(true));
  });

  it('a plain summary (an automatic build with the AI switch off): “Write AI summary” asks the AI in its language, charged to this administrator; the page says so and looks for its wording', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const plain = detail({ summarySource: 'plain', aiMarked: false });
      server(plain, { regenerate: () => json({ data: plain }) });
      renderPage();
      const write = await screen.findByRole('button', { name: 'Write AI summary' });
      expect(screen.queryByRole('button', { name: 'Write again in English' })).toBeNull();
      expect(screen.getByRole('button', { name: 'Write again in Arabic' })).toBeInTheDocument();
      await userEvent.click(write);
      await waitFor(() => expect(calls.find((c) => c.url.endsWith('/summary/regenerate'))?.body).toEqual({ lang: 'en' }));
      expect(await screen.findByText(/The plain summary is shown now/)).toBeInTheDocument();
      expect(screen.queryByText(/Nothing changed/)).toBeNull();
      const gets = () => calls.filter((c) => c.method === 'GET' && c.url.endsWith('/management-reports/m1')).length;
      const before = gets();
      await vi.advanceTimersByTimeAsync(16_000);
      await waitFor(() => expect(gets()).toBeGreaterThan(before));
    } finally {
      vi.useRealTimers();
    }
  });

  it('a project’s report condensed: the target colour of a number, its target, the KPI lights and the early warnings', async () => {
    const c = content();
    c.projects[0]!.numbers[0] = { ...c.projects[0]!.numbers[0]!, target: 1500, rag: 'amber' };
    c.projects[0]!.figures = { ...c.projects[0]!.figures!, kpis: [{ metric: 'onTime', value: 80, light: 'green' }], risks: [{ code: 'LATE_MILESTONES', text: '2 milestones are late.' }] };
    server(detail({ content: c }));
    renderPage();
    const card = (await screen.findByText('Revenue')).closest('li')!;
    expect(within(card).getByText('Close')).toBeInTheDocument();
    expect(within(card).getByText('Target: 1,500')).toBeInTheDocument();
    expect(within(card.querySelector('[data-kpi="onTime"]') as HTMLElement).getByText('On target')).toBeInTheDocument();
    expect(within(card).getByText('Early warnings')).toBeInTheDocument();
    expect(within(card).getByText('2 milestones are late.')).toBeInTheDocument();
  });
});

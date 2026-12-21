import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { MonthlyReportPage } from './MonthlyReportPage';
import { useAuthStore } from '../stores/auth-store';
import type { MonthlyReportDetail, ReportCan } from '../api/monthly-reports';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const problem = (status: number, code: string, message: string, details?: unknown) => json({ error: { code, message, details } }, status);

const can = (over: Partial<ReportCan> = {}): ReportCan => ({ edit: false, submit: false, recall: false, startReview: false, comment: false, return: false, approve: false, reopen: false, approvalOpensOn: null, ...over });

function detail(over: { can?: Partial<ReportCan>; status?: MonthlyReportDetail['report']['status']; version?: number; answers?: Record<string, unknown>; lock?: MonthlyReportDetail['lock']; role?: Partial<MonthlyReportDetail['role']> } = {}): MonthlyReportDetail {
  return {
    report: {
      id: 'r1', targetKey: 'project:p1', kind: 'PROJECT', projectId: 'p1', departmentId: null, name: 'Contoso Tower', month: '2027-03', status: over.status ?? 'DRAFT', lang: 'en',
      openedOn: '2027-03-20', dueOn: '2027-04-05', openedLate: false, overdue: false, version: over.version ?? 3, templateVersion: 1,
      submittedAt: null, submittedById: null, approvedAt: null, approvedById: null, reopenCount: 0,
    },
    structure: [
      {
        id: 's_a',
        title: 'Achievements',
        fields: [
          { id: 'f_summary', type: 'SHORT_TEXT', label: 'Summary', required: true },
          { id: 'f_spend', type: 'MONEY', label: 'Spend', required: false, currency: 'OMR', better: 'LOWER' },
          { id: 'f_kpis', type: 'AUTO', label: 'Key figures', required: false, block: 'tasks' },
        ],
      },
    ],
    answers: over.answers ?? { f_summary: 'Northwind handover done', f_spend: 1200 },
    files: [],
    figures: { tasks: { opened: 5, finished: 4, overdue: 1, onTimePct: 80 }, milestones: { due: 1, finished: 1 }, health: { rag: 'GREEN', reasons: [] }, risks: [], meetings: { held: 2, openActions: 1 }, inspections: { done: 0, failedItems: 0 }, kpis: [], projectKpis: [] },
    figuresNote: { kind: 'running', upTo: '2027-03-21' },
    last: { month: '2027-02', answers: { f_spend: 1000 }, figures: null },
    comments: [],
    can: can({ edit: true, submit: true, comment: true, approvalOpensOn: '2027-04-02', ...over.can }),
    role: { submitter: true, reviewer: false, admin: false, ...over.role },
    lock: over.lock ?? null,
  };
}

let calls: Array<{ url: string; method: string; body?: unknown }>;
let current: MonthlyReportDetail;
let onSave: (body: { answers: Record<string, unknown>; version: number }) => Response;
let onLock: () => Response;

function server(start: MonthlyReportDetail) {
  calls = [];
  current = start;
  onSave = (b) => json({ data: { version: b.version + 1, status: 'DRAFT', savedAt: '2027-03-21T06:42:00.000Z', lock: { until: '2027-03-21T06:47:00.000Z' } } });
  onLock = () => json({ data: { holder: { id: 'me', name: 'Acme Writer' }, until: '2027-03-21T06:47:00.000Z', mine: true } });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url);
      const method = init?.method ?? 'GET';
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
      calls.push({ url: u, method, body });
      if (u.endsWith('/config')) return json({ data: { timeZone: 'Asia/Muscat', productName: '', companyName: '', serverTime: new Date().toISOString() } });
      if (u.endsWith('/monthly-reports/r1/answers') && method === 'PUT') return onSave(body);
      if (u.endsWith('/monthly-reports/r1/lock') && method === 'POST') return onLock();
      if (u.endsWith('/monthly-reports/r1/comments') && method === 'POST') return json({ data: { ...current, comments: [{ id: 'c1', type: 'COMMENT', fieldId: body.fieldId ?? null, body: body.body, at: '2027-03-21T07:00:00.000Z', by: { id: 'me', name: 'Fabrikam Reviewer' }, byName: 'Fabrikam Reviewer' }] } }, 201);
      if (u.endsWith('/monthly-reports/r1') && method === 'GET') return json({ data: current });
      return json({ data: [] });
    }),
  );
}

function renderPage(autosaveMs = 20) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/monthly-reports/r1']}>
        <Routes>
          <Route path="/monthly-reports/:id" element={<MonthlyReportPage autosaveMs={autosaveMs} />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const saves = () => calls.filter((c) => c.method === 'PUT' && c.url.endsWith('/answers'));

beforeEach(() => {
  localStorage.clear();
  useAuthStore.getState().setSession({ user: { id: 'me', email: 'writer@acme.test', username: 'writer', roles: ['EMPLOYEE'] }, accessToken: 'at', refreshToken: 'rt' });
});
afterEach(() => {
  vi.unstubAllGlobals();
  useAuthStore.getState().logout();
});

describe('MonthlyReportPage — writing', () => {
  it('autosave sends the version it was typed on, then says “Saved · time”', async () => {
    server(detail());
    renderPage();
    const box = await screen.findByLabelText(/^Summary/);
    await userEvent.type(box, '!');
    await waitFor(() => expect(saves()).toHaveLength(1));
    expect(saves()[0]!.body).toEqual({ answers: { f_summary: 'Northwind handover done!', f_spend: 1200 }, version: 3 });
    expect(await screen.findByText(/^Saved · \d{2}:\d{2}$/)).toBeInTheDocument();
    // The next save names the copy the server answered with.
    await userEvent.type(box, '?');
    await waitFor(() => expect(saves()).toHaveLength(2));
    expect((saves()[1]!.body as { version: number }).version).toBe(4);
  });

  it('a 409 (someone saved a newer copy) shows the banner with Reload, and stops saving', async () => {
    server(detail());
    onSave = () => problem(409, 'REPORT_VERSION', 'Someone saved a newer copy of this report. Open it again to see the changes.', { version: 5 });
    renderPage();
    await userEvent.type(await screen.findByLabelText(/^Summary/), 'x');
    const banner = await screen.findByRole('alert');
    expect(banner).toHaveTextContent('Someone saved a newer copy of this report while you were typing.');
    // Read only until reloaded.
    expect(screen.queryByLabelText(/^Summary/)).toBeNull();
    current = detail({ version: 5, answers: { f_summary: 'Their words', f_spend: 900 } });
    await userEvent.click(within(banner).getByRole('button', { name: 'Reload' }));
    expect(await screen.findByDisplayValue('Their words')).toBeInTheDocument();
    expect(screen.queryByText(/Someone saved a newer copy/)).toBeNull();
    expect(saves()).toHaveLength(1);
  });

  it('someone else holds the lock: the banner names them, the fields are read only, Take over opens them', async () => {
    server(detail({ lock: { holder: { id: 'u2', name: 'Fabrikam Writer' }, until: new Date(Date.now() + 4 * 60_000).toISOString(), mine: false } }));
    renderPage();
    const banner = await screen.findByText(/Fabrikam Writer is editing this report right now/);
    expect(screen.queryByLabelText(/^Summary/)).toBeNull();
    expect(screen.getByText('Northwind handover done')).toBeInTheDocument();
    await userEvent.click(within(banner.closest('[data-lock-banner]') as HTMLElement).getByRole('button', { name: 'Take over' }));
    expect(calls.find((c) => c.url.endsWith('/lock'))?.body).toEqual({ takeOver: true });
    expect(await screen.findByLabelText(/^Summary/)).toBeInTheDocument();
    expect(document.querySelector('[data-lock-banner]')).toBeNull();
  });

  it('a save refused because someone took the lock shows the lock banner', async () => {
    server(detail());
    onSave = () => problem(409, 'REPORT_LOCKED', 'Fabrikam Writer is editing this report right now.', { holder: { id: 'u2', name: 'Fabrikam Writer' }, until: '2027-03-21T06:47:00.000Z' });
    renderPage();
    await userEvent.type(await screen.findByLabelText(/^Summary/), 'x');
    expect(await screen.findByText(/Fabrikam Writer is editing this report right now/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Take over' })).toBeInTheDocument();
  });

  it('puts back this browser’s unsaved copy when the server still has the copy it was typed on, and saves it', async () => {
    localStorage.setItem('mico360.u.me.monthly-report.draft.r1', JSON.stringify({ version: 3, answers: { f_summary: 'Typed offline', f_spend: 1200 }, at: 1 }));
    server(detail());
    renderPage();
    expect(await screen.findByDisplayValue('Typed offline')).toBeInTheDocument();
    expect(screen.getByText(/were put back from this browser/)).toBeInTheDocument();
    await waitFor(() => expect(saves()).toHaveLength(1));
    expect(saves()[0]!.body).toMatchObject({ answers: { f_summary: 'Typed offline' }, version: 3 });
  });

  it('does not put back a copy typed on an older version', async () => {
    localStorage.setItem('mico360.u.me.monthly-report.draft.r1', JSON.stringify({ version: 2, answers: { f_summary: 'Old words' }, at: 1 }));
    server(detail());
    renderPage();
    expect(await screen.findByDisplayValue('Northwind handover done')).toBeInTheDocument();
    expect(screen.queryByDisplayValue('Old words')).toBeNull();
    expect(localStorage.getItem('mico360.u.me.monthly-report.draft.r1')).toBeNull();
  });

  it('Submit saves what is waiting first; a missing required field is named and marked', async () => {
    server(detail());
    renderPage(5000);
    await userEvent.type(await screen.findByLabelText(/^Summary/), '.');
    const real = fetch;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => (String(url).endsWith('/submit') ? (calls.push({ url: String(url), method: 'POST' }), problem(400, 'VALIDATION', 'Fill in these fields before you submit: Summary.', { missing: ['Summary'] })) : real(url, init))));
    await userEvent.click(screen.getByRole('button', { name: 'Submit' }));
    expect(await screen.findByText('Fill in these fields before you submit: Summary.')).toBeInTheDocument();
    const order = calls.filter((c) => c.method !== 'GET').map((c) => c.url.split('/').pop());
    expect(order).toEqual(['answers', 'submit']);
    expect(document.querySelector('[data-report-field="f_summary"]')!.textContent).toContain('Required');
  });

  it('shows last month beside a number, the part-month note and the automatic figures', async () => {
    server(detail());
    renderPage();
    await screen.findByLabelText('Spend');
    expect(screen.getByText(/Month still running — figures up to/)).toBeInTheDocument();
    const field = document.querySelector('[data-report-field="f_spend"]')!;
    // 1,000 → 1,200 OMR, and lower is better: up is worse.
    expect(field.querySelector('[data-compare="up"]')!.textContent).toMatch(/Last month: 1,000 OMR/);
    expect(field.querySelector('[data-compare="up"] .text-danger')).not.toBeNull();
    expect(document.querySelector('[data-figure="tasks.finished"]')!.textContent).toContain('4');
  });
});

describe('MonthlyReportPage — reviewing', () => {
  const reviewer = { role: { submitter: false, reviewer: true }, status: 'SUBMITTED' as const };

  it('a reviewer reads it: nothing to type in; a field’s Comment button opens its comments', async () => {
    server(detail({ ...reviewer, can: { edit: false, submit: false, comment: true, startReview: true, return: true } }));
    renderPage();
    expect(await screen.findByText('Northwind handover done')).toBeInTheDocument();
    // The only box is the report's comment box.
    expect(screen.getAllByRole('textbox').map((b) => b.getAttribute('id') && document.querySelector(`label[for="${b.id}"]`)?.textContent)).toEqual(['Add a comment']);
    expect(screen.getByText(/Read only: you review this report/)).toBeInTheDocument();
    expect(document.querySelector('[data-save-state]')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Comment on “Summary”' }));
    const dialog = await screen.findByRole('dialog', { name: 'Comments on “Summary”' });
    await userEvent.type(within(dialog).getByLabelText('Your comment'), 'Say which floors');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send comment' }));
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('/comments'))?.body).toEqual({ body: 'Say which floors', fieldId: 'f_summary' }));
    expect(await within(dialog).findByText('Say which floors')).toBeInTheDocument();
  });

  it('Approve is disabled before day 2 of the next month, saying when approval opens', async () => {
    server(detail({ ...reviewer, can: { edit: false, submit: false, comment: true, startReview: true, return: true, approve: false, approvalOpensOn: '2027-04-02' } }));
    renderPage();
    const approve = await screen.findByRole('button', { name: 'Approve' });
    expect(approve).toBeDisabled();
    const reason = document.querySelector('[data-approve-reason]')!;
    expect(reason.textContent).toMatch(/^Approval opens on .*2027\.$/);
    expect(approve).toHaveAttribute('aria-describedby', reason.id);
  });

  it('Approve and Return name the copy on the screen; a newer copy is refused and the page offers Reload', async () => {
    server(detail({ ...reviewer, version: 7, can: { edit: false, submit: false, comment: true, return: true, approve: true, approvalOpensOn: null } }));
    const real = fetch;
    let stale = true;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        const u = String(url);
        if (u.endsWith('/approve') || u.endsWith('/return')) {
          calls.push({ url: u, method: 'POST', body: JSON.parse(String(init?.body ?? '{}')) });
          if (stale) return problem(409, 'REPORT_VERSION', 'This report changed since you opened it. Reload it to read the latest copy, then try again.', { version: 9 });
          return json({ data: detail({ ...reviewer, status: 'APPROVED', version: 9, can: { edit: false, submit: false } }) });
        }
        return real(url, init);
      }),
    );
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Approve' }));
    expect(calls.find((c) => c.url.endsWith('/approve'))!.body).toEqual({ version: 7 });
    const banner = await screen.findByText('This report changed since you opened it. Reload to read the latest copy before you approve or return it.');
    const box = banner.closest('[role="alert"]') as HTMLElement;
    expect(within(box).getByRole('button', { name: 'Reload' })).toBeInTheDocument();
    // Reload reads the newest copy (version 9), and Approve then names it.
    current = detail({ ...reviewer, version: 9, can: { edit: false, submit: false, comment: true, return: true, approve: true, approvalOpensOn: null } });
    stale = false;
    await userEvent.click(within(box).getByRole('button', { name: 'Reload' }));
    await waitFor(() => expect(screen.queryByText(/This report changed since you opened it/)).toBeNull());
    await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(calls.filter((c) => c.url.endsWith('/approve')).map((c) => c.body)).toEqual([{ version: 7 }, { version: 9 }]));
  });

  it('Return sends the reason with the version on the screen', async () => {
    server(detail({ ...reviewer, version: 4, can: { edit: false, submit: false, comment: true, return: true } }));
    const real = fetch;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => (String(url).endsWith('/return') ? (calls.push({ url: String(url), method: 'POST', body: JSON.parse(String(init?.body ?? '{}')) }), json({ data: detail({ ...reviewer, status: 'RETURNED', version: 4 }) })) : real(url, init))));
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Return for changes' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByRole('textbox'), 'Please add the photos.');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Return' }));
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('/return'))?.body).toEqual({ reason: 'Please add the photos.', version: 4 }));
  });

  it('a stale Return keeps the dialog open with the typed reason, says why and offers Reload; Return then names the newer copy', async () => {
    server(detail({ ...reviewer, version: 4, can: { edit: false, submit: false, comment: true, return: true } }));
    const real = fetch;
    let stale = true;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        const u = String(url);
        if (u.endsWith('/return')) {
          calls.push({ url: u, method: 'POST', body: JSON.parse(String(init?.body ?? '{}')) });
          if (stale) return problem(409, 'REPORT_VERSION', 'This report changed since you opened it. Reload it to read the latest copy, then try again.', { version: 6 });
          return json({ data: detail({ ...reviewer, status: 'RETURNED', version: 6 }) });
        }
        return real(url, init);
      }),
    );
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Return for changes' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByRole('textbox'), 'Please add the photos.');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Return' }));
    await waitFor(() => expect(calls.filter((c) => c.url.endsWith('/return'))).toHaveLength(1));
    // Still open, with the reason as typed, the stale message and Reload inside the dialog.
    const still = await screen.findByRole('dialog');
    expect(within(still).getByRole('textbox')).toHaveValue('Please add the photos.');
    expect(await within(still).findByText('This report changed since you opened it. Reload to read the latest copy before you approve or return it.')).toBeInTheDocument();
    current = detail({ ...reviewer, version: 6, can: { edit: false, submit: false, comment: true, return: true } });
    stale = false;
    await userEvent.click(within(still).getByRole('button', { name: 'Reload' }));
    await waitFor(() => expect(within(screen.getByRole('dialog')).queryByText(/This report changed since you opened it/)).toBeNull());
    expect(within(screen.getByRole('dialog')).getByRole('textbox')).toHaveValue('Please add the photos.');
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Return' }));
    await waitFor(() => expect(calls.filter((c) => c.url.endsWith('/return')).map((c) => c.body)).toEqual([{ reason: 'Please add the photos.', version: 4 }, { reason: 'Please add the photos.', version: 6 }]));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('your own submission: Approve is disabled — someone else must approve it', async () => {
    server(detail({ status: 'SUBMITTED', role: { submitter: true, reviewer: true, admin: true }, can: { edit: false, submit: false, recall: true, comment: true, return: true, reopen: false, approve: false, approvalOpensOn: null, approveBlockedOwn: true } }));
    renderPage();
    expect(await screen.findByRole('button', { name: 'Approve' })).toBeDisabled();
    expect(screen.getByText('You submitted this report, so someone else must approve it.')).toBeInTheDocument();
  });

  it('…and when there is no one else, it says an administrator must add a reviewer in setup', async () => {
    server(detail({ status: 'UNDER_REVIEW', role: { submitter: true, reviewer: false, admin: true }, can: { edit: false, submit: false, comment: true, return: true, approve: false, approvalOpensOn: null, approveBlockedOwn: true, noOtherReviewer: true } }));
    renderPage();
    expect(await screen.findByRole('button', { name: 'Approve' })).toBeDisabled();
    expect(screen.getByText(/No other reviewer or administrator can approve it yet: an administrator must add a reviewer in Monthly reports setup\./)).toBeInTheDocument();
  });

  it('a report that isn’t there (or isn’t this person’s) says so', async () => {
    server(detail());
    vi.stubGlobal('fetch', vi.fn(async (url: string) => (String(url).endsWith('/config') ? json({ data: { timeZone: 'Asia/Muscat' } }) : problem(404, 'NOT_FOUND', 'That report doesn’t exist.'))));
    renderPage();
    expect(await screen.findByRole('heading', { name: 'This report isn’t available' })).toBeInTheDocument();
  });
});

describe('MonthlyReportPage — review fixes', () => {
  it('going from report A to report B (a notice link) shows B’s own answers and sends A’s waiting save to A only', async () => {
    const a = detail();
    const b: MonthlyReportDetail = { ...detail({ answers: { f_summary: 'Fabrikam words', f_spend: 50 } }), report: { ...detail().report, id: 'r2', name: 'Fabrikam Depot' } };
    calls = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        const u = String(url);
        const method = init?.method ?? 'GET';
        const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
        calls.push({ url: u, method, body });
        if (u.endsWith('/config')) return json({ data: { timeZone: 'Asia/Muscat', productName: '', companyName: '', serverTime: new Date().toISOString() } });
        if (u.endsWith('/answers') && method === 'PUT') return json({ data: { version: body.version + 1, status: 'DRAFT', savedAt: '2027-03-21T06:42:00.000Z', lock: { until: '2027-03-21T06:47:00.000Z' } } });
        if (u.endsWith('/monthly-reports/r1') && method === 'GET') return json({ data: a });
        if (u.endsWith('/monthly-reports/r2') && method === 'GET') return json({ data: b });
        return json({ data: [] });
      }),
    );
    function GoToB() {
      const navigate = useNavigate();
      return <button type="button" onClick={() => navigate('/monthly-reports/r2')}>Open B</button>;
    }
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/monthly-reports/r1']}>
          <GoToB />
          <Routes>
            <Route path="/monthly-reports/:id" element={<MonthlyReportPage autosaveMs={60_000} />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await userEvent.type(await screen.findByLabelText(/^Summary/), '!');
    // Both copies are on version 3: the old page would have kept A's answers on B.
    await userEvent.click(screen.getByRole('button', { name: 'Open B' }));
    expect(await screen.findByDisplayValue('Fabrikam words')).toBeInTheDocument();
    expect(screen.queryByDisplayValue('Northwind handover done!')).toBeNull();
    await waitFor(() => expect(saves()).toHaveLength(1));
    expect(saves()[0]!.url).toMatch(/\/monthly-reports\/r1\/answers$/);
    expect(saves()[0]!.body).toEqual({ answers: { f_summary: 'Northwind handover done!', f_spend: 1200 }, version: 3 });
    expect(calls.some((c) => c.url.includes('/monthly-reports/r2/answers'))).toBe(false);
  });

  it('a save on its way plus an autosave plus Submit: one save per change, no false “newer copy”', async () => {
    server(detail());
    let release: () => void = () => {};
    const held = new Promise<void>((r) => (release = r));
    let serverVersion = 3;
    onSave = (b) => {
      if (b.version !== serverVersion) return problem(409, 'REPORT_VERSION', 'Someone saved a newer copy of this report.', { version: serverVersion });
      serverVersion += 1;
      return json({ data: { version: serverVersion, status: 'DRAFT', savedAt: '2027-03-21T06:42:00.000Z', lock: { until: '2027-03-21T06:47:00.000Z' } } });
    };
    const real = fetch;
    let first = true;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        const u = String(url);
        if (u.endsWith('/submit')) {
          calls.push({ url: u, method: 'POST', body: JSON.parse(String(init?.body ?? '{}')) });
          return json({ data: detail({ status: 'SUBMITTED', version: serverVersion }) });
        }
        if (u.endsWith('/answers') && first) {
          first = false;
          const res = real(url, init);
          await held;
          return res;
        }
        return real(url, init);
      }),
    );
    renderPage(20);
    const box = await screen.findByLabelText(/^Summary/);
    await userEvent.type(box, 'a');
    await waitFor(() => expect(saves()).toHaveLength(1)); // on its way, held
    await userEvent.type(box, 'b');
    await new Promise((r) => setTimeout(r, 60)); // the autosave timer fires and waits
    await userEvent.click(screen.getByRole('button', { name: 'Submit' })); // Submit waits too
    release();
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/submit'))).toBe(true));
    expect(saves()).toHaveLength(2);
    expect(saves().map((s) => (s.body as { version: number }).version)).toEqual([3, 4]);
    expect((saves()[1]!.body as { answers: Record<string, unknown> }).answers.f_summary).toBe('Northwind handover doneab');
    expect(screen.queryByText(/Someone saved a newer copy/)).toBeNull();
    // Submit names the copy the last save made.
    expect(calls.find((c) => c.url.endsWith('/submit'))!.body).toEqual({ version: 5 });
  });

  it('no save goes out while a file is being removed; the next save leaves the file out', async () => {
    const start = detail({ answers: { f_summary: 'Northwind handover done', f_spend: 1200, f_files: ['file1'] } });
    start.structure[0]!.fields.push({ id: 'f_files', type: 'FILE', label: 'Photos', required: false });
    start.files = [{ id: 'file1', fieldId: 'f_files', name: 'site.jpg', mime: 'image/jpeg', size: 10, uploadedBy: 'Acme Writer', createdAt: '2027-03-20T06:00:00.000Z' }];
    server(start);
    let release: () => void = () => {};
    const held = new Promise<void>((r) => (release = r));
    const real = fetch;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        const u = String(url);
        if (u.endsWith('/files/file1') && init?.method === 'DELETE') {
          calls.push({ url: u, method: 'DELETE' });
          await held;
          return new Response(null, { status: 204 });
        }
        return real(url, init);
      }),
    );
    renderPage(300);
    await userEvent.type(await screen.findByLabelText(/^Summary/), '!');
    await userEvent.click(screen.getByRole('button', { name: 'Remove site.jpg' }));
    await new Promise((r) => setTimeout(r, 450)); // past the autosave wait
    expect(saves()).toHaveLength(0);
    release();
    await waitFor(() => expect(saves()).toHaveLength(1));
    expect(saves()[0]!.body).toMatchObject({ answers: { f_summary: 'Northwind handover done!', f_files: [] }, version: 3 });
  });

  it('“Part-month” stays on after the month ends when the report went in before the 1st of the next month', async () => {
    const d = detail({ status: 'APPROVED', can: { edit: false, submit: false } });
    d.figuresNote = { kind: 'final', at: '2027-04-02T00:00:00.000Z' };
    d.report.submittedAt = '2027-03-28T08:00:00.000Z';
    server(d);
    renderPage();
    await screen.findByText('Northwind handover done');
    expect(screen.getByText('Part-month')).toBeInTheDocument();
  });

  it('…and not when it went in on or after the 1st (company time zone)', async () => {
    const d = detail({ status: 'APPROVED', can: { edit: false, submit: false } });
    d.figuresNote = { kind: 'final', at: '2027-04-02T00:00:00.000Z' };
    d.report.submittedAt = '2027-03-31T21:00:00.000Z'; // 01:00 on 1 April in Muscat
    server(d);
    renderPage();
    await screen.findByText('Northwind handover done');
    await waitFor(() => expect(screen.queryByText('Part-month')).toBeNull());
  });
});

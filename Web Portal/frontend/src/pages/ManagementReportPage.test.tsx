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
  recommendations: [],
});

const detail = (over: Partial<ManagementReportDetail> = {}): ManagementReportDetail => ({
  id: 'm1', scopeKey: 'company:co-c', scopeName: 'Contoso', companyId: 'co-c', month: '2027-03', version: 2, builtAt: '2027-04-03T05:00:00.000Z', builtAuto: false, builtById: 'admin1',
  summarySource: 'ai', summaryLang: 'en', aiMarked: true, reports: 3, approved: 2, missing: 1,
  builtBy: 'Acme Admin', newestVersion: 2, content: content(), summary: summary(), sends: [], can: { edit: true, build: true, send: true }, recipientCount: 3,
  ...over,
});
const META_KEYS = ['id', 'scopeKey', 'scopeName', 'companyId', 'month', 'version', 'builtAt', 'builtAuto', 'builtById', 'summarySource', 'summaryLang', 'aiMarked', 'reports', 'approved', 'missing'] as const;
const meta = (d: ManagementReportDetail): ManagementReportMeta => Object.fromEntries(META_KEYS.map((k) => [k, d[k]])) as unknown as ManagementReportMeta;

let calls: Array<{ method: string; url: string; body: unknown }>;
function server(d: ManagementReportDetail, handlers: { send?: () => Response; summary?: (body: unknown) => Response; regenerate?: (body: unknown) => Response; get?: () => ManagementReportDetail } = {}) {
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url);
      const method = (init?.method ?? 'GET').toUpperCase();
      const body = init?.body && typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
      calls.push({ method, url: u, body });
      if (u.endsWith('/management-reports/m1/versions')) return json({ data: [meta(d)] });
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
    const d = detail({ can: { edit: false, build: false, send: false } });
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

  it('Send to management: the confirm says how many people it goes to before anything is sent', async () => {
    server(detail());
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Send to management' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Send to management?' });
    expect(within(dialog).getByText(/Version 2 goes to 3 people on the distribution list/)).toBeInTheDocument();
    expect(calls.some((c) => c.url.endsWith('/send'))).toBe(false);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send' }));
    expect(await screen.findByText('Version 2 was sent to 3 people.')).toBeInTheDocument();
    expect(calls.filter((c) => c.method === 'POST' && c.url.endsWith('/management-reports/m1/send'))).toHaveLength(1);
  });

  it('Send: nobody on the list blocks the confirm; the server’s ALREADY_SENT words are shown', async () => {
    server(detail({ recipientCount: 0 }));
    const view = renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Send to management' }));
    let dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText(/Nobody is on this report’s distribution list yet/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Send' })).toBeDisabled();
    view.unmount();

    server(detail(), { send: () => fail(409, 'ALREADY_SENT', 'This version was sent a moment ago. Wait a minute before sending it again.') });
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Send to management' }));
    dialog = await screen.findByRole('alertdialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send' }));
    expect(await within(dialog).findByText('This version was sent a moment ago. Wait a minute before sending it again.')).toBeInTheDocument();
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
      recommendations: [],
    });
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

  it('the Send confirm reads the report again as it opens and gives the count as it is now', async () => {
    let current = detail({ recipientCount: 3 });
    server(current, { get: () => current });
    renderPage();
    const button = await screen.findByRole('button', { name: 'Send to management' });
    current = detail({ recipientCount: 5 });
    await userEvent.click(button);
    const dialog = await screen.findByRole('alertdialog');
    expect(await within(dialog).findByText(/Version 2 goes to 5 people/)).toBeInTheDocument();
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Send' })).toBeEnabled());
  });
});

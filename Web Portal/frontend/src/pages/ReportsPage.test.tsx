import { describe, it, expect, vi, beforeEach, afterEach, onTestFinished } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { ReportsPage } from './ReportsPage';
import { todayKey } from '../lib/due-date';

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
}

let urls: string[];
beforeEach(() => {
  urls = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const u = String(url);
    urls.push(u);
    if (/\.(csv|xlsx|pdf)(\?|$)/.test(u)) return new Response('bytes', { status: 200 });
    if (u.endsWith('/config')) return json({ data: { timeZone: 'Asia/Muscat', productName: '', companyName: '', serverTime: new Date().toISOString() } });
    // Department Management: no departments yet (the Department filter and report stay hidden).
    if (/\/departments(\?|$)/.test(u)) return json({ data: [] });
    if (u.includes('/reports/status')) return json({ data: { TODO: 4, DONE: 6 } });
    if (u.includes('/reports/workload')) return json({ data: [{ userId: 'u1', username: 'ada', assigned: 5, completed: 3, overdue: 1 }, { userId: 'u2', username: 'omar', name: 'Omar Ahmed', assigned: 2, completed: 2, overdue: 0 }] });
    if (u.includes('/reports/completion')) return json({ data: { total: 10, completed: 6, onTime: 4, late: 2, unclassified: 0, onTimeRate: 67 } });
    if (u.includes('/reports/timeseries')) return json({ data: { from: '', to: '', points: [], velocity: [], velocityPerWeek: 0 } });
    // Speed (Dec 2026): the pickers read the project list and the people directory.
    if (/\/v1\/projects(\?|$)/.test(u)) return json({ data: [{ id: 'p1', name: 'MICO360', code: 'MIC' }, { id: 'p2', name: 'Rig Portal', code: 'RIG' }, { id: 'p3', name: 'Quiet project', code: 'QP' }] });
    if (u.includes('/users/directory')) return json({ data: [{ id: 'u1', username: 'ada', firstName: '', lastName: '', avatarUrl: null, active: true, colleague: true }, { id: 'u2', username: 'omar', firstName: 'Omar', lastName: 'Ahmed', avatarUrl: null, active: true, colleague: true }, { id: 'u3', username: 'lee', firstName: 'Lee', lastName: 'Park', avatarUrl: null, active: true, colleague: true }] });
    return json({ data: [
      { projectId: 'p1', projectName: 'MICO360', total: 5, completed: 2, overdue: 1, completionPct: 40 },
      { projectId: 'p2', projectName: 'Rig Portal', total: 3, completed: 3, overdue: 0, completionPct: 100 },
    ] });
  }));
  // A real URL (the router builds addresses with it) that can also hand out blob links.
  vi.stubGlobal('URL', class extends URL { static createObjectURL = () => 'blob:mock'; static revokeObjectURL = () => {}; });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ReportsPage />
    </QueryClientProvider>,
    { wrapper: MemoryRouter },
  );
}

async function pick(label: RegExp, option: RegExp) {
  await userEvent.click(screen.getByRole('button', { name: label }));
  await userEvent.click(await screen.findByRole('option', { name: option }));
}

describe('ReportsPage: the pickers (speed, Dec 2026; review fix)', () => {
  it('never asks for the unfiltered all-time reports just to fill the pickers; projects come from the project list', async () => {
    renderPage();
    await waitFor(() => expect(urls.some((u) => /\/v1\/projects(\?|$)/.test(u))).toBe(true));
    await waitFor(() => expect(urls.some((u) => u.includes('/reports/workload'))).toBe(true));
    // Every report request carries the period: none is the old all-time read for the pickers.
    expect(urls.filter((u) => /\/reports\/(projects|workload)/.test(u) && !u.includes('from='))).toEqual([]);
    // A project with no work in the period is still offered.
    await userEvent.click(screen.getByRole('button', { name: /filter by project/i }));
    expect(await screen.findByRole('option', { name: /Quiet project/ })).toBeInTheDocument();
  });

  it('the people are the scoped workload’s (whom the reports accept) — never someone only in the chat directory', async () => {
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: /filter by team member/i }));
    expect(await screen.findByRole('option', { name: /Omar Ahmed/ })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /Lee Park/ })).toBeNull();
    await userEvent.click(screen.getByRole('option', { name: /Omar Ahmed/ }));
    await waitFor(() => expect(urls.some((u) => u.includes('/reports/status') && u.includes('userId=u2'))).toBe(true));
    // With a person picked, the list still offers everyone in scope: it is read without the person filter.
    await userEvent.click(screen.getByRole('button', { name: /filter by team member/i }));
    expect(await screen.findByRole('option', { name: /^ada/ })).toBeInTheDocument();
    expect(urls.some((u) => u.includes('/reports/workload') && !u.includes('userId=') && u.includes('from='))).toBe(true);
  });
});

describe('ReportsPage: a person’s performance (12 Dec 2026)', () => {
  it('with a team member chosen, links to their performance', async () => {
    renderPage();
    await waitFor(() => expect(screen.getAllByText('Omar Ahmed').length).toBeGreaterThan(0));
    expect(screen.queryByRole('link', { name: /’s performance/ })).toBeNull();
    await pick(/filter by team member/i, /Omar Ahmed/);
    const link = await screen.findByRole('link', { name: 'View Omar Ahmed’s performance' });
    expect(link).toHaveAttribute('href', '/performance/u2');
    expect(link.className).toContain('touch-wide:!min-h-11');
  });

  it('each Employee workload name opens that person’s performance, as on the Workload page', async () => {
    renderPage();
    await screen.findAllByRole('link', { name: 'ada, open performance' });
    const table = screen.getByRole('region', { name: 'Employee workload' });
    const ada = within(table).getByRole('link', { name: 'ada, open performance' });
    expect(ada).toHaveAttribute('href', '/performance/u1');
    expect(within(table).getByRole('link', { name: 'Omar Ahmed, open performance' })).toHaveAttribute('href', '/performance/u2');
  });
});

describe('ReportsPage filters (RPT-01)', () => {
  it('passes the project and team filters to every chart, tile and export', async () => {
    renderPage();
    await waitFor(() => expect(screen.getAllByText('MICO360').length).toBeGreaterThan(0));
    await pick(/filter by project/i, /MICO360/);
    await pick(/filter by team member/i, /Omar Ahmed/);

    for (const path of ['/reports/status', '/reports/completion', '/reports/projects', '/reports/workload', '/reports/timeseries']) {
      await waitFor(() => expect(urls.some((u) => u.includes(path) && u.includes('projectId=p1') && u.includes('userId=u2'))).toBe(true));
    }

    await pick(/report to export/i, /project performance/i);
    await userEvent.click(screen.getByRole('button', { name: /^CSV$/ }));
    await waitFor(() => expect(urls.some((u) => u.includes('/reports/projects.csv') && u.includes('projectId=p1') && u.includes('userId=u2'))).toBe(true));
  });

  it('names team members by their full name, else their username (as in the exports)', async () => {
    renderPage();
    await waitFor(() => expect(screen.getAllByText('Omar Ahmed').length).toBeGreaterThan(0));
    expect(screen.getAllByText('ada').length).toBeGreaterThan(0);
    await pick(/filter by team member/i, /Omar Ahmed/);
    await waitFor(() => expect(urls.some((u) => u.includes('/reports/status') && u.includes('userId=u2'))).toBe(true));
  });

  it('sends no filter params when nothing is filtered', async () => {
    renderPage();
    await waitFor(() => expect(screen.getAllByText('MICO360').length).toBeGreaterThan(0));
    expect(urls.some((u) => /\/reports\/status\?from=\d{4}-\d{2}-01&to=\d{4}-\d{2}-\d{2}$/.test(u))).toBe(true);
    expect(urls.some((u) => u.includes('/reports/') && (u.includes('projectId=') || u.includes('userId=')))).toBe(false);
  });
});

describe('ReportsPage period (owner, 16 Dec 2026): one date range drives the whole page', () => {
  // "Today" is 21 Oct 2026 (Muscat): This month is 1–21 Oct.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-21T08:00:00Z'));
    onTestFinished(() => { vi.useRealTimers(); });
  });
  const PATHS = ['/reports/status', '/reports/completion', '/reports/projects', '/reports/workload', '/reports/timeseries'];
  const everyReportAsked = (from: string, to: string) =>
    waitFor(() => {
      for (const path of PATHS) expect(urls.some((u) => u.includes(`${path}?`) && u.includes(`from=${from}`) && u.includes(`to=${to}`)), path).toBe(true);
    });

  it('opens on This month in the company’s time zone, for every tile, table and chart, and says so in words', async () => {
    renderPage();
    await waitFor(() => expect(screen.getAllByText('MICO360').length).toBeGreaterThan(0));
    expect(screen.getByRole('radio', { name: 'This month' })).toBeChecked();
    await everyReportAsked('2026-10-01', '2026-10-21');
    expect(screen.getAllByText('1 Oct – 21 Oct 2026').length).toBeGreaterThan(0);
    // No date boxes until Custom is chosen.
    expect(screen.queryByLabelText('From date')).toBeNull();
    expect(todayKey('Asia/Muscat')).toBe('2026-10-21');
  });

  it('each quick choice changes every section', async () => {
    renderPage();
    await waitFor(() => expect(screen.getAllByText('MICO360').length).toBeGreaterThan(0));
    const cases: [string, string, string, string][] = [
      ['Last month', '2026-09-01', '2026-09-30', '1 Sep – 30 Sep 2026'],
      ['This quarter', '2026-10-01', '2026-10-21', '1 Oct – 21 Oct 2026'],
      ['This year', '2026-01-01', '2026-10-21', '1 Jan – 21 Oct 2026'],
      ['Last 30 days', '2026-09-22', '2026-10-21', '22 Sep – 21 Oct 2026'],
    ];
    for (const [name, from, to, words] of cases) {
      await userEvent.click(screen.getByRole('radio', { name }));
      expect(screen.getByRole('radio', { name })).toBeChecked();
      await everyReportAsked(from, to);
      expect(screen.getAllByText(words).length).toBeGreaterThan(0);
    }
  });

  it('the exports carry the period too — the full report and each single one', async () => {
    renderPage();
    await waitFor(() => expect(screen.getAllByText('MICO360').length).toBeGreaterThan(0));
    await userEvent.click(screen.getByRole('radio', { name: 'Last month' }));
    await userEvent.click(screen.getByRole('button', { name: /^PDF$/ }));
    await waitFor(() => expect(urls.some((u) => u.includes('/reports/export.pdf') && u.includes('from=2026-09-01') && u.includes('to=2026-09-30'))).toBe(true));
    await pick(/report to export/i, /employee workload/i);
    await userEvent.click(screen.getByRole('button', { name: /^CSV$/ }));
    await waitFor(() => expect(urls.some((u) => u.includes('/reports/workload.csv') && u.includes('from=2026-09-01') && u.includes('to=2026-09-30'))).toBe(true));
  });

  it('keeps the period in the address: a quick choice by name, a custom range by its days', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/reports?range=lastMonth']}>
          <ReportsPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getAllByText('MICO360').length).toBeGreaterThan(0));
    expect(screen.getByRole('radio', { name: 'Last month' })).toBeChecked();
    await everyReportAsked('2026-09-01', '2026-09-30');
  });

  it('opens a custom range from the address', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/reports?from=2026-08-03&to=2026-08-20']}>
          <ReportsPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getAllByText('MICO360').length).toBeGreaterThan(0));
    expect(screen.getByRole('radio', { name: 'Custom' })).toBeChecked();
    expect(screen.getByLabelText('From date')).toHaveValue('2026-08-03');
    await everyReportAsked('2026-08-03', '2026-08-20');
  });

  it('a past period: the overdue figure is “Overdue on” its last day, not “now”', async () => {
    renderPage();
    await waitFor(() => expect(screen.getAllByText('MICO360').length).toBeGreaterThan(0));
    expect(await screen.findByText('Overdue now')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('radio', { name: 'Last month' }));
    expect(await screen.findByText('Overdue on 30 Sep')).toBeInTheDocument();
  });

  it('a custom range longer than a year is refused, and says so', async () => {
    renderPage();
    await waitFor(() => expect(screen.getAllByText('MICO360').length).toBeGreaterThan(0));
    await userEvent.click(screen.getByRole('radio', { name: 'Custom' }));
    fireEvent.change(screen.getByLabelText('From date'), { target: { value: '2025-01-01' } });
    expect(await screen.findByRole('alert')).toHaveTextContent('Choose a period of a year or less. Still showing 1 Oct – 21 Oct.');
    expect(urls.some((u) => u.includes('from=2025-01-01'))).toBe(false);
  });
});

describe('ReportsPage date range typed by hand (Custom)', () => {
  const trendCalls = () => urls.filter((u) => u.includes('/reports/timeseries'));
  /** Choose Custom: the two date boxes open with the period shown. */
  const openCustom = async () => {
    await userEvent.click(await screen.findByRole('radio', { name: 'Custom' }));
    return screen.getByLabelText('From date');
  };

  it('keeps a half-typed date in the field and waits for a whole one before reloading', async () => {
    renderPage();
    const from = await openCustom();
    await waitFor(() => expect(trendCalls().length).toBeGreaterThan(0));
    const before = trendCalls().length;

    // While a part of the date is being typed the browser reports an empty value: it must stay
    // empty (putting the old date back scrambles the digits typed next) and nothing reloads.
    fireEvent.change(from, { target: { value: '' } });
    expect(from).toHaveValue('');
    // A year still being typed ("0002") is a real date to the browser, not a period to report on.
    fireEvent.change(from, { target: { value: '0002-09-01' } });
    await new Promise((r) => setTimeout(r, 30));
    expect(trendCalls().length).toBe(before);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    const today = todayKey('Asia/Muscat');
    fireEvent.change(from, { target: { value: today } });
    await waitFor(() => expect(trendCalls().some((u) => u.includes(`from=${today}`))).toBe(true));
    expect(from).toHaveValue(today);
  });

  it('says so when the start is after the end, and keeps showing the last good period', async () => {
    // "Today" is 21 Oct 2026: the page opens on 1–21 Oct.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-21T08:00:00Z'));
    onTestFinished(() => { vi.useRealTimers(); });
    renderPage();
    const from = await openCustom();
    await waitFor(() => expect(trendCalls().length).toBeGreaterThan(0));
    fireEvent.change(from, { target: { value: '2026-09-01' } });
    fireEvent.change(screen.getByLabelText('To date'), { target: { value: '2026-09-23' } });
    await waitFor(() => expect(trendCalls().some((u) => u.includes('from=2026-09-01') && u.includes('to=2026-09-23'))).toBe(true));

    fireEvent.change(from, { target: { value: '2026-09-28' } });
    expect(await screen.findByRole('alert')).toHaveTextContent(/start date.*on or before the end date/i);
    await new Promise((r) => setTimeout(r, 30));
    expect(trendCalls().some((u) => u.includes('from=2026-09-28'))).toBe(false);

    // Putting it right clears the message and loads the new period.
    fireEvent.change(from, { target: { value: '2026-09-20' } });
    await waitFor(() => expect(trendCalls().some((u) => u.includes('from=2026-09-20') && u.includes('to=2026-09-23'))).toBe(true));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  describe('with the keyboard', () => {
    // "Today" is 21 Oct 2026: the page opens on 1–21 Oct (This month).
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-10-21T08:00:00Z'));
      onTestFinished(() => { vi.useRealTimers(); });
    });
    const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
    /** One keystroke in a date box: the key, then the value the browser reports for it. */
    const key = (box: HTMLElement, value: string, k = '1') => {
      fireEvent.keyDown(box, { key: k });
      fireEvent.change(box, { target: { value } });
    };
    const asked = (part: string) => trendCalls().some((u) => u.includes(part));

    it('applies a typed date only once it is finished (a short pause), never the dates it passes through', async () => {
      renderPage();
      const from = await openCustom();
      const to = screen.getByLabelText('To date');
      await waitFor(() => expect(trendCalls().length).toBeGreaterThan(0));
      // To picked from the calendar: applied at once.
      fireEvent.change(to, { target: { value: '2026-10-11' } });
      await waitFor(() => expect(asked('to=2026-10-11')).toBe(true));

      // From typed as 21/10/2026: the box reports 2 Oct, 21 Oct, 21 Jan, then 21 Oct.
      for (const v of ['2026-10-02', '2026-10-21', '2026-01-21', '2026-10-21']) key(from, v);
      expect(from).toHaveValue('2026-10-21');
      // Nothing yet while typing: no request, and no message flashing up mid-date.
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      await pause(800);
      expect(asked('from=2026-10-02')).toBe(false);
      expect(asked('from=2026-01-21')).toBe(false);
      expect(asked('from=2026-10-21')).toBe(false);
      // Finished, and after the end: still the last range the person actually chose.
      expect(screen.getByRole('alert')).toHaveTextContent('The start date must be on or before the end date. Still showing 1 Oct – 11 Oct.');
      expect(from).toHaveAttribute('aria-invalid', 'true');
    });

    it('a typed date applies at once on Enter, and on leaving the box', async () => {
      renderPage();
      const from = await openCustom();
      await waitFor(() => expect(trendCalls().length).toBeGreaterThan(0));
      key(from, '2026-10-05');
      fireEvent.keyDown(from, { key: 'Enter' });
      await waitFor(() => expect(asked('from=2026-10-05')).toBe(true), { timeout: 300 });

      key(from, '2026-10-07');
      fireEvent.blur(from);
      await waitFor(() => expect(asked('from=2026-10-07')).toBe(true), { timeout: 300 });
    });

    it('refuses a typed end date after today, says so, and keeps showing the last range', async () => {
      renderPage();
      await openCustom();
      const to = screen.getByLabelText('To date');
      await waitFor(() => expect(trendCalls().length).toBeGreaterThan(0));
      key(to, '2026-12-29');
      fireEvent.blur(to);
      expect(await screen.findByRole('alert')).toHaveTextContent('The end date can’t be after today. Still showing 1 Oct – 21 Oct.');
      expect(to).toHaveAttribute('aria-invalid', 'true');
      await pause(30);
      expect(asked('to=2026-12-29')).toBe(false);
      // Putting it right clears the message.
      key(to, '2026-10-20');
      fireEvent.blur(to);
      await waitFor(() => expect(asked('to=2026-10-20')).toBe(true));
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('a whole past month is fine: its end may be before today', async () => {
      renderPage();
      const from = await openCustom();
      key(from, '2026-08-01');
      fireEvent.blur(from);
      const to = screen.getByLabelText('To date');
      key(to, '2026-08-31');
      fireEvent.blur(to);
      await waitFor(() => expect(asked('from=2026-08-01') && asked('to=2026-08-31')).toBe(true));
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('an export while a date is half-typed uses the last range applied', async () => {
      renderPage();
      const from = await openCustom();
      await waitFor(() => expect(trendCalls().length).toBeGreaterThan(0));
      key(from, '2026-01-21');
      await userEvent.click(screen.getByRole('button', { name: /^Excel$/ }));
      await waitFor(() => expect(urls.some((u) => /\/reports\/export\.xlsx/.test(u))).toBe(true));
      const exported = urls.find((u) => /\/reports\/export\.xlsx/.test(u))!;
      expect(exported).toContain('from=2026-10-01');
      expect(exported).not.toContain('from=2026-01-21');
    });
  });

  it('marks the chosen period for assistive tech, not by colour alone', async () => {
    renderPage();
    const month = await screen.findByRole('radio', { name: 'This month' });
    expect(month).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Last 30 days' })).not.toBeChecked();
    await userEvent.click(screen.getByRole('radio', { name: 'Last 30 days' }));
    expect(screen.getByRole('radio', { name: 'Last 30 days' })).toBeChecked();
    expect(month).not.toBeChecked();
  });

  it('a quick choice puts the dates back in both fields', async () => {
    renderPage();
    const from = await openCustom();
    await waitFor(() => expect(trendCalls().length).toBeGreaterThan(0));
    fireEvent.change(from, { target: { value: '' } });
    await userEvent.click(screen.getByRole('radio', { name: 'Last 30 days' }));
    await openCustom();
    expect(screen.getByLabelText('To date')).toHaveValue(todayKey('Asia/Muscat'));
    expect(screen.getByLabelText('From date')).not.toHaveValue('');
  });
});

describe('ReportsPage exports', () => {
  let downloads: string[];
  beforeEach(() => {
    downloads = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      downloads.push(this.download);
    });
  });

  it('exports the full report by default — Excel and PDF — with the filters and the trend period', async () => {
    renderPage();
    await waitFor(() => expect(screen.getAllByText('MICO360').length).toBeGreaterThan(0));
    await pick(/filter by project/i, /MICO360/);
    const today = todayKey('Asia/Muscat');
    await userEvent.click(screen.getByRole('button', { name: /^Excel$/ }));
    await waitFor(() => expect(urls.some((u) => u.includes('/reports/export.xlsx') && u.includes('projectId=p1') && u.includes(`to=${today}`) && u.includes('from='))).toBe(true));
    await waitFor(() => expect(downloads).toContain(`tasks-report-${today}.xlsx`));
    await userEvent.click(screen.getByRole('button', { name: /^PDF$/ }));
    await waitFor(() => expect(downloads).toContain(`tasks-report-${today}.pdf`));
  });

  it('saves the file under the name the server gives it (report + filters + day)', async () => {
    const base = fetch;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).includes('/reports/export.pdf')) {
        return new Response('%PDF', { status: 200, headers: { 'content-disposition': 'attachment; filename="tasks-report-mico360-2026-10-01.pdf"' } });
      }
      return base(url, init);
    }));
    renderPage();
    await waitFor(() => expect(screen.getAllByText('MICO360').length).toBeGreaterThan(0));
    await userEvent.click(screen.getByRole('button', { name: /^PDF$/ }));
    await waitFor(() => expect(downloads).toContain('tasks-report-mico360-2026-10-01.pdf'));
  });

  it('offers CSV only for a single report', async () => {
    renderPage();
    await waitFor(() => expect(screen.getAllByText('MICO360').length).toBeGreaterThan(0));
    expect(screen.getByRole('button', { name: /^CSV$/ })).toBeDisabled();
    await pick(/report to export/i, /employee workload/i);
    expect(screen.getByRole('button', { name: /^CSV$/ })).toBeEnabled();
    await userEvent.click(screen.getByRole('button', { name: /^Excel$/ }));
    await waitFor(() => expect(urls.some((u) => u.includes('/reports/workload.xlsx'))).toBe(true));
  });
});

describe('ReportsPage layout', () => {
  it('sets the five summary tiles two to a row on a phone (five on a wide screen), the last one filling its row', async () => {
    renderPage();
    const tile = await screen.findByText('Total tasks');
    const grid = tile.closest('.grid')!;
    expect(grid).toHaveTextContent('On-time rate');
    expect(grid.className).toMatch(/(^|\s)grid-cols-2(\s|$)/);
    expect(grid.className).toMatch(/lg:grid-cols-5/);
  });

  it('shows the activity count: a tile, and a column for each project and each person', async () => {
    const real = globalThis.fetch;
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const u = String(input);
      const json = (data: unknown) => new Response(JSON.stringify({ data }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      if (u.includes('/reports/activity')) return json({ total: 342 });
      if (u.includes('/reports/projects')) return json([{ projectId: 'p1', projectName: 'Contoso', total: 4, completed: 1, overdue: 0, completionPct: 25, activity: 57 }]);
      if (u.includes('/reports/workload')) return json([{ userId: 'u1', username: 'amal', assigned: 2, completed: 1, overdue: 0, activity: 23 }]);
      return real(input, init);
    }));
    renderPage();
    const tile = (await screen.findByText('Changes recorded in this period')).parentElement!.parentElement!;
    await waitFor(() => expect(tile).toHaveTextContent('342'));
    for (const [table, count] of [['Project progress', '57'], ['Employee workload', '23']] as const) {
      const region = screen.getByLabelText(table);
      expect(within(region).getByRole('columnheader', { name: 'Activity' })).toBeInTheDocument();
      expect(within(region).getByRole('cell', { name: count })).toBeInTheDocument();
    }
  });

  it('on a phone sets the two filters side by side under their label instead of a ragged wrap', async () => {
    renderPage();
    const bar = (await screen.findByRole('button', { name: /filter by project/i })).closest('.card')!;
    expect(bar).toContainElement(screen.getByRole('button', { name: /filter by team member/i }));
    expect(bar.className).toMatch(/(^|\s)grid-cols-2(\s|$)/);
    expect(bar.className).toMatch(/sm:flex/);
  });
});

describe('ReportsPage with little or no data', () => {
  const quiet = (completion: Record<string, number>, points: unknown[]) =>
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const u = String(url);
      if (u.endsWith('/config')) return json({ data: { timeZone: 'Asia/Muscat', productName: '', companyName: '', serverTime: new Date().toISOString() } });
      // Department Management: no departments yet (the Department filter and report stay hidden).
      if (/\/departments(\?|$)/.test(u)) return json({ data: [] });
      if (u.includes('/reports/status')) return json({ data: {} });
      if (u.includes('/reports/workload')) return json({ data: [] });
      if (u.includes('/reports/completion')) return json({ data: completion });
      if (u.includes('/reports/timeseries')) return json({ data: { from: '', to: '', points, velocity: [], velocityPerWeek: 0 } });
      return json({ data: [] });
    }));
  const day = (date: string, over: Record<string, number> = {}) => ({ date, created: 0, completed: 0, overdue: 0, remaining: 0, ideal: 0, ...over });

  it('reads "—" for the on-time rate until a task with a due date is done, instead of a discouraging 0%', async () => {
    quiet({ total: 0, completed: 0, onTime: 0, late: 0, unclassified: 0, onTimeRate: 0 }, []);
    renderPage();
    expect(await screen.findByText('No completed tasks with a due date yet.')).toBeInTheDocument();
    expect(screen.queryByText(/of completed tasks with a due date were delivered on time/)).not.toBeInTheDocument();
    const tile = screen.getByText('On-time rate').closest('.card')!;
    expect(tile).toHaveTextContent('—');
    expect(tile).not.toHaveTextContent('0%');
  });

  it('says what an empty period means instead of drawing a flat chart with a made-up scale', async () => {
    quiet({ total: 0, completed: 0, onTime: 0, late: 0, unclassified: 0, onTimeRate: 0 }, [day('2026-10-01'), day('2026-10-02')]);
    renderPage();
    expect(await screen.findByText('Nothing was created or completed in these days.')).toBeInTheDocument();
    expect(screen.getByText('No task was overdue in these days.')).toBeInTheDocument();
    expect(screen.getByText('No open work in these days.')).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: 'Completion over time' })).not.toBeInTheDocument();
    expect(screen.queryByRole('img', { name: 'Burndown' })).not.toBeInTheDocument();
  });

  it('still draws a chart when anything happened', async () => {
    quiet({ total: 2, completed: 1, onTime: 1, late: 0, unclassified: 0, onTimeRate: 100 }, [day('2026-10-01', { created: 2, remaining: 2, ideal: 2 }), day('2026-10-02', { completed: 1, remaining: 1 })]);
    renderPage();
    expect(await screen.findByRole('img', { name: 'Completion over time' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Burndown' })).toBeInTheDocument();
    // Nothing overdue on any day: that chart says so.
    expect(screen.getByText('No task was overdue in these days.')).toBeInTheDocument();
  });
});

describe('ReportsPage: Include archived (task archive)', () => {
  it('is off by default: no request asks for archived tasks', async () => {
    renderPage();
    await waitFor(() => expect(screen.getAllByText('MICO360').length).toBeGreaterThan(0));
    const box = screen.getByRole('checkbox', { name: /include archived/i });
    expect(box).not.toBeChecked();
    expect(urls.some((u) => u.includes('includeArchived'))).toBe(false);
  });

  it('ticked, every chart, tile and export asks for them too', async () => {
    renderPage();
    await waitFor(() => expect(screen.getAllByText('MICO360').length).toBeGreaterThan(0));
    await userEvent.click(screen.getByRole('checkbox', { name: /include archived/i }));
    for (const path of ['/reports/status', '/reports/completion', '/reports/projects', '/reports/workload', '/reports/timeseries']) {
      await waitFor(() => expect(urls.some((u) => u.includes(path) && u.includes('includeArchived=true'))).toBe(true));
    }
    await pick(/report to export/i, /project performance/i);
    await userEvent.click(screen.getByRole('button', { name: /^CSV$/ }));
    await waitFor(() => expect(urls.some((u) => u.includes('/reports/projects.csv') && u.includes('includeArchived=true'))).toBe(true));
  });
});

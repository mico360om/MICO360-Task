import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { SystemSettingsPage, displayableSettings } from './SystemSettingsPage';

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
}
let calls: { url: string; method: string }[];
beforeEach(() => {
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), method: init?.method ?? 'GET' });
      if (String(url).endsWith('/tasks/carry-forward')) return json({ data: { carried: 3 } });
      if (String(url).includes('/training/goal/settings')) return json({ data: { on: true, goalMinutes: 10, frequency: 'SMART', remindAt: '10:00' } });
      if (String(url).includes('/training/settings')) return json({ data: { tourOff: [], companies: [{ id: 'co-a', name: 'Alpha Co' }] } });
      return json({ data: [{ key: 'companyName', value: 'Contoso Engineering' }] });
    }),
  );
});
afterEach(() => vi.restoreAllMocks());

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <SystemSettingsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('SystemSettingsPage — Learning Hub', () => {
  // 12 Nov (design §6, R8): the first-time tour switch moved here from the Learning Hub's own Settings tab.
  it('has a small Learning Hub card with the first-time tour switch per company', async () => {
    renderPage();
    expect(await screen.findByRole('heading', { name: 'Learning Hub' })).toBeInTheDocument();
    expect(await screen.findByRole('switch', { name: 'First-time tour: Alpha Co' })).toHaveAttribute('aria-checked', 'true');
    expect(calls.some((c) => c.url.includes('/training/settings'))).toBe(true);
  });
});

// Data policy (owner, 12 Dec 2026): how long the logs and notifications are kept, read-only.
describe('SystemSettingsPage — data keeping', () => {
  it('shows the retention periods, with nothing to change', async () => {
    renderPage();
    const card = (await screen.findByRole('heading', { name: 'Data keeping' })).closest('section')!;
    expect(card).toHaveTextContent('Audit log: 1 year · Email log: 90 days · Notifications: 90 days after read');
    expect(card.querySelectorAll('input, button, select')).toHaveLength(0);
  });
});

// Failed emails tried again (owner, 12 Dec 2026): the Email log is linked like the SMS log.
describe('SystemSettingsPage — email log', () => {
  it('links to the Email log page', async () => {
    renderPage();
    expect(await screen.findByRole('heading', { name: 'Email log' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open Email log' })).toHaveAttribute('href', '/admin/settings/email-log');
  });
});

describe('SystemSettingsPage — backups', () => {
  it('has the Backups section', async () => {
    renderPage();
    expect(await screen.findByRole('heading', { name: 'Backups' })).toBeInTheDocument();
  });
});

describe('SystemSettingsPage — meeting reminders', () => {
  // Notification & Scheduling centre: the card keeps its heading and links to the panel's Channels tab
  // (where the reminder times and their switch are now).
  it('has the meeting reminders card, which links to Notification & Scheduling → Channels', async () => {
    renderPage();
    expect(await screen.findByRole('heading', { name: 'Meeting reminders' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Now in Notification & Scheduling → Channels' })).toHaveAttribute('href', '/admin/settings/notifications?tab=channels');
  });

  it('lists the reminder times among the current settings, in words (a broken value is not shown)', () => {
    const value = { enabled: true, times: [{ minutes: 1440, email: true }, { minutes: 15, email: false }] };
    expect(displayableSettings([{ key: 'meetings.reminders', value }]).rows).toEqual([
      { key: 'meetings.reminders', label: 'Meeting reminders', value: 'On: 24 hours (also by email) and 15 minutes before' },
    ]);
    expect(displayableSettings([{ key: 'meetings.reminders', value: { enabled: 'x' } }])).toEqual({ rows: [], hidden: 1 });
  });
});

describe('SystemSettingsPage — meeting hours', () => {
  it('has the meeting hours card, which links to Notification & Scheduling → Working time', async () => {
    renderPage();
    expect(await screen.findByRole('heading', { name: 'Meeting hours' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Now in Notification & Scheduling → Working time' })).toHaveAttribute('href', '/admin/settings/notifications?tab=working-time');
  });

  it('opens Notification & Scheduling from the top of the page', async () => {
    renderPage();
    expect(await screen.findByRole('link', { name: 'Open Notification & Scheduling' })).toHaveAttribute('href', '/admin/settings/notifications');
  });

  it('lists the meeting hours among the current settings, in words', () => {
    expect(displayableSettings([{ key: 'meetings.workingHours', value: { days: [0, 1, 2, 3, 4], start: '08:00', end: '17:00' } }]).rows).toEqual([
      { key: 'meetings.workingHours', label: 'Meeting hours', value: 'Sun–Thu, 08:00–17:00' },
    ]);
  });
});

describe('SystemSettingsPage — daily task emails', () => {
  it('has the daily task email log', async () => {
    renderPage();
    expect(await screen.findByRole('heading', { name: 'Daily email' })).toBeInTheDocument();
  });
});

describe('SystemSettingsPage', () => {
  it('renders system settings from the API', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByText('companyName')).toBeInTheDocument());
    expect(screen.getByText('Contoso Engineering')).toBeInTheDocument();
  });

  it('never prints raw setting JSON such as AI provider keys (SEC-05)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ data: [
      { key: 'companyName', value: 'Contoso Engineering' },
      { key: 'carryForward.enabled', value: false },
      { key: 'carryForward.statuses', value: ['TODO', 'BLOCKED'] },
      { key: 'ai.config', value: { providers: [{ name: 'OpenAI', apiKey: 'sk-live-SECRET123' }] } },
      { key: 'integrations.webhook', value: { url: 'https://x', token: 'tok-SECRET' } },
    ] })));
    renderPage();
    await waitFor(() => expect(screen.getByText('Contoso Engineering')).toBeInTheDocument());
    expect(screen.getByText('Off')).toBeInTheDocument();
    expect(screen.getByText('To do, Blocked')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/SECRET/);
    expect(screen.queryByText('ai.config')).not.toBeInTheDocument();
    expect(screen.getByText(/2 other settings are managed on their own page/i)).toBeInTheDocument();
  });

  it('shows the carry-forward controls and runs the sweep on demand', async () => {
    renderPage();
    expect(screen.getByRole('switch', { name: /automatic carry-forward/i })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /run carry-forward now/i }));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/tasks/carry-forward') && c.method === 'POST')).toBe(true));
    await waitFor(() => expect(screen.getByText(/carried 3 tasks forward/i)).toBeInTheDocument());
  });

  it('does not offer a run that would do nothing: with carry-forward switched off the button says why', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), method: init?.method ?? 'GET' });
      return json({ data: [{ key: 'carryForward.enabled', value: false }] });
    }));
    renderPage();
    await waitFor(() => expect(screen.getByRole('switch', { name: /automatic carry-forward/i })).toHaveAttribute('aria-checked', 'false'));
    const run = screen.getByRole('button', { name: /run carry-forward now/i });
    expect(run).toBeDisabled();
    expect(screen.getByText(/switch carry-forward on to run it/i)).toBeInTheDocument();
    expect(calls.some((c) => c.url.endsWith('/tasks/carry-forward'))).toBe(false);
  });

  it('announces the result of a run', async () => {
    renderPage();
    await userEvent.click(screen.getByRole('button', { name: /run carry-forward now/i }));
    expect(await screen.findByText(/carried 3 tasks forward/i)).toHaveAttribute('role', 'status');
  });

  it('lists the statuses in full and in the order of the chips, whatever order they were ticked in', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ data: [{ key: 'carryForward.statuses', value: ['REVIEW', 'TODO', 'BACKLOG', 'IN_PROGRESS', 'BLOCKED'] }] })));
    renderPage();
    const value = await screen.findByText('Backlog, To do, In progress, Blocked, Review');
    expect(value).not.toHaveClass('truncate');
  });

  // 1.34.1 (review 7 Dec 2026, row 27).
  it('1.34.1: while a chip’s change is saving, the chips wait — a second quick click can’t undo the first', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    let stored = ['TODO', 'IN_PROGRESS'];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      calls.push({ url: String(url), method });
      if (method === 'PUT') {
        await gate;
        stored = (JSON.parse(String(init!.body)) as { value: string[] }).value;
        return json({ data: { key: 'carryForward.statuses', value: stored } });
      }
      return json({ data: [{ key: 'carryForward.statuses', value: stored }] });
    }));
    renderPage();
    const backlog = await screen.findByRole('checkbox', { name: 'Backlog' });
    await waitFor(() => expect(backlog).toBeEnabled());
    await userEvent.click(backlog);
    expect(screen.getByRole('checkbox', { name: 'Blocked' })).toBeDisabled();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Blocked' }));
    release();
    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Blocked' })).toBeEnabled());
    expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(1);
    expect(stored).toEqual(['TODO', 'IN_PROGRESS', 'BACKLOG']);
  });

  it('1.34.1: settings that failed to load can’t be saved over with the defaults (chips and switch wait)', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), method: init?.method ?? 'GET' });
      if (String(url).endsWith('/system-settings')) return new Response(JSON.stringify({ error: { code: 'X', message: 'down' } }), { status: 500, headers: { 'content-type': 'application/json' } });
      return json({ data: [] });
    }));
    renderPage();
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/system-settings'))).toBe(true));
    const backlog = await screen.findByRole('checkbox', { name: 'Backlog' });
    await new Promise((r) => setTimeout(r, 50));
    await userEvent.click(backlog);
    await userEvent.click(screen.getByRole('switch', { name: /automatic carry-forward/i }));
    expect(backlog).toBeDisabled();
    expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(0);
  });

  it('shows keyboard focus on a status chip (the real checkbox is visually hidden)', async () => {
    renderPage();
    const chip = (await screen.findByRole('checkbox', { name: 'Backlog' })).closest('label')!;
    expect(chip.className).toMatch(/has-\[:focus-visible\]:outline/);
  });
});

describe('SystemSettingsPage — weekly management summary', () => {
  it('turns the weekly summary off for everyone and sets the company week start', async () => {
    renderPage();
    const toggle = await screen.findByRole('switch', { name: 'Weekly management summary' });
    expect(screen.getByRole('heading', { name: 'Weekly management summary' })).toBeInTheDocument();
    expect(toggle).toHaveAttribute('aria-checked', 'true'); // on until an administrator turns it off
    await userEvent.click(toggle);
    await waitFor(() => expect(calls).toContainEqual({ url: expect.stringContaining('/system-settings/weeklySummary.enabled'), method: 'PUT' }));
    expect(screen.getByRole('radio', { name: 'Sunday' })).toBeChecked();
    await userEvent.click(screen.getByRole('radio', { name: 'Monday' }));
    await waitFor(() => expect(calls).toContainEqual({ url: expect.stringContaining('/system-settings/company.weekStart'), method: 'PUT' }));
  });

  it('lists them among the current settings, in words', () => {
    expect(displayableSettings([{ key: 'weeklySummary.enabled', value: false }, { key: 'company.weekStart', value: 1 }]).rows).toEqual([
      { key: 'weeklySummary.enabled', label: 'Weekly management summary', value: 'Off' },
      { key: 'company.weekStart', label: 'Company week starts on', value: 'Monday' },
    ]);
  });
});

describe('SystemSettingsPage — error log (1.22.4)', () => {
  it('links to the Error log and switches “Collect browser errors” off for everyone', async () => {
    const user = userEvent.setup();
    renderPage();
    expect(await screen.findByRole('heading', { name: 'Error log' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open the error log' })).toHaveAttribute('href', '/admin/error-log');
    const toggle = screen.getByRole('switch', { name: 'Collect browser errors' });
    await waitFor(() => expect(toggle).not.toBeDisabled());
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    await user.click(toggle);
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT' && c.url.endsWith('/system-settings/errorLog.collectBrowserErrors'))).toBe(true));
  });

  it('shows the switch in Current settings once changed', () => {
    expect(displayableSettings([{ key: 'errorLog.collectBrowserErrors', value: false }]).rows).toEqual([{ key: 'errorLog.collectBrowserErrors', label: 'Collect browser errors', value: 'Off' }]);
  });
});

describe('SystemSettingsPage — Companies (owner, 13 Nov: moved here from the left menu)', () => {
  it('has a Companies card, beside the other settings pages, opening the Companies page', async () => {
    renderPage();
    expect(await screen.findByRole('heading', { name: 'Companies' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open Companies' })).toHaveAttribute('href', '/admin/companies');
  });
});

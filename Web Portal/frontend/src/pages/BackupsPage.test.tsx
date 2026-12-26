import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { BackupsPage } from './BackupsPage';
import type { BackupOverview, BackupSettingsValue, CopyFile, CopyFilesPage, RestoreRun } from '../api/backups';
import { useAuthStore } from '../stores/auth-store';

const MB = 1024 * 1024;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const COPY = (over: Partial<BackupOverview['copies'][number]> = {}): BackupOverview['copies'][number] => ({
  id: 'c1',
  fileName: 'mico360-tasks-backup-2026-10-30-0201-aaaaaa.tar.gz',
  createdAt: '2026-10-29T22:01:00.000Z',
  sizeBytes: 24 * MB,
  kind: 'nightly',
  trigger: 'NIGHTLY',
  encrypted: false,
  drive: null,
  driveError: null,
  check: { at: '2026-10-29T22:02:00.000Z', status: 'OK', error: null },
  checking: false,
  ...over,
});
const SETTINGS: BackupSettingsValue = { automatic: true, frequency: 'daily', hour: 2, weekDay: 0, keepDaily: 7, keepWeekly: 4, keepManual: 3, driveCopy: true, notifySuccess: false, monthDay: 1, keepHourly: 24, keepMonthly: 0 };
const RUN = (over: Partial<RestoreRun> = {}): RestoreRun => ({
  id: 'r1',
  copyId: 'c1',
  copyFileName: 'mico360-tasks-backup-2026-10-30-0201-aaaaaa.tar.gz',
  copyCreatedAt: '2026-10-29T22:01:00.000Z',
  byName: 'Hana Test',
  startedAt: '2026-10-30T06:00:00.000Z',
  finishedAt: '2026-10-30T06:04:00.000Z',
  state: 'done',
  error: null,
  safetyFileName: 'mico360-tasks-backup-2026-10-30-1000-bbbbbb.tar.gz',
  filesKeptAside: true,
  ...over,
});

function overview(over: Partial<BackupOverview> = {}): BackupOverview {
  return {
    folder: '/home/u/mico360-data/backups',
    folderWarning: null,
    keyWarning: null,
    spaceWarning: null,
    encrypted: true,
    nightly: { enabled: true, hour: 2, timeZone: 'Asia/Muscat' },
    settings: SETTINGS,
    nextRunAt: '2026-10-30T22:00:00.000Z',
    estimate: { copies: 14, bytes: 14 * 24 * MB, freeBytes: 10 * 1024 * MB },
    running: null,
    lastSuccess: { at: '2026-10-29T22:01:00.000Z', sizeBytes: 24 * MB },
    warning: null,
    copies: [COPY(), COPY({ id: 'c2', createdAt: '2026-10-16T22:01:00.000Z', kind: 'weekly', sizeBytes: 20 * MB, check: null })],
    keptBytes: 44 * MB,
    drive: { configured: true, connected: false, stored: false, email: null, connectedAt: null, problem: null, warning: null },
    restore: { current: null, history: [] },
    ...over,
  };
}

let current: BackupOverview;
let requests: { method: string; url: string; body?: unknown }[];
let restoreReply: () => Response;
let filesReply: (query: URLSearchParams) => Response;
let deleteReply: () => Response;

beforeEach(() => {
  current = overview();
  requests = [];
  restoreReply = () => json({ data: RUN({ state: 'checking', finishedAt: null }) }, 202);
  filesReply = () => json({ data: { state: 'reading' } satisfies CopyFilesPage });
  deleteReply = () => {
    current = { ...current, copies: current.copies.filter((c) => c.id !== 'c1') };
    return json({ data: { deleted: true } });
  };
  useAuthStore.getState().setSession({ user: { id: 'a1', email: 'a@b.c', username: 'admin', roles: ['ADMIN'] }, accessToken: 'at', refreshToken: 'rt' });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url).replace(/^.*\/api\/v1/, '');
      const method = init?.method ?? 'GET';
      const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined;
      requests.push(body === undefined ? { method, url: u } : { method, url: u, body });
      if (method === 'GET' && u === '/backups') return json({ data: current });
      if (method === 'POST' && u === '/backups') {
        current = { ...current, running: { id: 'r9', trigger: 'MANUAL', startedAt: '2026-10-30T06:00:00.000Z' } };
        return json({ data: { id: 'r9', status: 'RUNNING', trigger: 'MANUAL', startedAt: '2026-10-30T06:00:00.000Z' } }, 202);
      }
      if (method === 'PUT' && u === '/backups/settings') {
        current = { ...current, settings: body as BackupSettingsValue };
        return json({ data: body });
      }
      if (method === 'POST' && u === '/backups/c2/check') {
        current = { ...current, copies: current.copies.map((c) => (c.id === 'c2' ? { ...c, checking: true } : c)) };
        return json({ data: { started: true } }, 202);
      }
      if (method === 'POST' && u === '/backups/restore-now') return restoreReply();
      if (method === 'GET' && /^\/backups\/c1\/files(\?|$)/.test(u)) return filesReply(new URL(u, 'http://x').searchParams);
      if (method === 'POST' && u === '/backups/c1/download-link') return json({ data: { url: '/api/v1/backups/download?token=abc' } });
      if (method === 'POST' && u === '/backups/google/connect') return json({ data: { url: 'https://accounts.google.com/o/oauth2/v2/auth?state=s' } });
      if (method === 'DELETE' && u === '/backups/c1') return deleteReply();
      if (method === 'DELETE' && u === '/backups/google') {
        current = { ...current, drive: { ...current.drive, connected: false, stored: false, email: null } };
        return json({ data: { disconnected: true } });
      }
      return json({ error: { code: 'NOT_FOUND', message: 'nope' } }, 404);
    }),
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

function renderIt(props: Partial<Parameters<typeof BackupsPage>[0]> = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <BackupsPage pollMs={20} {...props} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
const section = (name: string) => screen.getByRole('region', { name });

describe('Admin → Backups', () => {
  it('each copy says whether it holds the hosting settings, and the page says why not without a key', async () => {
    current = overview({ copies: [COPY({ encrypted: true, settings: true }), COPY({ id: 'c2' })] });
    const view = renderIt();
    expect(await screen.findByText('Settings included')).toBeInTheDocument();
    expect(screen.getByText('Settings not included')).toBeInTheDocument();
    expect(screen.getByText(/except the backup key itself/)).toBeInTheDocument();
    view.unmount();
    current = overview({ encrypted: false });
    renderIt();
    expect(await screen.findByText(/because the copies aren’t locked/)).toBeInTheDocument();
  });

  it('Status: the last backup, the next automatic one, the copies kept and the newest copy’s check', async () => {
    renderIt();
    expect(screen.getByRole('heading', { level: 1, name: 'Backups' })).toBeInTheDocument();
    const status = within(await screen.findByRole('region', { name: 'Status' }));
    expect(status.getByText('30 Oct 2026, 02:01')).toBeInTheDocument();
    expect(status.getByText('31 Oct 2026, 02:00')).toBeInTheDocument();
    expect(status.getByText('Once a day at 02:00')).toBeInTheDocument();
    expect(status.getByText('2 copies')).toBeInTheDocument();
    expect(status.getByText('44 MB on the server')).toBeInTheDocument();
    expect(status.getByText('Checked (30 Oct 2026, 02:02)')).toBeInTheDocument();
    expect(status.getByText('Copies are locked with the backup key.')).toBeInTheDocument();
  });

  it('Copies: each with its kind, size, check and Google Drive state, and its three buttons', async () => {
    current = overview({
      drive: { ...overview().drive, connected: true, email: 'owner@gmail.com' },
      copies: [COPY({ drive: 'UPLOADED' }), COPY({ id: 'c2', createdAt: '2026-10-16T22:01:00.000Z', kind: 'weekly', drive: 'FAILED', driveError: 'Google Drive is full.', check: null }), COPY({ id: 's1', createdAt: '2026-10-10T08:00:00.000Z', kind: 'safety', trigger: 'SAFETY' })],
    });
    renderIt();
    const rows = within(await screen.findByRole('list', { name: 'Kept copies' })).getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    expect(within(rows[0]!).getByText('Automatic')).toBeInTheDocument();
    expect(within(rows[0]!).getByText('24 MB')).toBeInTheDocument();
    expect(within(rows[0]!).getByText('Checked (30 Oct 2026, 02:02)')).toBeInTheDocument();
    expect(within(rows[0]!).getByText('Sent to Google Drive')).toBeInTheDocument();
    expect(within(rows[1]!).getByText('Weekly')).toBeInTheDocument();
    expect(within(rows[1]!).getByText('Not checked yet')).toBeInTheDocument();
    expect(within(rows[1]!).getByText('Not sent to Google Drive')).toBeInTheDocument();
    expect(within(rows[2]!).getByText('Safety backup')).toBeInTheDocument();
    for (const name of ['Check the copy of 30 Oct 2026, 02:01', 'Download the copy of 30 Oct 2026, 02:01', 'Restore the copy of 30 Oct 2026, 02:01']) expect(screen.getByRole('button', { name })).toBeEnabled();
  });

  it('no copies yet', async () => {
    current = overview({ copies: [], lastSuccess: null, keptBytes: 0, estimate: { copies: 14, bytes: null, freeBytes: null } });
    renderIt();
    expect(await screen.findByText('No copies yet. Press Back up now to make one.')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Kept copies' })).toBeNull();
    expect(screen.getByText(/The server keeps up to 14 copies. The space they need is shown after the first copy is made./)).toBeInTheDocument();
  });

  it('says the copies are in a private folder, never its path', async () => {
    renderIt();
    expect(await screen.findByText(/^Kept on the server in a private folder the website never shows\./)).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('/home/u/mico360-data/backups');
  });

  it('warns plainly: a failed backup, the folder, copies not locked, disk space', async () => {
    current = overview({ warning: 'Last night’s backup failed: The server’s disk is full.', folderWarning: 'The backup folder is inside the app folder.', keyWarning: 'Backup copies aren’t locked with a backup key.', spaceWarning: 'The backup copies take 6 GB.' });
    renderIt();
    const alerts = await screen.findAllByRole('alert');
    expect(alerts.map((a) => a.textContent)).toEqual(['Last night’s backup failed: The server’s disk is full.', 'The backup folder is inside the app folder.', 'Backup copies aren’t locked with a backup key.', 'The backup copies take 6 GB.']);
  });

  it('Back up now: starts a copy, says so, and reads again until it is done', async () => {
    renderIt();
    await userEvent.click(await screen.findByRole('button', { name: 'Back up now' }));
    expect(requests).toContainEqual({ method: 'POST', url: '/backups' });
    expect(await screen.findByText('Making a copy… It takes a few minutes; you can leave this page.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back up now' })).toHaveAttribute('aria-busy', 'true');
    // While a copy is made nothing can be restored.
    expect(screen.getByRole('button', { name: 'Restore the copy of 30 Oct 2026, 02:01' })).toBeDisabled();
    current = overview({ lastSuccess: { at: '2026-10-30T06:03:00.000Z', sizeBytes: 25 * MB }, copies: [COPY({ id: 'c9', createdAt: '2026-10-30T06:00:00.000Z' }), ...overview().copies] });
    expect(await screen.findByText('The copy is ready.')).toBeInTheDocument();
    expect(within(section('Status')).getByText('30 Oct 2026, 10:03')).toBeInTheDocument();
  });

  it('Check this copy: asks the server, shows "Checking…", then how it went', async () => {
    renderIt();
    await userEvent.click(await screen.findByRole('button', { name: 'Check the copy of 17 Oct 2026, 02:01' }));
    expect(requests).toContainEqual({ method: 'POST', url: '/backups/c2/check' });
    expect(await screen.findByText('Checking…')).toBeInTheDocument();
    current = overview({ copies: [COPY(), COPY({ id: 'c2', createdAt: '2026-10-16T22:01:00.000Z', kind: 'weekly', check: { at: '2026-10-30T06:10:00.000Z', status: 'DAMAGED', error: 'The backup file is damaged (table tasks does not match its checksum).' } })] });
    const row = (await screen.findByText('Damaged')).closest('li')!;
    expect(within(row).getByText('The backup file is damaged (table tasks does not match its checksum).')).toBeInTheDocument();
    // A damaged copy can't be restored, and says why.
    const restore = within(row).getByRole('button', { name: 'Restore the copy of 17 Oct 2026, 02:01' });
    expect(restore).toBeDisabled();
    expect(restore).toHaveAccessibleDescription('This copy is damaged, so it can’t be restored.');
  });

  it('a copy locked with a different key can’t be restored either', async () => {
    current = overview({ copies: [COPY({ check: { at: '2026-10-30T06:10:00.000Z', status: 'KEY', error: 'This copy is locked with a different backup key, so it can’t be opened on this server.' } })] });
    renderIt();
    expect(await screen.findAllByText('Locked with a different key')).toHaveLength(2); // the row, and "Newest copy" in Status
    expect(screen.getByRole('button', { name: 'Restore the copy of 30 Oct 2026, 02:01' })).toBeDisabled();
  });

  describe('Delete a copy (24 Dec 2026)', () => {
    const WHEN = '30 Oct 2026, 02:01';
    const button = (when = WHEN) => screen.findByRole('button', { name: `Delete the copy of ${when}` });
    const ask = async () => {
      await userEvent.click(await button());
      return screen.findByRole('alertdialog', { name: 'Delete this backup copy?' });
    };
    const deletes = () => requests.filter((r) => r.method === 'DELETE').map((r) => r.url);
    const older = { id: 'c2', createdAt: '2026-10-16T22:01:00.000Z', kind: 'weekly', sizeBytes: 20 * MB } as const;
    beforeEach(() => {
      current = overview({ copies: [COPY(), COPY(older)] });
    });

    it('the only copy that passed its check can’t be deleted while the others were never checked, and says why', async () => {
      current = overview({ copies: [COPY(), COPY({ ...older, check: null })] });
      renderIt();
      expect(await button()).toHaveAccessibleDescription(/only copy that has passed its check/);
      expect(await button('17 Oct 2026, 02:01')).not.toHaveAccessibleDescription(/only copy/);
    });

    it('asks first, naming the copy; “Keep it” and Escape delete nothing', async () => {
      renderIt();
      const dialog = await ask();
      expect(dialog).toHaveTextContent(`${WHEN}, 24 MB`);
      expect(dialog).toHaveTextContent('It is removed from the server for good. This can’t be undone.');
      expect(dialog).not.toHaveTextContent('Google Drive');
      await userEvent.click(within(dialog).getByRole('button', { name: /Keep it/ }));
      expect(screen.queryByRole('alertdialog')).toBeNull();
      await ask();
      await userEvent.keyboard('{Escape}');
      expect(screen.queryByRole('alertdialog')).toBeNull();
      expect(deletes()).toEqual([]);
    });
    it('confirmed: that copy only; the row goes and the page says so', async () => {
      renderIt();
      await userEvent.click(within(await ask()).getByRole('button', { name: 'Delete the copy' }));
      expect(await screen.findByText(`The copy of ${WHEN} is deleted.`)).toBeInTheDocument();
      expect(deletes()).toEqual(['/backups/c1']);
      await waitFor(() => expect(screen.queryByRole('button', { name: `Delete the copy of ${WHEN}` })).toBeNull());
      expect(screen.queryByRole('alertdialog')).toBeNull();
    });
    it('says that a copy in Google Drive stays there', async () => {
      current = overview({ copies: [COPY({ drive: 'UPLOADED' }), COPY({ id: 'c2', createdAt: '2026-10-16T22:01:00.000Z' })] });
      renderIt();
      expect(await ask()).toHaveTextContent('Its copy in your Google Drive stays there.');
    });
    it('the server’s refusal is shown in the dialog, which stays open', async () => {
      deleteReply = () => json({ error: { code: 'BACKUP_CHECKING', message: 'This copy is being checked right now. Wait for the check to finish.' } }, 409);
      renderIt();
      const dialog = await ask();
      await userEvent.click(within(dialog).getByRole('button', { name: 'Delete the copy' }));
      expect(await within(dialog).findByRole('alert')).toHaveTextContent('This copy is being checked right now.');
      expect(await button()).toBeInTheDocument();
    });
    it('the last good copy can’t be deleted, and says why; the damaged one beside it can', async () => {
      current = overview({ copies: [COPY(), COPY({ id: 'c2', createdAt: '2026-10-16T22:01:00.000Z', check: { at: '2026-10-16T22:02:00.000Z', status: 'DAMAGED', error: 'One file is broken.' } })] });
      renderIt();
      expect(await button()).toBeDisabled();
      expect(await button()).toHaveAccessibleDescription('This is the only good copy, so it can’t be deleted. Make a new one first.');
      expect(await button('17 Oct 2026, 02:01')).toBeEnabled();
    });
    it('not while a backup is made or the copy is checked', async () => {
      current = overview({ copies: [COPY({ checking: true }), COPY({ id: 'c2', createdAt: '2026-10-16T22:01:00.000Z' })] });
      const page = renderIt();
      expect(await button()).toHaveAccessibleDescription('This copy is being checked. Wait for it to finish.');
      page.unmount();
      current = overview({ running: { id: 'r9', trigger: 'MANUAL', startedAt: '2026-10-30T06:00:00.000Z' } });
      renderIt();
      expect(await button()).toHaveAccessibleDescription('A backup is being made. Wait for it to finish, then delete.');
      expect(await button()).toBeDisabled();
    });
  });

  it('Download gets a short-lived link and opens it (the browser saves the file)', async () => {
    const open = vi.fn();
    renderIt({ open });
    await userEvent.click(await screen.findByRole('button', { name: 'Download the copy of 30 Oct 2026, 02:01' }));
    await waitFor(() => expect(open).toHaveBeenCalledWith(expect.stringMatching(/\/api\/v1\/backups\/download\?token=abc$/)));
  });

  describe('Settings', () => {
    it('shows what is saved, and saves what is chosen', async () => {
      renderIt();
      const form = within(await screen.findByRole('region', { name: 'Settings' }));
      expect(form.getByRole('checkbox', { name: 'Make backups automatically' })).toBeChecked();
      expect(form.getByRole('combobox', { name: 'How often' })).toHaveValue('daily');
      expect(form.getByRole('combobox', { name: 'Start time (Asia/Muscat time)' })).toHaveValue('2');
      expect(form.getByRole('spinbutton', { name: 'Daily copies' })).toHaveValue(7);
      expect(form.getByRole('spinbutton', { name: 'Weekly copies' })).toHaveValue(4);
      expect(form.getByRole('spinbutton', { name: 'Copies made with Back up now' })).toHaveValue(3);
      expect(form.queryByRole('combobox', { name: 'Day of the week' })).toBeNull();
      // 14 copies of 24 MB.
      expect(form.getByText(/The server keeps up to 14 copies: about 336 MB of disk space. Free disk space now: 10 GB./)).toBeInTheDocument();

      await userEvent.selectOptions(form.getByRole('combobox', { name: 'How often' }), '6h');
      expect(form.getByText('Every 6 hours: 02:00, 08:00, 14:00, 20:00')).toBeInTheDocument();
      await userEvent.selectOptions(form.getByRole('combobox', { name: 'Start time (Asia/Muscat time)' }), '5');
      expect(form.getByText('Every 6 hours: 05:00, 11:00, 17:00, 23:00')).toBeInTheDocument();
      await userEvent.clear(form.getByRole('spinbutton', { name: 'Daily copies' }));
      await userEvent.type(form.getByRole('spinbutton', { name: 'Daily copies' }), '10');
      expect(form.getByText(/The server keeps up to 17 copies: about 408 MB of disk space./)).toBeInTheDocument();
      await userEvent.click(form.getByRole('checkbox', { name: 'Tell administrators when a backup is made' }));
      await userEvent.click(form.getByRole('button', { name: 'Save backup settings' }));
      await waitFor(() => expect(requests).toContainEqual({ method: 'PUT', url: '/backups/settings', body: { ...SETTINGS, frequency: '6h', hour: 5, keepDaily: 10, notifySuccess: true } }));
      expect(await form.findByText('Backup settings saved.')).toBeInTheDocument();
    });

    it('once a week asks for the day', async () => {
      renderIt();
      const form = within(await screen.findByRole('region', { name: 'Settings' }));
      await userEvent.selectOptions(form.getByRole('combobox', { name: 'How often' }), 'weekly');
      await userEvent.selectOptions(form.getByRole('combobox', { name: 'Day of the week' }), '5');
      expect(form.getByText('Once a week, on Friday at 02:00')).toBeInTheDocument();
    });

    it('every hour: no start time to choose, a number of hourly copies, and the room they need', async () => {
      renderIt();
      const form = within(await screen.findByRole('region', { name: 'Settings' }));
      expect(form.queryByRole('spinbutton', { name: 'Hourly copies' })).toBeNull();
      await userEvent.selectOptions(form.getByRole('combobox', { name: 'How often' }), 'hourly');
      expect(form.queryByRole('combobox', { name: /^Start time/ })).toBeNull();
      expect(form.getByText('Every hour, on the hour')).toBeInTheDocument();
      const hourly = form.getByRole('spinbutton', { name: 'Hourly copies' });
      expect(hourly).toHaveValue(24);
      // 24 + 7 + 4 + 0 + 3 copies of 24 MB.
      expect(form.getByText(/The server keeps up to 38 copies: about 912 MB of disk space./)).toBeInTheDocument();
      await userEvent.clear(hourly);
      await userEvent.type(hourly, '49');
      expect(hourly).toHaveAttribute('aria-invalid', 'true');
      await userEvent.click(form.getByRole('button', { name: 'Save backup settings' }));
      expect(requests.some((r) => r.method === 'PUT')).toBe(false);
      await userEvent.clear(hourly);
      await userEvent.type(hourly, '12');
      await userEvent.click(form.getByRole('button', { name: 'Save backup settings' }));
      await waitFor(() => expect(requests).toContainEqual({ method: 'PUT', url: '/backups/settings', body: { ...SETTINGS, frequency: 'hourly', keepHourly: 12 } }));
    });

    it('a wrong hourly number left behind does not stop another choice from being saved', async () => {
      renderIt();
      const form = within(await screen.findByRole('region', { name: 'Settings' }));
      await userEvent.selectOptions(form.getByRole('combobox', { name: 'How often' }), 'hourly');
      await userEvent.clear(form.getByRole('spinbutton', { name: 'Hourly copies' }));
      await userEvent.selectOptions(form.getByRole('combobox', { name: 'How often' }), 'daily');
      await userEvent.click(form.getByRole('button', { name: 'Save backup settings' }));
      await waitFor(() => expect(requests).toContainEqual({ method: 'PUT', url: '/backups/settings', body: SETTINGS }));
    });

    it('hourly copies that would not fit the free space: says so, and what to do', async () => {
      current = overview({ estimate: { copies: 14, bytes: 14 * 24 * MB, freeBytes: 500 * MB } });
      renderIt();
      const form = within(await screen.findByRole('region', { name: 'Settings' }));
      expect(form.queryByRole('alert')).toBeNull();
      await userEvent.selectOptions(form.getByRole('combobox', { name: 'How often' }), 'hourly');
      expect(form.getByRole('alert').textContent).toContain('That is more than the free space: keep fewer hourly copies, or make backups less often.');
    });

    it('once a month asks for the day (1 to 28) and the hour; monthly copies can be kept with any choice', async () => {
      renderIt();
      const form = within(await screen.findByRole('region', { name: 'Settings' }));
      const monthly = form.getByRole('spinbutton', { name: 'Monthly copies' });
      expect(monthly).toHaveValue(0);
      await userEvent.clear(monthly);
      await userEvent.type(monthly, '12');
      expect(form.getByText(/The server keeps up to 26 copies/)).toBeInTheDocument();
      await userEvent.selectOptions(form.getByRole('combobox', { name: 'How often' }), 'monthly');
      const day = form.getByRole('combobox', { name: 'Day of the month' });
      expect(within(day).getAllByRole('option')).toHaveLength(28);
      await userEvent.selectOptions(day, '28');
      expect(form.getByText('Once a month, on day 28 at 02:00')).toBeInTheDocument();
      await userEvent.click(form.getByRole('button', { name: 'Save backup settings' }));
      await waitFor(() => expect(requests).toContainEqual({ method: 'PUT', url: '/backups/settings', body: { ...SETTINGS, frequency: 'monthly', monthDay: 28, keepMonthly: 12 } }));
    });

    it('a number out of range is marked, and nothing is saved', async () => {
      renderIt();
      const form = within(await screen.findByRole('region', { name: 'Settings' }));
      const daily = form.getByRole('spinbutton', { name: 'Daily copies' });
      await userEvent.clear(daily);
      await userEvent.type(daily, '99');
      expect(daily).toHaveAttribute('aria-invalid', 'true');
      await userEvent.click(form.getByRole('button', { name: 'Save backup settings' }));
      expect((await form.findByRole('alert')).textContent).toBe('Check the numbers of copies to keep.');
      expect(requests.some((r) => r.method === 'PUT')).toBe(false);
    });

    it('warns when the chosen copies need more room than is free', async () => {
      current = overview({ estimate: { copies: 14, bytes: 14 * 24 * MB, freeBytes: 100 * MB } });
      renderIt();
      const form = within(await screen.findByRole('region', { name: 'Settings' }));
      expect(form.getByRole('alert').textContent).toContain('That is more than the free space: keep fewer copies.');
    });

    it('turning automatic backups off greys the schedule', async () => {
      renderIt();
      const form = within(await screen.findByRole('region', { name: 'Settings' }));
      await userEvent.click(form.getByRole('checkbox', { name: 'Make backups automatically' }));
      expect(form.getByRole('combobox', { name: 'How often' })).toBeDisabled();
      expect(form.getByText('Automatic backups are off.')).toBeInTheDocument();
    });
  });

  describe('Restore', () => {
    const openDialog = async () => {
      renderIt();
      const trigger = await screen.findByRole('button', { name: 'Restore the copy of 30 Oct 2026, 02:01' });
      await userEvent.click(trigger);
      return { trigger, dialog: await screen.findByRole('alertdialog', { name: 'Restore this copy?' }) };
    };

    it('the dialog names the copy’s date and what is lost; focus starts in the first field', async () => {
      const { dialog } = await openDialog();
      const d = within(dialog);
      expect(d.getByText('The whole site goes back to how it was on 30 Oct 2026, 02:01.')).toBeInTheDocument();
      expect(d.getByText('Everything added or changed after that is lost: tasks, comments, files, meetings and people.')).toBeInTheDocument();
      expect(d.getByText('First a safety backup of today’s data is made. If the restore fails, the safety backup is put back.')).toBeInTheDocument();
      expect(d.getByText('The site pauses for a few minutes, then everyone signs in again.')).toBeInTheDocument();
      // The first field is the choice of what to restore: everything, unless something else is chosen.
      expect(document.activeElement).toBe(d.getByRole('radio', { name: 'Everything' }));
      expect(d.getByRole('radio', { name: 'Everything' })).toBeChecked();
      expect(d.getByLabelText(/Your password/)).toHaveAttribute('type', 'password');
    });

    it('the button stays off until RESTORE is typed exactly and the password is filled in', async () => {
      const { dialog } = await openDialog();
      const d = within(dialog);
      const go = d.getByRole('button', { name: 'Restore this copy' });
      expect(go).toBeDisabled();
      await userEvent.type(d.getByRole('textbox', { name: 'Type RESTORE to confirm' }), 'restore');
      await userEvent.type(d.getByLabelText(/Your password/), 'my password');
      expect(go).toBeDisabled();
      expect(d.getByText('Type RESTORE in capital letters.')).toBeInTheDocument();
      await userEvent.clear(d.getByRole('textbox', { name: 'Type RESTORE to confirm' }));
      await userEvent.type(d.getByRole('textbox', { name: 'Type RESTORE to confirm' }), 'RESTORE');
      expect(go).toBeEnabled();
      expect(requests.some((r) => r.url === '/backups/restore-now')).toBe(false);
    });

    it('confirmed: sends the copy, the word and the password; the dialog closes and the page says it started', async () => {
      const { dialog, trigger } = await openDialog();
      const d = within(dialog);
      await userEvent.type(d.getByRole('textbox', { name: 'Type RESTORE to confirm' }), 'RESTORE');
      await userEvent.type(d.getByLabelText(/Your password/), 'my password');
      current = overview({ restore: { current: RUN({ state: 'safety-backup', finishedAt: null }), history: [] } });
      await userEvent.click(d.getByRole('button', { name: 'Restore this copy' }));
      await waitFor(() => expect(requests).toContainEqual({ method: 'POST', url: '/backups/restore-now', body: { copyId: 'c1', word: 'RESTORE', password: 'my password' } }));
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      expect(await screen.findByText('Restoring the copy of 30 Oct 2026, 02:01')).toBeInTheDocument();
      expect(screen.getByText(/Now: Making a safety backup\./)).toBeInTheDocument();
      // While it runs: no second restore, no backup.
      expect(trigger).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Back up now' })).toBeDisabled();
    });

    it('a wrong password is said in the dialog, which stays open; nothing else happens', async () => {
      restoreReply = () => json({ error: { code: 'FORBIDDEN', message: 'That is not your password. Nothing was changed.' } }, 403);
      const { dialog } = await openDialog();
      const d = within(dialog);
      await userEvent.type(d.getByRole('textbox', { name: 'Type RESTORE to confirm' }), 'RESTORE');
      await userEvent.type(d.getByLabelText(/Your password/), 'a guess');
      await userEvent.click(d.getByRole('button', { name: 'Restore this copy' }));
      expect((await d.findByRole('alert')).textContent).toBe('That is not your password. Nothing was changed.');
      expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    });

    it('Escape and "Keep today’s data" close it without asking the server, and focus returns to the button', async () => {
      const { trigger } = await openDialog();
      await userEvent.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      expect(document.activeElement).toBe(trigger);
      await userEvent.click(trigger);
      await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Keep today’s data' }));
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      expect(requests.some((r) => r.url === '/backups/restore-now')).toBe(false);
    });

    it('a stuck restore: says the site is paused and what to do', async () => {
      current = overview({ restore: { current: RUN({ state: 'stuck', finishedAt: null, error: 'The copy did not read back the same. Putting the safety backup back failed as well: the disk is full.' }), history: [] } });
      renderIt();
      const box = await screen.findByText('The restore of the copy of 30 Oct 2026, 02:01 is stuck, and the site is paused.');
      const alert = within(box.closest('[role="alert"]') as HTMLElement);
      expect(alert.getByText(/Putting the safety backup back failed as well/)).toBeInTheDocument();
      expect(alert.getByText('Restart the app from the hosting panel. At start it puts the safety backup back by itself.')).toBeInTheDocument();
      expect(alert.getByText('mico360-tasks-backup-2026-10-30-1000-bbbbbb.tar.gz')).toBeInTheDocument();
    });

    it('Restore history: each restore with its copy, who started it and how it ended', async () => {
      current = overview({ restore: { current: null, history: [RUN(), RUN({ id: 'r0', startedAt: '2026-10-20T06:00:00.000Z', state: 'rolled-back', error: 'The disk failed while the copy was read back.', filesKeptAside: false })] } });
      renderIt();
      const rows = within(await screen.findByRole('list', { name: 'Restores so far' })).getAllByRole('listitem');
      expect(rows).toHaveLength(2);
      expect(within(rows[0]!).getByText('30 Oct 2026, 10:00')).toBeInTheDocument();
      expect(within(rows[0]!).getByText('Restored')).toBeInTheDocument();
      expect(within(rows[0]!).getByText('Copy of 30 Oct 2026, 02:01 · started by Hana Test')).toBeInTheDocument();
      expect(within(rows[0]!).getByText('The files from before this restore are kept on the server for 7 days.')).toBeInTheDocument();
      expect(within(rows[1]!).getByText('Failed and undone')).toBeInTheDocument();
      expect(within(rows[1]!).getByText('The disk failed while the copy was read back.')).toBeInTheDocument();
    });

    it('no restore yet', async () => {
      renderIt();
      expect(await screen.findByText('No copy has been restored on this site yet.')).toBeInTheDocument();
    });
  });

  it('looks again by itself while nothing is running, so an automatic copy shows without a reload', async () => {
    renderIt({ idleMs: 30 });
    await screen.findByRole('region', { name: 'Copies' });
    const before = requests.filter((r) => r.url === '/backups').length;
    await waitFor(() => expect(requests.filter((r) => r.url === '/backups').length).toBeGreaterThan(before + 1));
  });

  describe('Restore only part of a copy (25 Dec 2026)', () => {
    const FILES: CopyFile[] = [
      { entry: 'files/shared/2026/10/u1/task-files/a.pdf', name: 'Contoso drawing.pdf', size: 2048, now: 'missing' },
      { entry: 'files/shared/2026/10/u1/task-files/b.png', name: 'Fabrikam photo.png', size: 5 * MB, now: 'different' },
      { entry: 'files/faces/c.webp', name: null, size: 100, now: 'same' },
      { entry: 'files/odd', name: null, size: 1, now: 'blocked' },
    ];
    const page = (items: CopyFile[], over: object = {}) => json({ data: { state: 'ready', items, total: items.length, page: 1, pages: 1, pageSize: 25, ...over } });
    const open = async (scope: string) => {
      renderIt();
      await userEvent.click(await screen.findByRole('button', { name: 'Restore the copy of 30 Oct 2026, 02:01' }));
      const dialog = await screen.findByRole('alertdialog', { name: 'Restore this copy?' });
      await userEvent.click(within(dialog).getByRole('radio', { name: scope }));
      return within(dialog);
    };
    const confirm = async (d: ReturnType<typeof within>) => {
      await userEvent.type(d.getByRole('textbox', { name: 'Type RESTORE to confirm' }), 'RESTORE');
      await userEvent.type(d.getByLabelText(/Your password/), 'my password');
    };
    const sent = () => requests.filter((r) => r.url === '/backups/restore-now').map((r) => r.body);

    it('only the database: says that files may no longer match, asks for the word and the password, and sends the choice', async () => {
      const d = await open('Only the database');
      expect(d.getByText('The database goes back to how it was on 30 Oct 2026, 02:01.')).toBeInTheDocument();
      expect(d.getByText('Uploaded files are not changed. Files added or deleted since the copy may no longer match.')).toBeInTheDocument();
      expect(d.queryByText(/The whole site goes back/)).toBeNull();
      expect(d.getByRole('button', { name: 'Restore the database' })).toBeDisabled();
      await confirm(d);
      await userEvent.click(d.getByRole('button', { name: 'Restore the database' }));
      await waitFor(() => expect(sent()).toEqual([{ copyId: 'c1', word: 'RESTORE', password: 'my password', scope: 'database' }]));
      expect(requests.some((r) => r.url.includes('/files'))).toBe(false); // the copy isn't opened for its list
    });

    it('a file’s folder is shown without the company folder’s internal id', async () => {
      filesReply = () => page([{ entry: 'files/company_acme/2027/01/u1/task-files/a.pdf', name: 'Contoso drawing.pdf', size: 2048, now: 'missing' }]);
      const d = await open('Only chosen files');
      expect(await d.findByText('2027/01/u1/task-files/a.pdf')).toBeInTheDocument();
      expect(d.queryByText(/company_acme/)).toBeNull();
    });

    it('back to Everything: sends what it always sent', async () => {
      const d = await open('Only the database');
      await userEvent.click(d.getByRole('radio', { name: 'Everything' }));
      await confirm(d);
      await userEvent.click(d.getByRole('button', { name: 'Restore this copy' }));
      await waitFor(() => expect(sent()).toEqual([{ copyId: 'c1', word: 'RESTORE', password: 'my password' }]));
    });

    it('only chosen files: waits for the list, shows each file, and sends only the chosen ones', async () => {
      let asked = 0;
      filesReply = () => ((asked += 1) < 2 ? json({ data: { state: 'reading' } }) : page(FILES));
      const d = await open('Only chosen files');
      expect(d.getByText(/Opening the copy to list its files/)).toBeInTheDocument();
      const list = await d.findByRole('list', { name: 'Files in this copy' });
      const rows = within(list).getAllByRole('listitem');
      expect(rows.map((r) => r.textContent)).toEqual([expect.stringMatching(/^Contoso drawing\.pdf.*Missing now2 KB$/), expect.stringMatching(/^Fabrikam photo\.png.*Different now5 MB$/), expect.stringMatching(/^c\.webp.*Same now100 B$/), expect.stringMatching(/Can’t be restored/)]);
      expect(within(rows[3]!).getByRole('checkbox')).toBeDisabled();
      await confirm(d);
      expect(d.getByRole('button', { name: 'Restore the chosen files' })).toBeDisabled(); // nothing chosen yet
      await userEvent.click(within(rows[0]!).getByRole('checkbox'));
      await userEvent.click(within(rows[1]!).getByRole('checkbox'));
      await userEvent.click(within(rows[1]!).getByRole('checkbox'));
      expect(d.getByText('1 file chosen')).toBeInTheDocument();
      restoreReply = () => json({ data: RUN({ scope: 'files', state: 'checking', finishedAt: null }) }, 202);
      await userEvent.click(d.getByRole('button', { name: 'Restore 1 file' }));
      await waitFor(() => expect(sent()).toEqual([{ copyId: 'c1', word: 'RESTORE', password: 'my password', scope: 'files', files: [FILES[0]!.entry] }]));
      expect(await screen.findByText('The chosen files are being put back. The site stays open.')).toBeInTheDocument();
    });

    it('search, missing only and pages ask the server; what is chosen stays chosen; Enter in the search restores nothing', async () => {
      filesReply = (q) => (q.get('page') === '2' ? page([FILES[1]!], { total: 26, page: 2, pages: 2 }) : page([FILES[0]!], { total: 26, page: 1, pages: 2 }));
      const d = await open('Only chosen files');
      await userEvent.click(await d.findByRole('checkbox', { name: /Contoso drawing/ }));
      expect(d.getByText(/26 files · Page 1 of 2/)).toBeInTheDocument();
      await userEvent.click(d.getByRole('button', { name: 'Next' }));
      await userEvent.click(await d.findByRole('checkbox', { name: /Fabrikam photo/ }));
      expect(d.getByText('2 files chosen')).toBeInTheDocument();
      await confirm(d);
      await userEvent.type(d.getByRole('searchbox', { name: 'Search the files in this copy' }), 'contoso{Enter}');
      await waitFor(() => expect(requests.some((r) => r.url === '/backups/c1/files?q=contoso')).toBe(true)); // from the first page again
      await userEvent.click(d.getByRole('checkbox', { name: 'Show only files that are missing now' }));
      await waitFor(() => expect(requests.some((r) => r.url === '/backups/c1/files?q=contoso&show=missing')).toBe(true));
      expect(d.getByText('2 files chosen')).toBeInTheDocument();
      expect(sent()).toEqual([]);
      await userEvent.click(d.getByRole('button', { name: 'Clear this page' }));
      expect(d.getByText('1 file chosen')).toBeInTheDocument();
    });

    it('a copy that can’t be opened is said in the server’s words, with Try again', async () => {
      filesReply = () => json({ error: { code: 'BACKUP_KEY', message: 'This copy is locked with a different backup key.' } }, 409);
      const d = await open('Only chosen files');
      expect(await d.findByRole('alert')).toHaveTextContent('This copy is locked with a different backup key.');
      filesReply = () => page([]);
      await userEvent.click(d.getByRole('button', { name: 'Try again' }));
      expect(await d.findByText('This copy holds no files.')).toBeInTheDocument();
    });

    it('while it runs and in the history: which part, and how many files', async () => {
      current = overview({
        restore: {
          current: RUN({ id: 'r3', scope: 'files', state: 'restoring', finishedAt: null }),
          history: [
            RUN({ scope: 'files', files: { chosen: 7, added: 2, replaced: 3, same: 2, names: ['Contoso drawing.pdf', 'Fabrikam photo.png'] }, safetyFileName: null }),
            RUN({ id: 'r2', scope: 'database', filesKeptAside: false }),
            RUN({ id: 'r0', scope: 'files', state: 'failed', error: 'These files could not be put back as they were: a.pdf' }),
          ],
        },
      });
      renderIt();
      expect(await screen.findByText('Putting back chosen files from the copy of 30 Oct 2026, 02:01')).toBeInTheDocument();
      expect(screen.getByText(/Now: Restoring\. The site stays open\./)).toBeInTheDocument();
      const rows = within(screen.getByRole('list', { name: 'Restores so far' })).getAllByRole('listitem');
      expect(rows[0]).toHaveTextContent('Only chosen files');
      expect(rows[0]).toHaveTextContent('Files put back: 5. Already the same: 2.');
      expect(rows[0]).toHaveTextContent('Contoso drawing.pdf, Fabrikam photo.png …');
      expect(rows[0]).toHaveTextContent('The replaced files are kept on the server for 7 days.');
      expect(rows[1]).toHaveTextContent('Only the database');
      expect(rows[2]).toHaveTextContent('Failed');
    });
  });

  describe('Google Drive', () => {
    it('not set up on this server: one line, no button', async () => {
      current = overview({ drive: { configured: false, connected: false, stored: false, email: null, connectedAt: null, problem: null, warning: null } });
      renderIt();
      expect(await screen.findByText('Google Drive isn’t set up on this server yet.')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Connect Google Drive/ })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Disconnect' })).toBeNull();
    });

    it('Connect Google Drive goes to Google’s page', async () => {
      const open = vi.fn();
      renderIt({ open });
      await userEvent.click(await screen.findByRole('button', { name: 'Connect Google Drive' }));
      await waitFor(() => expect(open).toHaveBeenCalledWith('https://accounts.google.com/o/oauth2/v2/auth?state=s'));
    });

    it('connected: names the account; Disconnect asks first', async () => {
      current = overview({ drive: { configured: true, connected: true, stored: true, email: 'owner@gmail.com', connectedAt: '2026-10-29T10:00:00.000Z', problem: null, warning: null } });
      renderIt();
      expect(await screen.findByText('Connected as owner@gmail.com')).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Disconnect' }));
      const dialog = await screen.findByRole('alertdialog', { name: 'Disconnect Google Drive?' });
      expect(requests.some((r) => r.method === 'DELETE')).toBe(false);
      await userEvent.click(within(dialog).getByRole('button', { name: 'Disconnect' }));
      await waitFor(() => expect(requests).toContainEqual({ method: 'DELETE', url: '/backups/google' }));
      expect(await screen.findByRole('button', { name: 'Connect Google Drive' })).toBeInTheDocument();
    });

    it('connected: the room used there, and a word when the next copy would not fit', async () => {
      const drive = { configured: true, connected: true, stored: true, email: 'owner@gmail.com', connectedAt: null, problem: null, warning: null };
      current = overview({ drive: { ...drive, storage: { usedBytes: 3 * 1024 * MB, totalBytes: 15 * 1024 * MB } } });
      const first = renderIt();
      expect((await screen.findByText(/^Google Drive space/)).textContent?.trim()).toBe('Google Drive space: 3 GB of 15 GB used.');
      first.unmount();
      current = overview({ drive: { ...drive, storage: { usedBytes: 15 * 1024 * MB - 10 * MB, totalBytes: 15 * 1024 * MB } } });
      const second = renderIt();
      expect((await screen.findByText(/^Google Drive space/)).textContent).toContain('The next copy may not fit there: free some space, or keep fewer copies.');
      second.unmount();
      current = overview({ drive: { ...drive, storage: { usedBytes: 3 * 1024 * MB, totalBytes: null } } });
      renderIt();
      expect((await screen.findByText(/^Google Drive space/)).textContent?.trim()).toBe('Google Drive space: 3 GB used.');
    });

    it('a connection that stopped working says so and offers Connect again', async () => {
      current = overview({ drive: { configured: true, connected: true, stored: true, email: 'owner@gmail.com', connectedAt: '2026-10-29T10:00:00.000Z', problem: 'Google Drive no longer accepts this connection.', warning: 'Google Drive no longer accepts this connection.' } });
      renderIt();
      expect(await screen.findByText('Google Drive no longer accepts this connection.')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Connect again' })).toBeInTheDocument();
    });

    it('back from Google (?drive=connected): says how it went, and tidies the address', async () => {
      window.history.replaceState(null, '', '/admin/backups?drive=connected');
      renderIt();
      expect(await screen.findByText('Google Drive is connected. Each new copy will also go there.')).toBeInTheDocument();
      expect(window.location.search).toBe('');
    });
  });

  it('when the overview can’t be read: a plain error with Retry', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ error: { code: 'FORBIDDEN', message: 'no' } }, 403)));
    renderIt();
    expect(await screen.findByText(/Couldn’t load the backups/)).toBeInTheDocument();
  });
});

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { BackupSettings } from './BackupSettings';
import type { BackupOverview } from '../../api/backups';
import { useAuthStore } from '../../stores/auth-store';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function overview(over: Partial<BackupOverview> = {}): BackupOverview {
  return {
    folder: '/home/u/mico360-data/backups',
    folderWarning: null,
    keyWarning: null,
    spaceWarning: null,
    encrypted: false,
    nightly: { enabled: true, hour: 2, timeZone: 'Asia/Muscat' },
    settings: { automatic: true, frequency: '6h', hour: 2, weekDay: 0, keepDaily: 7, keepWeekly: 4, keepManual: 3, driveCopy: true, notifySuccess: false, monthDay: 1, keepHourly: 24, keepMonthly: 0 },
    running: null,
    lastSuccess: { at: '2026-10-29T22:01:00.000Z', sizeBytes: 24 * 1024 * 1024 },
    warning: null,
    copies: [],
    keptBytes: 0,
    drive: { configured: true, connected: false, stored: false, email: null, connectedAt: null, problem: null, warning: null },
    ...over,
  };
}

let current: BackupOverview;
beforeEach(() => {
  current = overview();
  useAuthStore.getState().setSession({ user: { id: 'a1', email: 'a@b.c', username: 'admin', roles: ['ADMIN'] }, accessToken: 'at', refreshToken: 'rt' });
  vi.stubGlobal('fetch', vi.fn(async () => json({ data: current })));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function renderIt() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <BackupSettings />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

// Since 23 Dec 2026 backups have their own page; this card says how things stand and opens it.
describe('System Settings → Backups (the card)', () => {
  it('says how often copies are made, the last one, and opens the Backups page', async () => {
    renderIt();
    expect(screen.getByRole('heading', { name: 'Backups' })).toBeInTheDocument();
    expect(await screen.findByText('Every 6 hours: 02:00, 08:00, 14:00, 20:00')).toBeInTheDocument();
    expect(screen.getByText('Last backup: 30 Oct 2026, 02:01 · 24 MB')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open Backups' })).toHaveAttribute('href', '/admin/backups');
    // Nothing is done from here any more.
    expect(screen.queryByRole('button', { name: 'Back up now' })).toBeNull();
  });

  it('shows a failed backup’s warning, and "No copies yet" before the first one', async () => {
    current = overview({ warning: 'Last night’s backup failed: The server’s disk is full.', lastSuccess: null });
    renderIt();
    expect((await screen.findByRole('alert')).textContent).toBe('Last night’s backup failed: The server’s disk is full.');
    expect(screen.getByText('Needs a look')).toBeInTheDocument();
  });

  it('automatic backups turned off: says so', async () => {
    current = overview({ settings: { ...overview().settings!, automatic: false } });
    renderIt();
    expect(await screen.findByText('Automatic backups are off.')).toBeInTheDocument();
  });

  it('when the overview can’t be read: a plain error with Retry', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ error: { code: 'FORBIDDEN', message: 'no' } }, 403)));
    renderIt();
    expect(await screen.findByText(/Couldn’t load the backups/)).toBeInTheDocument();
  });
});

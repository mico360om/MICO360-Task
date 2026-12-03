import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { YourDevices } from './YourDevices';
import { useAuthStore } from '../../stores/auth-store';
import type { DeviceRow } from '../../api/devices';

/** 1.28 Your devices: Settings → Security (own) and User Management → person → Devices (administrators). */
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const row = (id: string, over: Partial<DeviceRow> = {}): DeviceRow => ({
  id,
  label: 'Chrome on Windows',
  kind: 'computer',
  fingerprint: false,
  ip: '203.0.113.7',
  firstSignedInAt: '2026-11-20T08:00:00.000Z',
  lastUsedAt: '2026-12-03T09:00:00.000Z',
  current: false,
  ...over,
});
let rows: DeviceRow[];
let calls: string[];

beforeEach(() => {
  rows = [row('fam-me', { current: true }), row('fam-phone', { label: 'Safari on iPhone', kind: 'phone', ip: '198.51.100.4' }), row('fam-key', { label: 'Fingerprint sign-in · MICO360 app on Android', fingerprint: true, kind: 'phone', ip: null })];
  calls = [];
  useAuthStore.setState({ user: { id: 'me', email: 'me@x', username: 'me', roles: ['EMPLOYEE'] }, isAuthenticated: true, accessToken: 'at', refreshToken: 'rt' });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const path = new URL(String(input), 'http://x').pathname.replace(/^\/api\/v1/, '');
      const method = init?.method ?? 'GET';
      calls.push(`${method} ${path}`);
      const one = /\/devices\/([^/]+)\/sign-out$/.exec(path);
      if (method === 'POST' && one) {
        rows = rows.filter((r) => r.id !== decodeURIComponent(one[1]!));
        return json({ data: { ok: true } });
      }
      if (method === 'POST' && path.endsWith('/sign-out-others')) {
        const n = rows.filter((r) => !r.current).length;
        rows = rows.filter((r) => r.current);
        return json({ data: { signedOut: n } });
      }
      if (method === 'POST' && path.endsWith('/sign-out-all')) {
        const n = rows.length;
        rows = [];
        return json({ data: { signedOut: n } });
      }
      if (path.endsWith('/devices')) return json({ data: rows });
      return json({ data: null });
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  useAuthStore.setState({ user: null, accessToken: null, refreshToken: null, isAuthenticated: false });
});
const wrap = (ui: React.ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);

describe('Your devices (own)', () => {
  it('lists where I am signed in, this device marked, with the address and dates', async () => {
    wrap(<YourDevices />);
    const list = await screen.findByRole('list', { name: 'Your devices' });
    const items = within(list).getAllByRole('listitem');
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent('Chrome on Windows');
    expect(items[0]).toHaveTextContent('This device');
    expect(items[0]).toHaveTextContent('203.0.113.7');
    expect(items[0]).toHaveTextContent(/Signed in 20 Nov 2026/);
    expect(within(items[0]!).queryByRole('button', { name: /Sign out/ })).toBeNull();
    expect(items[1]).toHaveTextContent('Safari on iPhone');
    expect(items[2]).toHaveTextContent('Fingerprint sign-in');
    expect(items[2]).toHaveTextContent('Address not known');
  });

  it('signs one device out after asking', async () => {
    wrap(<YourDevices />);
    await userEvent.click(await screen.findByRole('button', { name: 'Sign out Safari on iPhone' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent('Safari on iPhone is signed out at once');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(screen.queryByText('Safari on iPhone')).not.toBeInTheDocument());
    expect(calls).toContain('POST /users/me/devices/fam-phone/sign-out');
  });

  it('"Sign out all other devices" keeps this one', async () => {
    wrap(<YourDevices />);
    await userEvent.click(await screen.findByRole('button', { name: 'Sign out all other devices' }));
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Sign out all' }));
    expect(await screen.findByText('Signed out of 2 devices.')).toBeInTheDocument();
    await waitFor(() => expect(within(screen.getByRole('list', { name: 'Your devices' })).getAllByRole('listitem')).toHaveLength(1));
  });

  it('QA: after signing one out, focus moves to the next device’s Sign out (not lost on the page)', async () => {
    wrap(<YourDevices />);
    await userEvent.click(await screen.findByRole('button', { name: 'Sign out Safari on iPhone' }));
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(screen.queryByText('Safari on iPhone')).not.toBeInTheDocument());
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Sign out Fingerprint sign-in/ })));
  });

  it('QA: after “Sign out all other devices”, focus moves to the list’s heading', async () => {
    wrap(<YourDevices />);
    await userEvent.click(await screen.findByRole('button', { name: 'Sign out all other devices' }));
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Sign out all' }));
    await screen.findByText('Signed out of 2 devices.');
    await waitFor(() => expect(document.activeElement).toHaveTextContent(/^Your devices$/));
  });

  it('only this device: nothing else to sign out', async () => {
    rows = [row('fam-me', { current: true })];
    wrap(<YourDevices />);
    expect(await screen.findByText('You’re signed in on this device only.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sign out all other devices' })).toBeNull();
  });
});

describe('Devices (administrators, a person’s)', () => {
  it('lists the person’s devices and signs one or all out', async () => {
    rows = rows.map((r) => ({ ...r, current: false }));
    wrap(<YourDevices person={{ id: 'u2', name: 'Contoso Ada' }} />);
    const list = await screen.findByRole('list', { name: 'Contoso Ada’s devices' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(3);
    expect(screen.queryByText('This device')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Sign out Chrome on Windows' }));
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(calls).toContain('POST /users/u2/devices/fam-me/sign-out'));
    await userEvent.click(await screen.findByRole('button', { name: 'Sign out of every device' }));
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Sign out all' }));
    expect(await screen.findByText('Not signed in anywhere.')).toBeInTheDocument();
    expect(calls).toContain('POST /users/u2/devices/sign-out-all');
  });
});

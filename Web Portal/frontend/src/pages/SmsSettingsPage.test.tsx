import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { SmsSettingsPage, hoursText, parseHours } from './SmsSettingsPage';
import { SmsLogPage, smsKindWords } from './SmsLogPage';
import { SmsSettings } from '../components/settings/SmsSettings';
import { useAuthStore } from '../stores/auth-store';
import type { SmsGatewayView } from '../api/sms';

// SMS alerts (owner, 11 Dec 2026): System Settings → SMS, the SMS log and a person's own number.
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
let view: SmsGatewayView;
let calls: { method: string; path: string; body: unknown }[];
let me: { smsPhone: string | null; smsUrgent: boolean };

const baseView = (): SmsGatewayView => ({
  configured: true,
  serverUrl: 'https://api.sms-gate.app/3rdparty/v1',
  username: 'GATEUSER',
  passwordSaved: true,
  signingKeySaved: false,
  enabled: false,
  tested: false,
  testedAt: null,
  testedTo: null,
  webhooks: [],
  webhookUrl: 'https://task.example.com/api/v1/sms/webhook',
  cloudServerUrl: 'https://api.sms-gate.app/3rdparty/v1',
  updatedAt: null,
  problem: null,
});

beforeEach(() => {
  view = baseView();
  calls = [];
  me = { smsPhone: null, smsUrgent: false };
  useAuthStore.setState({ user: { id: 'admin', email: 'a@x', username: 'admin', roles: ['ADMIN'] }, isAuthenticated: true, accessToken: 'at', refreshToken: 'rt' });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      const u = new URL(String(input), 'http://x');
      const path = u.pathname.replace(/^\/api\/v1/, '') + u.search;
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      calls.push({ method, path, body });
      if (path === '/sms/config' && method === 'GET') return json({ data: view });
      if (path === '/sms/config' && method === 'PUT') {
        view = { ...view, ...body, passwordSaved: true, enabled: false, tested: false };
        delete (view as unknown as Record<string, unknown>).password;
        return json({ data: view, meta: { changed: ['username'], turnedOff: false } });
      }
      if (path === '/sms/config/test') {
        view = { ...view, tested: true, testedAt: '2026-12-11T08:00:00Z', testedTo: '+968 ••••4567' };
        return json({ data: { ok: true, reason: null, to: '+968 ••••4567', id: 't1', view } });
      }
      if (path === '/sms/config/enabled') {
        view = { ...view, enabled: body.enabled };
        return json({ data: view });
      }
      if (path === '/sms/reminders') return json({ data: method === 'PUT' ? body : { beforeMinutes: [1440, 120], overdueAt: '09:00', overdueMax: 7 } });
      if (path === '/sms/me' && method === 'GET') return json({ data: me });
      if (path === '/sms/me' && method === 'PUT') {
        me = { smsPhone: '+96891234567', smsUrgent: body.smsUrgent };
        return json({ data: me });
      }
      if (path.startsWith('/sms/log')) {
        return json({
          data: [{ id: 'r1', kind: 'BEFORE', beforeMinutes: 120, dueDay: '2026-12-12', phone: '+968 ••••4567', userId: 'u1', userName: 'Sara Ali', taskId: 't1', taskKey: 'RIG-7', taskTitle: 'Pump check', status: 'FAILED', reason: 'The phone refused it.', attempts: 4, createdAt: '2026-12-11T08:00:00Z', nextAttemptAt: null, acceptedAt: null, deliveredAt: null, failedAt: '2026-12-11T08:40:00Z', cancelledAt: null }],
          meta: { total: 1, page: 1, pageSize: 50 },
        });
      }
      if (path === '/users/directory') return json({ data: [] });
      return json({ data: null });
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  useAuthStore.setState({ user: null, accessToken: null, refreshToken: null, isAuthenticated: false });
});
const wrap = (ui: React.ReactNode) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );

describe('System Settings → SMS', () => {
  it('the on switch waits for a passed test; the password is shown only as Saved', async () => {
    wrap(<SmsSettingsPage />);
    const toggle = await screen.findByRole('switch', { name: 'SMS alerts' });
    expect(toggle).toBeDisabled();
    expect(screen.getByText(/Send a test SMS with the current details first/)).toBeInTheDocument();
    expect(screen.getAllByText('Saved').length).toBeGreaterThan(0);
    await userEvent.type(screen.getByLabelText('Mobile number'), '9123 4567');
    await userEvent.click(screen.getByRole('button', { name: 'Send test SMS' }));
    expect(await screen.findByText(/The gateway accepted the test to \+968 ••••4567/)).toBeInTheDocument();
    expect(calls.find((c) => c.path === '/sms/config/test')?.body).toEqual({ phone: '9123 4567', dial: '968' });
    await waitFor(() => expect(screen.getByRole('switch', { name: 'SMS alerts' })).toBeEnabled());
    await userEvent.click(screen.getByRole('switch', { name: 'SMS alerts' }));
    expect(await screen.findByRole('heading', { name: 'SMS alerts are on' })).toBeInTheDocument();
  });

  it('a test to a wrong number is stopped before it is sent', async () => {
    wrap(<SmsSettingsPage />);
    await userEvent.type(await screen.findByLabelText('Mobile number'), '2412 3456');
    await userEvent.click(screen.getByRole('button', { name: 'Send test SMS' }));
    expect(await screen.findByText('An Oman mobile number has 8 digits and starts with 7 or 9.')).toBeInTheDocument();
    expect(calls.some((c) => c.path === '/sms/config/test')).toBe(false);
  });

  it('saving details sends no password unless one is being replaced', async () => {
    wrap(<SmsSettingsPage />);
    const user = await screen.findByLabelText('Username');
    await userEvent.clear(user);
    await userEvent.type(user, 'NEWUSER');
    await userEvent.click(screen.getByRole('button', { name: 'Save details' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT' && c.path === '/sms/config')).toBe(true));
    expect(calls.find((c) => c.method === 'PUT' && c.path === '/sms/config')?.body).toEqual({ serverUrl: 'https://api.sms-gate.app/3rdparty/v1', username: 'NEWUSER' });
  });

  it('Replace on the signing key with the box left empty keeps the saved key (only Remove removes it)', async () => {
    view = { ...view, signingKeySaved: true };
    wrap(<SmsSettingsPage />);
    await screen.findByLabelText('Username');
    const replaces = screen.getAllByRole('button', { name: 'Replace' });
    await userEvent.click(replaces[replaces.length - 1]!);
    await userEvent.click(screen.getByRole('button', { name: 'Save details' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT' && c.path === '/sms/config')).toBe(true));
    expect(calls.find((c) => c.method === 'PUT' && c.path === '/sms/config')?.body).not.toHaveProperty('signingKey');
  });

  it('reminder times read and write as hours', () => {
    expect(hoursText([1440, 120, 30])).toBe('24, 2, 0.5');
    expect(parseHours('2, 24')).toEqual([1440, 120]);
    expect(parseHours('soon')).toBeNull();
  });
});

describe('SMS log', () => {
  it('lists masked numbers, the task, what it was and why it failed', async () => {
    wrap(<SmsLogPage />);
    expect(await screen.findByText('+968 ••••4567')).toBeInTheDocument();
    expect(screen.getByText('Pump check')).toBeInTheDocument();
    expect(screen.getByText('2 h before due')).toBeInTheDocument();
    expect(screen.getByText('The phone refused it.')).toBeInTheDocument();
    expect(smsKindWords({ kind: 'BECAME', beforeMinutes: null })).toBe('Became Super Urgent');
  });
});

describe('Settings → Notifications → SMS', () => {
  it('SMS for Super Urgent tasks needs a number; a number is saved for Oman by default', async () => {
    wrap(<SmsSettings />);
    await userEvent.click(await screen.findByRole('switch', { name: 'SMS for Super Urgent tasks' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Add a mobile number first to get SMS for Super Urgent tasks.')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Mobile number'), '91234567');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT' && c.path === '/sms/me')?.body).toEqual({ smsPhone: '91234567', smsUrgent: true, dial: '968' }));
  });
});

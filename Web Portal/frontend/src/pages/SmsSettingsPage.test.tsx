import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { SmsSettingsPage, hoursText, parseHours } from './SmsSettingsPage';
import { SmsLogPage, smsKindWords, SMS_STATUS_WORDS } from './SmsLogPage';
import { PersonSmsSettings, SmsSettings } from '../components/settings/SmsSettings';
import { useAuthStore } from '../stores/auth-store';
import type { SmsGatewayView } from '../api/sms';

const downloads = vi.hoisted(() => ({ calls: [] as string[] }));
vi.mock('../lib/download', async (importOriginal) => {
  const real = await importOriginal<typeof import('../lib/download')>();
  return { ...real, downloadBlob: (name: string) => downloads.calls.push(name) };
});

// SMS alerts (owner, 11 Dec 2026): System Settings → SMS, the SMS log and a person's own number.
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
let view: SmsGatewayView;
let calls: { method: string; path: string; body: unknown }[];
let me: { smsPhone: string | null; smsUrgent: boolean; countryNote?: string | null };
let countries: string[];

const NOTE = 'SMS is only sent to numbers in: Oman. Ask an administrator to add your country.';
const ADMIN_NOTE = 'SMS is only sent to numbers in: Oman. To text this person, add their country in System Settings → SMS → Allowed countries.';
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
  downloads.calls = [];
  me = { smsPhone: null, smsUrgent: false };
  countries = ['OM'];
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
        return json({ data: { ok: true, reason: null, to: '+968 ••••4567', id: 't1', ownNumber: true, message: 'Test sent to your own number (+968 ••••4567). Check your phone.', view } });
      }
      if (path === '/sms/config/enabled') {
        view = { ...view, enabled: body.enabled };
        return json({ data: view });
      }
      if (path === '/sms/reminders') return json({ data: method === 'PUT' ? body : { beforeMinutes: [1440, 120], overdueAt: '09:00', overdueMax: 7 } });
      if (path === '/sms/me' && method === 'GET') return json({ data: me });
      if (path === '/sms/countries' && method === 'GET') return json({ data: { countries } });
      if (path === '/sms/countries' && method === 'PUT') {
        countries = body.countries;
        return json({ data: { countries } });
      }
      if (path === '/sms/me' && method === 'PUT' && body.dial === '971') {
        me = { smsPhone: '+971501234567', smsUrgent: body.smsUrgent, countryNote: NOTE };
        return json({ data: me });
      }
      if (path === '/sms/me' && method === 'PUT') {
        me = { smsPhone: '+96891234567', smsUrgent: body.smsUrgent, countryNote: null };
        return json({ data: me });
      }
      if (path.startsWith('/sms/log/export.xlsx')) {
        return new Response(new Blob(['xlsx']), { status: 200, headers: { 'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'content-disposition': 'attachment; filename="SMS log 11 Dec 2026.xlsx"' } });
      }
      if (path.startsWith('/sms/log')) {
        return json({
          data: [{ id: 'r1', kind: 'BEFORE', beforeMinutes: 120, dueDay: '2026-12-12', phone: '+968 ••••4567', userId: 'u1', userName: 'Sara Ali', taskId: 't1', taskKey: 'RIG-7', taskTitle: 'Pump check', text: 'Acme: ACME-7 Pump check is due in 2 h. https://task.example.com/tasks/t1', status: 'FAILED', reason: 'The phone refused it.', attempts: 4, createdAt: '2026-12-11T08:00:00Z', nextAttemptAt: null, acceptedAt: null, deliveredAt: null, failedAt: '2026-12-11T08:40:00Z', cancelledAt: null }],
          meta: { total: 1, page: 1, pageSize: 50 },
        });
      }
      if (path === '/sms/users/u9') return json({ data: { smsPhone: '+12025550123', smsUrgent: true, countryNote: ADMIN_NOTE } });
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
    // 12 Dec 2026: the server's words — to the administrator's own number it says so.
    expect(await screen.findByText('Test sent to your own number (+968 ••••4567). Check your phone.')).toBeInTheDocument();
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

describe('System Settings → SMS → Allowed countries', () => {
  it('shows Oman ticked, with every country of the number picker and its calling code', async () => {
    wrap(<SmsSettingsPage />);
    const group = await screen.findByRole('group', { name: 'Send SMS only to these countries' });
    expect(group).toBeInTheDocument();
    expect(await screen.findByRole('checkbox', { name: 'Oman +968' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'United Arab Emirates +971' })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'United States, Canada and other +1 countries (Caribbean) +1' })).not.toBeChecked();
    expect(screen.getAllByRole('checkbox', { name: / \+\d+$/ })).toHaveLength(30);
  });

  it('an empty list isn’t saved: “Pick at least one country.”', async () => {
    wrap(<SmsSettingsPage />);
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Oman +968' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save countries' }));
    expect(await screen.findByText('Pick at least one country.')).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'PUT' && c.path === '/sms/countries')).toBe(false);
  });

  it('saves the countries picked', async () => {
    wrap(<SmsSettingsPage />);
    await screen.findByRole('checkbox', { name: 'Oman +968' });
    await userEvent.click(screen.getByRole('checkbox', { name: 'United Arab Emirates +971' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save countries' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT' && c.path === '/sms/countries')?.body).toEqual({ countries: ['OM', 'AE'] }));
    expect(await screen.findByText('Saved.', { selector: '[data-sms-countries] *' })).toBeInTheDocument();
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
    expect(SMS_STATUS_WORDS.BLOCKED).toBe('Not sent');
  });

  it('keeps every SMS and shows the exact text sent (owner, 12 Dec 2026)', async () => {
    wrap(<SmsLogPage />);
    const text = await screen.findByText('Acme: ACME-7 Pump check is due in 2 h. https://task.example.com/tasks/t1');
    expect(text).toHaveAttribute('dir', 'auto');
    expect(screen.getByText(/Every SMS ever sent/)).toBeInTheDocument();
    expect(screen.queryByText(/90 days/)).not.toBeInTheDocument();
    // No date range unless one is chosen.
    expect(calls.find((c) => c.path.startsWith('/sms/log'))?.path).toBe('/sms/log');
  });

  it('Export to Excel downloads the log with the current filters, under the server’s file name', async () => {
    const user = userEvent.setup();
    wrap(<SmsLogPage />);
    await screen.findByText('Pump check');
    await user.selectOptions(screen.getByLabelText('Status'), 'FAILED');
    await user.click(screen.getByRole('button', { name: 'Export to Excel' }));
    await waitFor(() => expect(downloads.calls).toEqual(['SMS log 11 Dec 2026.xlsx']));
    expect(calls.find((c) => c.path.startsWith('/sms/log/export.xlsx'))?.path).toBe('/sms/log/export.xlsx?status=FAILED');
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

  it('a number whose country isn’t allowed is saved, with a note to ask an administrator', async () => {
    wrap(<SmsSettings />);
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: 'Country' }), '971');
    await userEvent.type(screen.getByLabelText('Mobile number'), '50 123 4567');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT' && c.path === '/sms/me')?.body).toEqual({ smsPhone: '50 123 4567', smsUrgent: false, dial: '971' }));
    expect(await screen.findByText(NOTE)).toBeInTheDocument();
  });

  it('shows the note for a saved number of a country that isn’t allowed', async () => {
    me = { smsPhone: '+447700900123', smsUrgent: true, countryNote: NOTE };
    wrap(<SmsSettings />);
    expect(await screen.findByText(NOTE)).toBeInTheDocument();
  });

  it('Edit user shows the administrator’s note for someone’s number of a country that isn’t allowed', async () => {
    wrap(<PersonSmsSettings userId="u9" name="Sara" />);
    expect(await screen.findByText(ADMIN_NOTE)).toBeInTheDocument();
  });
});

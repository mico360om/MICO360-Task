import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { SmsSettingsPage, healthLine, hoursText, parseHours } from './SmsSettingsPage';
import { SmsLogPage, smsFollowUpWords, smsKindWords, SMS_STATUS_WORDS } from './SmsLogPage';
import { PersonSmsSettings, SmsSettings } from '../components/settings/SmsSettings';
import { useAuthStore } from '../stores/auth-store';
import type { SmsGatewayItem, SmsGatewayView } from '../api/sms';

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
let gateways: SmsGatewayItem[];
let kinds: { meeting: boolean; signIn: boolean; approval: boolean; urgentOverdue: boolean; system: boolean; approvalHours: number };

const NOTE = 'SMS is only sent to numbers in: Oman. Ask an administrator to add your country.';
const ADMIN_NOTE = 'SMS is only sent to numbers in: Oman. To text this person, add their country in System Settings → SMS → Allowed countries.';
const gw = (id: string, name: string, isDefault = false, over: Partial<SmsGatewayItem> = {}): SmsGatewayItem => ({ ...baseView(), id, name, order: 0, isDefault, active: true, health: null, ...over });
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
  kinds = { meeting: false, signIn: true, approval: false, urgentOverdue: false, system: false, approvalHours: 24 };
  gateways = [gw('main', 'Office phone', true)];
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
      if (path === '/sms/health' && method === 'GET') return json({ data: { gateways: [{ id: 'main', name: 'Office phone', isDefault: true, usable: true, online: false, since: '2026-12-11T06:42:00Z', lastSeen: '2026-12-11T06:10:00Z', reason: 'Couldn’t reach the gateway (ECONNREFUSED).', checkedAt: '2026-12-11T06:45:00Z' }], main: { online: false, since: '2026-12-11T06:42:00Z', lastSeen: '2026-12-11T06:10:00Z', reason: 'Couldn’t reach the gateway (ECONNREFUSED).', checkedAt: '2026-12-11T06:45:00Z' }, stuck: 2, checkedAt: '2026-12-11T06:45:00Z' } });
      if (path === '/sms/health/check') {
        const on = { online: true, since: '2026-12-11T07:00:00Z', lastSeen: new Date(Date.now() - 3 * 60_000).toISOString(), reason: null, checkedAt: '2026-12-11T07:00:00Z' };
        return json({ data: { gateways: [{ id: 'main', name: 'Office phone', isDefault: true, usable: true, ...on }], main: on, stuck: 0, checkedAt: '2026-12-11T07:00:00Z' } });
      }
      if (path === '/sms/gateways' && method === 'GET') return json({ data: gateways });
      if (path === '/sms/gateways' && method === 'POST') {
        const g = gw(`g${gateways.length + 1}`, body.name, false, { username: body.username, serverUrl: body.serverUrl });
        gateways = [...gateways, g];
        return json({ data: g });
      }
      const m = /^\/sms\/gateways\/([^/]+)(?:\/(\w+))?$/.exec(path);
      if (m) {
        const [, id, action] = m;
        const g = gateways.find((x) => x.id === id)!;
        if (!action && method === 'PUT') {
          Object.assign(g, { name: body.name ?? g.name, username: body.username ?? g.username, tested: false });
          return json({ data: g, meta: { changed: ['name'], turnedOff: false } });
        }
        if (!action && method === 'DELETE') gateways = gateways.filter((x) => x.id !== id);
        if (action === 'active') g.active = body.active;
        if (action === 'default') gateways = [{ ...g, isDefault: true }, ...gateways.filter((x) => x.id !== id).map((x) => ({ ...x, isDefault: false }))];
        if (action === 'move') {
          const i = gateways.indexOf(g);
          const j = body.direction === 'up' ? i - 1 : i + 1;
          [gateways[i], gateways[j]] = [gateways[j]!, gateways[i]!];
        }
        if (action === 'test') {
          Object.assign(g, { tested: true, testedAt: '2026-12-11T08:00:00Z', testedTo: '+968 ••••4567' });
          if (g.isDefault) view = { ...view, tested: true };
          return json({ data: { ok: true, reason: null, to: '+968 ••••4567', id: 't1', ownNumber: true, message: 'Test sent to your own number (+968 ••••4567). Check your phone.', gateways } });
        }
        return json({ data: gateways, meta: { turnedOff: false } });
      }
      if (path === '/sms/reminders') return json({ data: method === 'PUT' ? body : { beforeMinutes: [1440, 120], overdueAt: '09:00', overdueMax: 7 } });
      if (path === '/sms/kinds') {
        if (method === 'PUT') kinds = body;
        return json({ data: kinds });
      }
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
        me = { smsPhone: body.smsPhone === null && body.kinds ? me.smsPhone : '+96891234567', smsUrgent: body.smsUrgent, countryNote: null, ...(body.kinds ? { kinds: body.kinds } : {}) } as typeof me;
        return json({ data: me });
      }
      if (path.startsWith('/sms/usage')) {
        const month = new URLSearchParams(path.split('?')[1] ?? '').get('month') ?? '2026-12';
        const c = (accepted: number, delivered = 0, failed = 0, blocked = 0) => ({ accepted, delivered, failed, blocked });
        return json({
          data: {
            totals: { today: c(3, 2, 1, 0), thisMonth: c(42, 40, 1, 1), lastMonth: c(17, 17) },
            month,
            byDay: [{ day: `${month}-01`, ...c(5, 5) }, { day: `${month}-02`, ...c(0) }],
            byPerson: [{ key: 'u1', name: 'Sara Ali', ...c(30, 29, 1) }],
            byProject: [{ key: 'p1', name: 'Contoso tower', ...c(40, 39, 1) }],
          },
        });
      }
      if (path.startsWith('/sms/log/export.xlsx')) {
        return new Response(new Blob(['xlsx']), { status: 200, headers: { 'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'content-disposition': 'attachment; filename="SMS log 11 Dec 2026.xlsx"' } });
      }
      if (path.startsWith('/sms/log')) {
        return json({
          data: [{ id: 'r1', kind: 'BEFORE', beforeMinutes: 120, dueDay: '2026-12-12', phone: '+968 ••••4567', userId: 'u1', userName: 'Sara Ali', taskId: 't1', taskKey: 'RIG-7', taskTitle: 'Pump check', text: 'Acme: ACME-7 Pump check is due in 2 h. https://task.example.com/tasks/t1', status: 'FAILED', reason: 'The phone refused it.', gateway: 'g2', gatewayName: 'Site phone', notDeliveredAt: '2026-12-11T08:40:00Z', managersTold: 1, emailSentAt: '2026-12-11T08:40:00Z', attempts: 4, createdAt: '2026-12-11T08:00:00Z', nextAttemptAt: null, acceptedAt: null, deliveredAt: null, failedAt: '2026-12-11T08:40:00Z', cancelledAt: null }],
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
  it('the on switch waits for a passed test through the Default gateway', async () => {
    const user = userEvent.setup();
    wrap(<SmsSettingsPage />);
    const toggle = await screen.findByRole('switch', { name: 'SMS alerts' });
    expect(toggle).toBeDisabled();
    expect(screen.getByText(/Send a test SMS through the Default gateway first/)).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Test SMS' }));
    await user.type(screen.getByLabelText('Mobile number for the test through Office phone'), '9123 4567');
    await user.click(screen.getByRole('button', { name: 'Send test SMS' }));
    expect(await screen.findByText('Test sent to your own number (+968 ••••4567). Check your phone.')).toBeInTheDocument();
    expect(calls.find((c) => c.path === '/sms/gateways/main/test')?.body).toEqual({ phone: '9123 4567', dial: '968' });
    await waitFor(() => expect(screen.getByRole('switch', { name: 'SMS alerts' })).toBeEnabled());
    await user.click(screen.getByRole('switch', { name: 'SMS alerts' }));
    expect(await screen.findByRole('heading', { name: 'SMS alerts are on' })).toBeInTheDocument();
  });

  it('a test to a wrong number is stopped before it is sent', async () => {
    const user = userEvent.setup();
    wrap(<SmsSettingsPage />);
    await user.click(await screen.findByRole('button', { name: 'Test SMS' }));
    await user.type(screen.getByLabelText('Mobile number for the test through Office phone'), '2412 3456');
    await user.click(screen.getByRole('button', { name: 'Send test SMS' }));
    expect(await screen.findByText('An Oman mobile number has 8 digits and starts with 7 or 9.')).toBeInTheDocument();
    expect(calls.some((c) => c.path.endsWith('/test'))).toBe(false);
  });

  it('reminder times read and write as hours', () => {
    expect(hoursText([1440, 120, 30])).toBe('24, 2, 0.5');
    expect(parseHours('2, 24')).toEqual([1440, 120]);
    expect(parseHours('soon')).toBeNull();
  });
});

describe('System Settings → SMS → Phone status (12 Dec 2026)', () => {
  it('says whether the phone is online, in plain words', () => {
    const now = new Date('2026-12-11T07:00:00Z');
    expect(healthLine({ online: true, since: null, lastSeen: '2026-12-11T06:57:00Z', reason: null, checkedAt: null }, 'Asia/Muscat', now)).toBe('Phone online · last seen 3 min ago');
    expect(healthLine({ online: true, since: null, lastSeen: '2026-12-11T06:59:40Z', reason: null, checkedAt: null }, 'Asia/Muscat', now)).toBe('Phone online · last seen just now');
    expect(healthLine({ online: false, since: '2026-12-11T06:42:00Z', lastSeen: null, reason: 'Couldn’t reach the gateway (ECONNREFUSED).', checkedAt: null }, 'Asia/Muscat', now)).toBe('Phone offline since 10:42 — Couldn’t reach the gateway (ECONNREFUSED).');
    expect(healthLine({ online: null, since: null, lastSeen: null, reason: null, checkedAt: null }, 'Asia/Muscat', now)).toBe('Not checked yet.');
  });

  it('shows the status and the stuck-message warning; Check now asks again', async () => {
    wrap(<SmsSettingsPage />);
    expect(await screen.findByText(/^Office phone offline since .* — Couldn’t reach the gateway \(ECONNREFUSED\)\.$/)).toBeInTheDocument();
    expect(screen.getByText('2 messages were accepted by the gateway but the phone hasn’t sent them for over 15 minutes.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Check now' }));
    expect(await screen.findByText('Office phone online · last seen 3 min ago')).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'POST' && c.path === '/sms/health/check')).toBe(true);
  });
});

describe('System Settings → SMS → Gateways (owner, 12 Dec 2026)', () => {
  it('lists each gateway with its status and Default badge; the Default can’t be switched off or deleted', async () => {
    gateways = [gw('main', 'Office phone', true, { health: { id: 'main', name: 'Office phone', isDefault: true, usable: true, online: true, since: null, lastSeen: null, reason: null, checkedAt: null } }), gw('g2', 'Site phone', false, { tested: true })];
    wrap(<SmsSettingsPage />);
    const office = await screen.findByText('Office phone', { selector: 'span' });
    const officeRow = office.closest('li')!;
    expect(within(officeRow).getByText('Default')).toBeInTheDocument();
    expect(within(officeRow).getByText('Online')).toBeInTheDocument();
    expect(within(officeRow).getByRole('switch', { name: 'Use Office phone' })).toBeDisabled();
    expect(within(officeRow).queryByRole('button', { name: 'Delete' })).toBeNull();
    const siteRow = screen.getByText('Site phone', { selector: 'span' }).closest('li')!;
    expect(within(siteRow).getByRole('switch', { name: 'Use Site phone' })).toBeEnabled();
  });

  it('add a gateway in a dialog (name and details); untested at first', async () => {
    const user = userEvent.setup();
    wrap(<SmsSettingsPage />);
    await user.click(await screen.findByRole('button', { name: 'Add gateway' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add gateway' });
    await user.type(within(dialog).getByLabelText('Name'), 'Site phone');
    await user.type(within(dialog).getByLabelText('Username'), 'SITE');
    await user.type(within(dialog).getByLabelText('Password'), 'pw');
    await user.click(within(dialog).getByRole('button', { name: 'Add gateway' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'POST' && c.path === '/sms/gateways')?.body).toMatchObject({ name: 'Site phone', username: 'SITE', password: 'pw' }));
    expect(await screen.findByText('Site phone', { selector: 'span' })).toBeInTheDocument();
    expect(screen.getByText('Not tested')).toBeInTheDocument();
  });

  it('make default, move, switch off and delete (asked first)', async () => {
    const user = userEvent.setup();
    gateways = [gw('main', 'Office phone', true), gw('g2', 'Site phone', false, { tested: true }), gw('g3', 'Spare phone', false, { tested: true })];
    wrap(<SmsSettingsPage />);
    await user.click(await screen.findByRole('button', { name: 'Move Spare phone up' }));
    await waitFor(() => expect(calls.some((c) => c.path === '/sms/gateways/g3/move')).toBe(true));
    await user.click(screen.getByRole('switch', { name: 'Use Site phone' }));
    await waitFor(() => expect(calls.find((c) => c.path === '/sms/gateways/g2/active')?.body).toEqual({ active: false }));
    const site = screen.getByText('Site phone', { selector: 'span' }).closest('li')!;
    await user.click(within(site).getByRole('button', { name: 'Make default' }));
    expect(await screen.findByText('‘Site phone’ is the Default now.')).toBeInTheDocument();
    const spare = screen.getByText('Spare phone', { selector: 'span' }).closest('li')!;
    await user.click(within(spare).getByRole('button', { name: 'Delete' }));
    await user.click(await screen.findByRole('button', { name: 'Delete gateway' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'DELETE' && c.path === '/sms/gateways/g3')).toBe(true));
  });

  it('Add is disabled at 5 gateways', async () => {
    gateways = ['a', 'b', 'c', 'd', 'e'].map((id, i) => gw(id, `Phone ${id}`, i === 0));
    wrap(<SmsSettingsPage />);
    await screen.findByText('Phone a', { selector: 'span' });
    expect(screen.getByRole('button', { name: 'Add gateway' })).toBeDisabled();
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
    // 12 Dec 2026: what was done about it.
    expect(screen.getByText('Manager told · Email sent')).toBeInTheDocument();
    expect(await screen.findByText('Via Site phone')).toBeInTheDocument();
    expect(smsFollowUpWords({ notDeliveredAt: 'x', managersTold: 0, emailSentAt: null })).toBe('No manager to tell · No email');
    expect(smsFollowUpWords({ notDeliveredAt: 'x', managersTold: 3, emailSentAt: null })).toBe('Managers told · No email');
    expect(smsFollowUpWords({ notDeliveredAt: null, managersTold: null, emailSentAt: null })).toBeNull();
    expect(smsKindWords({ kind: 'BECAME', beforeMinutes: null })).toBe('Became Super Urgent');
    expect(SMS_STATUS_WORDS.BLOCKED).toBe('Not sent');
  });

  it('Usage: today, this month and last month; a chosen month by day, person and project (12 Dec 2026)', async () => {
    wrap(<SmsLogPage />);
    const usage = await screen.findByRole('region', { name: 'SMS usage' });
    expect(await within(usage).findByText('42')).toBeInTheDocument();
    expect(within(usage).getByText('40 delivered · 1 failed · 1 not sent')).toBeInTheDocument();
    expect(within(usage).getByText('Sara Ali')).toBeInTheDocument();
    expect(within(usage).getByText('Contoso tower')).toBeInTheDocument();
    fireEvent.change(within(usage).getByLabelText('Month'), { target: { value: '2026-11' } });
    await waitFor(() => expect(calls.some((c) => c.path === '/sms/usage?month=2026-11')).toBe(true));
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

describe('More SMS (12 Dec 2026)', () => {
  it('System Settings → SMS lists what sends an SMS, each with one line; switching one on saves it', async () => {
    wrap(<SmsSettingsPage />);
    const card = await screen.findByRole('region', { name: 'What sends an SMS' });
    await within(card).findByRole('switch', { name: 'Meeting starting soon' });
    for (const name of ['Meeting starting soon', 'Sign-in code', 'Approval waiting too long', 'Urgent task overdue', 'System alerts']) expect(within(card).getByRole('switch', { name })).toBeInTheDocument();
    expect(within(card).getByRole('switch', { name: 'Sign-in code' })).toHaveAttribute('aria-checked', 'true');
    expect(within(card).getByRole('switch', { name: 'Meeting starting soon' })).toHaveAttribute('aria-checked', 'false');
    expect(within(card).getByText('For the site being completely down, use an outside uptime monitor.')).toBeInTheDocument();
    await userEvent.click(within(card).getByRole('switch', { name: 'Meeting starting soon' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT' && c.path === '/sms/kinds' && (c.body as { meeting: boolean }).meeting === true)).toBe(true));
    await userEvent.selectOptions(within(card).getByRole('combobox'), '8');
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT' && c.path === '/sms/kinds' && (c.body as { approvalHours: number }).approvalHours === 8)).toBe(true));
  });

  it('a person turns a kind off for themselves; system alerts show for admins only', async () => {
    me = { smsPhone: '+96891234567', smsUrgent: true, countryNote: null };
    wrap(<SmsSettings />);
    const meeting = await screen.findByRole('switch', { name: 'Meeting starting soon' });
    expect(meeting).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('switch', { name: 'System alerts' })).toBeInTheDocument();
    await userEvent.click(meeting);
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT' && c.path === '/sms/me' && (c.body as { kinds?: { smsMeeting: boolean } }).kinds?.smsMeeting === false)).toBe(true));
  });

  it('an employee doesn’t see the system alerts switch', async () => {
    useAuthStore.setState({ user: { id: 'e', email: 'e@x', username: 'e', roles: ['EMPLOYEE'] }, isAuthenticated: true, accessToken: 'at', refreshToken: 'rt' });
    me = { smsPhone: '+96891234567', smsUrgent: true, countryNote: null };
    wrap(<SmsSettings />);
    await screen.findByRole('switch', { name: 'Meeting starting soon' });
    expect(screen.queryByRole('switch', { name: 'System alerts' })).toBeNull();
  });
});

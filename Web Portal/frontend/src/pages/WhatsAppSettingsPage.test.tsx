import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { WhatsAppSettingsPage, WA_TEMPLATE_ROWS, whyNotOn } from './WhatsAppSettingsPage';
import { SmsLogPage, smsChannelWords } from './SmsLogPage';
import { SmsSettings, PersonSmsSettings, urgentChoiceOf } from '../components/settings/SmsSettings';
import { whatsappChip } from '../lib/whatsapp-status';
import { useAuthStore } from '../stores/auth-store';
import type { WhatsAppView } from '../api/whatsapp';
import type { SmsPersonSettings } from '../api/sms';

vi.mock('../lib/download', async (importOriginal) => {
  const real = await importOriginal<typeof import('../lib/download')>();
  return { ...real, downloadBlob: () => undefined };
});

// WhatsApp notifications (15 Dec 2026): System Settings → WhatsApp, a person's urgent-alert channel and the SMS log.
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const TOKEN = 'EAAG-secret-token-123';
const SECRET = 'app-secret-456';
let view: WhatsAppView;
let me: SmsPersonSettings;
let calls: { method: string; path: string; body: unknown }[];
let testAnswer: { ok: boolean; reason: string | null; to: string | null; message: string | null };

const baseView = (): WhatsAppView => ({
  configured: false,
  phoneNumberId: '',
  businessAccountId: '',
  tokenSaved: false,
  appSecretSaved: false,
  verifyToken: null,
  webhookUrl: 'https://task.example.com/api/v1/whatsapp/webhook',
  enabled: false,
  tested: false,
  testedAt: null,
  testedTo: null,
  templates: {
    superUrgent: { name: 'mico360_super_urgent', language: 'en' },
    meeting: { name: 'mico360_meeting_soon', language: 'en' },
    approval: { name: 'mico360_approval_waiting', language: 'en' },
    urgentOverdue: { name: 'mico360_urgent_overdue', language: 'en' },
    system: { name: 'mico360_system_alert', language: 'en' },
    signIn: { name: '', language: 'en' },
    test: { name: 'hello_world', language: 'en_US' },
  },
  kinds: { superUrgent: true, meeting: false, approval: false, urgentOverdue: false, system: false, signIn: true },
  status: 'NOT_SET_UP',
  lastOkAt: null,
  lastError: null,
  lastErrorAt: null,
  problem: null,
});

beforeEach(() => {
  view = baseView();
  me = { smsPhone: '+96891234567', smsUrgent: true, urgentChannel: 'SMS', whatsappFallback: true, whatsappAvailable: true };
  calls = [];
  testAnswer = { ok: true, reason: null, to: '+968 ••••4567', message: 'Test sent to your own number (+968 ••••4567). Check WhatsApp.' };
  useAuthStore.setState({ user: { id: 'admin', email: 'a@x', username: 'admin', roles: ['ADMIN'] }, isAuthenticated: true, accessToken: 'at', refreshToken: 'rt' });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      const u = new URL(String(input), 'http://x');
      const path = u.pathname.replace(/^\/api\/v1/, '') + u.search;
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      calls.push({ method, path, body });
      if (path === '/whatsapp/config' && method === 'GET') return json({ data: view });
      if (path === '/whatsapp/config' && method === 'PUT') {
        view = {
          ...view,
          phoneNumberId: body.phoneNumberId,
          businessAccountId: body.businessAccountId,
          configured: true,
          tokenSaved: view.tokenSaved || Boolean(body.token),
          appSecretSaved: body.appSecret === null ? false : view.appSecretSaved || Boolean(body.appSecret),
          verifyToken: 'verify-abc',
          enabled: false,
          tested: false,
          status: 'OFF',
        };
        return json({ data: view, meta: { changed: ['phoneNumberId'], turnedOff: false } });
      }
      if (path === '/whatsapp/config/test') {
        if (testAnswer.ok) view = { ...view, tested: true, testedAt: '2026-12-15T08:00:00Z', testedTo: '+968 ••••4567' };
        return json({ data: { ...testAnswer, view } });
      }
      if (path === '/whatsapp/config/enabled') {
        view = { ...view, enabled: body.enabled, status: body.enabled ? 'WORKING' : 'OFF' };
        return json({ data: view });
      }
      if (path === '/whatsapp/templates') {
        view = { ...view, templates: body };
        return json({ data: view });
      }
      if (path === '/whatsapp/kinds') {
        view = { ...view, kinds: body };
        return json({ data: view });
      }
      if (path === '/whatsapp/usage') {
        const c = (accepted: number, delivered = 0, failed = 0, blocked = 0) => ({ accepted, delivered, failed, blocked });
        return json({ data: { today: c(2, 2), thisMonth: c(31, 29, 1, 1), lastMonth: c(9, 9) } });
      }
      if (path === '/sms/me' && method === 'GET') return json({ data: me });
      if (path === '/sms/me' && method === 'PUT') {
        me = { ...me, smsUrgent: body.smsUrgent, urgentChannel: body.urgentChannel ?? me.urgentChannel, whatsappFallback: body.whatsappFallback ?? me.whatsappFallback };
        return json({ data: me });
      }
      if (path === '/sms/users/u9') return json({ data: { smsPhone: '+96891234567', smsUrgent: true, urgentChannel: 'WHATSAPP', whatsappAvailable: true } });
      if (path.startsWith('/sms/log')) {
        const row = (id: string, channel: 'SMS' | 'WHATSAPP' | null, text: string) => ({ id, channel, kind: 'ASSIGNED', beforeMinutes: null, dueDay: null, phone: '+968 ••••4567', userId: 'u1', userName: 'Northwind Admin', taskId: null, taskKey: null, taskTitle: null, text, status: 'SENT', reason: null, attempts: 1, createdAt: '2026-12-15T08:00:00Z', nextAttemptAt: null, acceptedAt: '2026-12-15T08:00:05Z', deliveredAt: null, failedAt: null, cancelledAt: null });
        return json({ data: [row('r1', 'WHATSAPP', 'Fabrikam pump check is Super Urgent.'), row('r2', 'SMS', 'Contoso tower check is Super Urgent.')], meta: { total: 2, page: 1, pageSize: 50 } });
      }
      if (path.startsWith('/sms/gateways')) return json({ data: [] });
      if (path === '/users/directory') return json({ data: [] });
      if (path.startsWith('/sms/usage')) return json({ data: null });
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

describe('System Settings → WhatsApp', () => {
  it('the status chip in plain words', () => {
    expect(whatsappChip({ status: 'NOT_SET_UP' })).toEqual({ text: 'Not set up', tone: 'warning' });
    expect(whatsappChip({ status: 'OFF' })).toEqual({ text: 'Off', tone: 'neutral' });
    expect(whatsappChip({ status: 'WORKING' })).toEqual({ text: 'Working', tone: 'success' });
    expect(whatsappChip({ status: 'ERROR' })).toEqual({ text: 'Last error', tone: 'danger' });
    expect(whatsappChip(undefined)).toBeNull();
    expect(whatsappChip([])).toBeNull();
    expect(whyNotOn({ configured: false, tested: false })).toBe('Save the details first.');
    expect(whyNotOn({ configured: true, tested: false })).toMatch(/Send a test message first/);
    expect(whyNotOn({ configured: true, tested: true })).toBeNull();
  });

  it('shows every card, the Meta steps, the suggested texts and links back', async () => {
    wrap(<WhatsAppSettingsPage />);
    expect(await screen.findByRole('heading', { name: 'WhatsApp alerts are off' })).toBeInTheDocument();
    expect(screen.getByText('Not set up')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'WhatsApp alerts' })).toBeDisabled();
    expect(screen.getByText('Save the details first.')).toBeInTheDocument();
    for (const name of ['Details', 'Test message', 'Templates', 'What sends a WhatsApp message', 'Usage', 'Delivery reports', 'Set up at Meta']) {
      expect(screen.getByRole('heading', { name }), name).toBeInTheDocument();
    }
    expect(screen.getByRole('link', { name: 'System Settings' })).toHaveAttribute('href', '/admin/settings');
    expect(screen.getByRole('link', { name: 'Open SMS log' })).toHaveAttribute('href', '/admin/settings/sms/log');
    expect(screen.getByText(/a phone number used only for this/)).toBeInTheDocument();
    const urgent = document.querySelector('[data-wa-template="superUrgent"]') as HTMLElement;
    expect(within(urgent).getByText('Utility')).toBeInTheDocument();
    expect(within(urgent).getByText(/Open the task: \{\{2\}\}/)).toBeInTheDocument();
    expect(within(document.querySelector('[data-wa-template="signIn"]') as HTMLElement).getByText('Authentication')).toBeInTheDocument();
    expect(screen.getByText('https://task.example.com/api/v1/whatsapp/webhook')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send test message' })).toBeDisabled();
    const usage = screen.getByRole('heading', { name: 'Usage' }).closest('section') as HTMLElement;
    expect(await within(usage).findByText('31')).toBeInTheDocument();
    expect(within(usage).getByText('29 delivered · 1 failed · 1 not sent')).toBeInTheDocument();
    expect(WA_TEMPLATE_ROWS.map((r) => r.key)).toEqual(['superUrgent', 'meeting', 'approval', 'urgentOverdue', 'system', 'signIn', 'test']);
  });

  it('saving the details sends the token once and never shows it back', async () => {
    const user = userEvent.setup();
    const { container } = wrap(<WhatsAppSettingsPage />);
    await user.type(await screen.findByLabelText('Phone number ID'), '1234567890');
    await user.type(screen.getByLabelText('WhatsApp Business account ID'), '9876543210');
    await user.type(screen.getByLabelText('Access token'), TOKEN);
    await user.type(screen.getByLabelText(/App secret/), SECRET);
    await user.click(screen.getByRole('button', { name: 'Save details' }));
    expect(await screen.findByText('Saved. Send a test message with these details.')).toBeInTheDocument();
    expect(calls.find((c) => c.method === 'PUT' && c.path === '/whatsapp/config')?.body).toEqual({ phoneNumberId: '1234567890', businessAccountId: '9876543210', token: TOKEN, appSecret: SECRET });
    expect(screen.getByLabelText('Access token')).toHaveValue('');
    expect(screen.getByLabelText(/App secret/)).toHaveValue('');
    expect(container.innerHTML).not.toContain(TOKEN);
    expect(container.innerHTML).not.toContain(SECRET);
    expect(screen.getAllByText('Saved. Leave it blank to keep it.')).toHaveLength(2);
    expect(screen.getByText('verify-abc')).toBeInTheDocument();
    // Saved again with blanks: the token and secret are left out (kept); Remove sends null.
    await user.click(screen.getByRole('button', { name: 'Remove' }));
    await user.click(screen.getByRole('button', { name: 'Save details' }));
    await waitFor(() => expect(calls.filter((c) => c.method === 'PUT' && c.path === '/whatsapp/config')).toHaveLength(2));
    expect(calls.filter((c) => c.method === 'PUT' && c.path === '/whatsapp/config')[1]!.body).toEqual({ phoneNumberId: '1234567890', businessAccountId: '9876543210', appSecret: null });
  });

  it('the test goes to the admin’s own number; the switch turns on after it went', async () => {
    const user = userEvent.setup();
    view = { ...baseView(), configured: true, tokenSaved: true, phoneNumberId: '1', businessAccountId: '2', status: 'OFF' };
    wrap(<WhatsAppSettingsPage />);
    await user.click(await screen.findByRole('button', { name: 'Send test message' }));
    expect(await screen.findByText('Test sent to your own number (+968 ••••4567). Check WhatsApp.')).toBeInTheDocument();
    expect(calls.find((c) => c.path === '/whatsapp/config/test')?.body).toEqual({});
    await waitFor(() => expect(screen.getByRole('switch', { name: 'WhatsApp alerts' })).toBeEnabled());
    await user.click(screen.getByRole('switch', { name: 'WhatsApp alerts' }));
    expect(await screen.findByRole('heading', { name: 'WhatsApp alerts are on' })).toBeInTheDocument();
    expect(screen.getByText('Working')).toBeInTheDocument();
  });

  it('a failed test says the server’s reason', async () => {
    const user = userEvent.setup();
    view = { ...baseView(), configured: true, tokenSaved: true, status: 'OFF' };
    testAnswer = { ok: false, reason: 'Add your own mobile number in Settings → Notifications first.', to: null, message: null };
    wrap(<WhatsAppSettingsPage />);
    await user.click(await screen.findByRole('button', { name: 'Send test message' }));
    expect(await screen.findByText('The test didn’t go: Add your own mobile number in Settings → Notifications first.')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'WhatsApp alerts' })).toBeDisabled();
  });

  it('shows the last error while on', async () => {
    view = { ...baseView(), configured: true, tested: true, enabled: true, status: 'ERROR', lastError: 'Meta refused the access token.', lastErrorAt: '2026-12-15T07:00:00Z' };
    wrap(<WhatsAppSettingsPage />);
    expect(await screen.findByText('Last error')).toBeInTheDocument();
    expect(screen.getByText(/Meta refused the access token\./)).toBeInTheDocument();
  });

  it('saves the templates and the switch per kind', async () => {
    const user = userEvent.setup();
    wrap(<WhatsAppSettingsPage />);
    const name = await screen.findByLabelText('Sign-in code template name');
    await user.type(name, 'mico360_sign_in_code');
    await user.click(screen.getByRole('button', { name: 'Save templates' }));
    await waitFor(() => expect((calls.find((c) => c.path === '/whatsapp/templates')?.body as Record<string, unknown>)?.signIn).toEqual({ name: 'mico360_sign_in_code', language: 'en' }));
    await user.click(screen.getByRole('switch', { name: 'WhatsApp: Meeting starting soon' }));
    await waitFor(() => expect(calls.find((c) => c.path === '/whatsapp/kinds')?.body).toEqual({ superUrgent: true, meeting: true, approval: false, urgentOverdue: false, system: false, signIn: true }));
  });

  it('a template without a name is stopped before it is saved (the sign-in one may be empty)', async () => {
    const user = userEvent.setup();
    wrap(<WhatsAppSettingsPage />);
    await user.clear(await screen.findByLabelText('Meeting starting soon template name'));
    await user.click(screen.getByRole('button', { name: 'Save templates' }));
    expect(await screen.findByText('Enter the name and language of the “Meeting starting soon” template.')).toBeInTheDocument();
    expect(calls.some((c) => c.path === '/whatsapp/templates')).toBe(false);
  });
});

describe('Settings → Notifications: urgent alerts by SMS or WhatsApp', () => {
  it('while WhatsApp is on: a channel select instead of the SMS switch; WhatsApp shows the SMS fallback tick', async () => {
    const user = userEvent.setup();
    wrap(<SmsSettings />);
    const select = await screen.findByRole('combobox', { name: 'Urgent alerts by' });
    expect(screen.getByRole('heading', { name: /SMS & WhatsApp/ })).toBeInTheDocument();
    expect(screen.queryByRole('switch', { name: 'SMS for Super Urgent tasks' })).toBeNull();
    expect(select).toHaveValue('SMS');
    expect(screen.queryByRole('checkbox', { name: 'If WhatsApp doesn’t work, send an SMS instead' })).toBeNull();
    await user.selectOptions(select, 'WHATSAPP');
    const tick = screen.getByRole('checkbox', { name: 'If WhatsApp doesn’t work, send an SMS instead' });
    expect(tick).toBeChecked();
    await user.click(tick);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT' && c.path === '/sms/me')?.body).toEqual({ smsPhone: '91234567', smsUrgent: true, dial: '968', urgentChannel: 'WHATSAPP', whatsappFallback: false }));
  });

  it('Off saves smsUrgent false (and keeps the channel)', async () => {
    const user = userEvent.setup();
    me = { ...me, urgentChannel: 'BOTH' };
    wrap(<SmsSettings />);
    const select = await screen.findByRole('combobox', { name: 'Urgent alerts by' });
    expect(select).toHaveValue('BOTH');
    await user.selectOptions(select, 'OFF');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT' && c.path === '/sms/me')?.body).toMatchObject({ smsUrgent: false, urgentChannel: 'BOTH' }));
    expect(urgentChoiceOf({ smsUrgent: false, urgentChannel: 'WHATSAPP' })).toBe('OFF');
    expect(urgentChoiceOf({ smsUrgent: true })).toBe('SMS');
  });

  it('while WhatsApp is off the card is exactly as before', async () => {
    me = { smsPhone: '+96891234567', smsUrgent: true, whatsappAvailable: false };
    wrap(<SmsSettings />);
    expect(await screen.findByRole('switch', { name: 'SMS for Super Urgent tasks' })).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Urgent alerts by' })).toBeNull();
    expect(screen.getByRole('heading', { name: /^SMS/ }).textContent).not.toMatch(/WhatsApp/);
  });

  it('the Edit user form stays SMS-only', async () => {
    wrap(<PersonSmsSettings userId="u9" name="Northwind Admin" />);
    expect(await screen.findByRole('switch', { name: 'SMS for Super Urgent tasks' })).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Urgent alerts by' })).toBeNull();
  });
});

describe('SMS log: Channel', () => {
  it('shows each message’s channel and filters by it (list and export)', async () => {
    const user = userEvent.setup();
    wrap(<SmsLogPage />);
    await screen.findByText('Fabrikam pump check is Super Urgent.');
    expect(screen.getByRole('columnheader', { name: 'Channel' })).toBeInTheDocument();
    expect(document.querySelector('[data-sms-channel="WHATSAPP"]')).toHaveTextContent('WhatsApp');
    expect(document.querySelector('[data-sms-channel="SMS"]')).toHaveTextContent('SMS');
    expect(smsChannelWords({ channel: null })).toBe('—');
    await user.selectOptions(screen.getByLabelText('Channel'), 'WHATSAPP');
    await waitFor(() => expect(calls.some((c) => c.path === '/sms/log?channel=WHATSAPP')).toBe(true));
    await user.click(screen.getByRole('button', { name: 'Export to Excel' }));
    await waitFor(() => expect(calls.some((c) => c.path === '/sms/log/export.xlsx?channel=WHATSAPP')).toBe(true));
  });
});

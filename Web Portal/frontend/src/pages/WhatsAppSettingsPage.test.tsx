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
import type { WaCheck, WaMetaTemplate, WhatsAppView } from '../api/whatsapp';
import type { SmsPersonSettings } from '../api/sms';

vi.mock('../lib/download', async (importOriginal) => {
  const real = await importOriginal<typeof import('../lib/download')>();
  return { ...real, downloadBlob: () => undefined };
});

// WhatsApp notifications (15 Dec 2026): System Settings → WhatsApp, a person's urgent-alert channel and the SMS log.
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const TOKEN = 'EAAG-secret-token-123';
const SECRET = 'appsecret456abcdef';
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
    rule: { name: 'mico360_rule_message', language: 'en' },
    test: { name: 'hello_world', language: 'en_US' },
  },
  kinds: { superUrgent: true, meeting: false, approval: false, urgentOverdue: false, system: false, signIn: true, rule: false },
  status: 'NOT_SET_UP',
  lastOkAt: null,
  lastError: null,
  lastErrorAt: null,
  problem: null,
  check: null,
  lastTest: null,
});
const okCheck = (templates: WaMetaTemplate[] = []): WaCheck => ({ ok: true, at: '2026-12-16T08:00:00Z', displayPhoneNumber: '+968 9123 4567', verifiedName: 'Contoso Projects', qualityRating: 'GREEN', templates, templatesReason: null, reason: null });
let checkAnswer: WaCheck;

beforeEach(() => {
  view = baseView();
  checkAnswer = okCheck();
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
      if (path === '/whatsapp/config/check') {
        view = { ...view, check: checkAnswer };
        return json({ data: { check: checkAnswer, view } });
      }
      if (path === '/whatsapp/recent') {
        return json({
          data: {
            messages: [
              { id: 'm1', kind: 'BECAME', template: 'superUrgent', status: 'FAILED', reason: 'WhatsApp failed (This number can’t get WhatsApp messages (it isn’t on WhatsApp, or the app is too old).) — sent by SMS instead.', phone: '+968 ••••4567', userId: 'u1', userName: 'Mariam Contoso', taskId: null, at: '2026-12-16T07:00:00Z' },
              { id: 'm2', kind: 'TEST', template: 'test', status: 'SENT', reason: null, phone: '+968 ••••4567', userId: null, userName: null, taskId: null, at: '2026-12-16T06:00:00Z' },
            ],
            templates: { superUrgent: null, meeting: null, approval: null, urgentOverdue: null, system: null, signIn: null, test: null },
          },
        });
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
        return json({ data: { today: c(2, 2), thisMonth: c(31, 29, 1, 1), lastMonth: c(9, 9), last30Days: { ...c(40, 37, 3), fallback: 2 } } });
      }
      if (path === '/sms/me' && method === 'GET') return json({ data: me });
      if (path === '/sms/me' && method === 'PUT') {
        me = { ...me, smsPhone: body.smsPhone ?? me.smsPhone, smsUrgent: body.smsUrgent, urgentChannel: body.urgentChannel ?? me.urgentChannel, whatsappFallback: body.whatsappFallback ?? me.whatsappFallback };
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
    expect(whyNotOn({ configured: false, tested: false })).toMatch(/Save the details first/);
    expect(whyNotOn({ configured: true, tested: false })).toMatch(/Send a test message first/);
    expect(whyNotOn({ configured: true, tested: true })).toBeNull();
  });

  it('not set up: the status header with the next thing, the guide at step 1 and the step list', async () => {
    const user = userEvent.setup();
    wrap(<WhatsAppSettingsPage />);
    expect(await screen.findByRole('heading', { name: 'WhatsApp isn’t set up yet' })).toBeInTheDocument();
    expect(document.querySelector('[data-wa-status]')).toHaveAttribute('data-wa-status', 'NOT_SET_UP');
    expect(document.querySelector('[data-wa-next]')).toHaveTextContent(/Step 1/);
    expect(screen.getByRole('switch', { name: 'WhatsApp alerts' })).toBeDisabled();
    expect(screen.getByRole('link', { name: 'System Settings' })).toHaveAttribute('href', '/admin/settings');
    expect(screen.getByRole('link', { name: 'Messages log' })).toHaveAttribute('href', '/admin/settings/sms/log?channel=WHATSAPP');
    const steps = [...document.querySelectorAll('[data-wa-step]')].map((s) => s.getAttribute('data-wa-step'));
    expect(steps).toEqual(['meta', 'app', 'details', 'test', 'templates', 'reports', 'on']);
    expect(screen.getByText('0 of 6 done')).toBeInTheDocument();
    // Step 1 is open; step 3 opens with a click.
    expect(screen.getByRole('button', { name: /Step 1: Meta business account/ })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('link', { name: /business\.facebook\.com/ })).toHaveAttribute('target', '_blank');
    await user.click(screen.getByRole('button', { name: /Step 3:/ }));
    expect(screen.getByLabelText('Phone number ID')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Check connection' })).toBeDisabled();
    // Usage and recent messages wait until the details are saved.
    expect(screen.queryByRole('heading', { name: 'Usage' })).toBeNull();
    expect(screen.getByRole('heading', { name: 'Message kinds' })).toBeInTheDocument();
    expect(WA_TEMPLATE_ROWS.map((r) => r.key)).toEqual(['superUrgent', 'meeting', 'approval', 'urgentOverdue', 'system', 'rule', 'signIn', 'test']);
  });

  it('“Go to step” opens the step to do next', async () => {
    const user = userEvent.setup();
    view = { ...baseView(), configured: true, tokenSaved: true, phoneNumberId: '1098765432', businessAccountId: '2098765432', status: 'OFF' };
    Element.prototype.scrollIntoView = vi.fn();
    wrap(<WhatsAppSettingsPage />);
    await user.click(await screen.findByRole('button', { name: 'Go to step 3' }));
    expect(screen.getByRole('button', { name: /Step 3:/ })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: /Step 3:/ })).toHaveFocus();
  });

  it('details are checked in plain words before saving; “Where do I find this?” explains each one', async () => {
    const user = userEvent.setup();
    wrap(<WhatsAppSettingsPage />);
    await user.click(await screen.findByRole('button', { name: /Step 3:/ }));
    await user.type(screen.getByLabelText('Phone number ID'), '12ab');
    await user.click(screen.getByRole('button', { name: /Save details/ }));
    expect(await screen.findByText(/only digits, like 106540352242922/)).toBeInTheDocument();
    expect(screen.getByText('Paste the access token from Meta.')).toBeInTheDocument();
    expect(screen.getByLabelText('Phone number ID')).toHaveAttribute('aria-invalid', 'true');
    expect(calls.some((c) => c.method === 'PUT' && c.path === '/whatsapp/config')).toBe(false);
    const help = screen.getAllByRole('button', { name: 'Where do I find this?' });
    expect(help).toHaveLength(3);
    await user.click(help[0]!);
    expect(help[0]).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText(/not the phone number itself/)).toBeInTheDocument();
    await user.type(screen.getByLabelText(/Access token/), '0123456789abcdef0123456789');
    expect(screen.getByText(/usually start with “EAA”/)).toBeInTheDocument();
  });

  it('saving the details sends the token once and never shows it back; then Check connection', async () => {
    const user = userEvent.setup();
    const { container } = wrap(<WhatsAppSettingsPage />);
    await user.click(await screen.findByRole('button', { name: /Step 3:/ }));
    // Spaces pasted with an ID are dropped.
    await user.type(screen.getByLabelText('Phone number ID'), '1234 567 890');
    await user.type(screen.getByLabelText('WhatsApp Business account ID'), '9876543210');
    await user.type(screen.getByLabelText(/Access token/), TOKEN);
    await user.click(screen.getByRole('button', { name: /Save details/ }));
    expect(await screen.findByText('Saved. Now press Check connection.')).toBeInTheDocument();
    expect(calls.find((c) => c.method === 'PUT' && c.path === '/whatsapp/config')?.body).toEqual({ phoneNumberId: '1234567890', businessAccountId: '9876543210', token: TOKEN });
    expect(screen.getByLabelText(/Access token/)).toHaveValue('');
    expect(container.innerHTML).not.toContain(TOKEN);
    await user.click(screen.getByRole('button', { name: 'Check connection' }));
    expect(await screen.findByText('Connected to Meta')).toBeInTheDocument();
    expect(screen.getByText('Contoso Projects')).toBeInTheDocument();
    expect(screen.getByText('High')).toBeInTheDocument();
    // Step 3 ticked; the test is next.
    await waitFor(() => expect(document.querySelector('[data-wa-step="details"]')).toHaveAttribute('data-done', 'true'));
    expect(document.querySelector('[data-wa-next]')).toHaveTextContent(/Step 4/);
  });

  it('a failed check says Meta’s reason and the header shows a problem', async () => {
    const user = userEvent.setup();
    view = { ...baseView(), configured: true, tokenSaved: true, phoneNumberId: '1098765432', businessAccountId: '2098765432', status: 'OFF' };
    checkAnswer = { ok: false, at: '2026-12-16T08:00:00Z', displayPhoneNumber: null, verifiedName: null, qualityRating: null, templates: null, templatesReason: null, reason: 'Meta refused the access token (wrong or expired). Enter a new one.' };
    wrap(<WhatsAppSettingsPage />);
    await user.click(await screen.findByRole('button', { name: 'Check connection' }));
    expect(await screen.findByText('Meta didn’t accept these details')).toBeInTheDocument();
    await waitFor(() => expect(document.querySelector('[data-wa-status]')).toHaveAttribute('data-wa-status', 'PROBLEM'));
    expect(screen.getByRole('heading', { name: 'WhatsApp has a problem' })).toBeInTheDocument();
  });

  it('the test goes to the admin’s own number; the switch turns on after it went', async () => {
    const user = userEvent.setup();
    view = { ...baseView(), configured: true, tokenSaved: true, phoneNumberId: '1', businessAccountId: '2', status: 'OFF', check: okCheck() };
    wrap(<WhatsAppSettingsPage />);
    expect(await screen.findByText('+968 ••••4567')).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Send test message' }));
    expect(await screen.findByText('Test sent to your own number (+968 ••••4567). Check WhatsApp.')).toBeInTheDocument();
    expect(calls.find((c) => c.path === '/whatsapp/config/test')?.body).toEqual({});
    await waitFor(() => expect(screen.getByRole('switch', { name: 'WhatsApp alerts' })).toBeEnabled());
    await user.click(screen.getByRole('switch', { name: 'WhatsApp alerts' }));
    expect(await screen.findByRole('heading', { name: 'WhatsApp alerts are working' })).toBeInTheDocument();
    expect(document.querySelector('[data-wa-next]')).toHaveTextContent(/Nothing to do/);
  });

  it('no own number yet: it can be added right there (Oman by default) before the test', async () => {
    const user = userEvent.setup();
    me = { ...me, smsPhone: null };
    view = { ...baseView(), configured: true, tokenSaved: true, phoneNumberId: '1', businessAccountId: '2', status: 'OFF', check: okCheck() };
    wrap(<WhatsAppSettingsPage />);
    const box = await screen.findByLabelText('Your mobile number');
    expect(screen.getByRole('button', { name: 'Send test message' })).toBeDisabled();
    expect(screen.getByLabelText('Country')).toHaveValue('968');
    await user.type(box, '123');
    await user.click(screen.getByRole('button', { name: 'Save my number' }));
    expect(document.getElementById('wa-own-phone-err')!.textContent).not.toBe('');
    await user.clear(box);
    await user.type(box, '91234567');
    await user.click(screen.getByRole('button', { name: 'Save my number' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT' && c.path === '/sms/me')?.body).toMatchObject({ smsPhone: '+96891234567', dial: '968' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Send test message' })).toBeEnabled());
  });

  it('a failed test says the server’s reason', async () => {
    const user = userEvent.setup();
    view = { ...baseView(), configured: true, tokenSaved: true, status: 'OFF', check: okCheck() };
    testAnswer = { ok: false, reason: 'This number isn’t on the phone number’s test list at Meta.', to: null, message: null };
    wrap(<WhatsAppSettingsPage />);
    await user.click(await screen.findByRole('button', { name: 'Send test message' }));
    expect(await screen.findByText('The test didn’t go: This number isn’t on the phone number’s test list at Meta.')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'WhatsApp alerts' })).toBeDisabled();
  });

  it('shows the last error while on, as a problem', async () => {
    view = { ...baseView(), configured: true, tokenSaved: true, tested: true, enabled: true, status: 'ERROR', lastError: 'Meta refused the access token.', lastErrorAt: '2026-12-15T07:00:00Z' };
    wrap(<WhatsAppSettingsPage />);
    expect(await screen.findByRole('heading', { name: 'WhatsApp has a problem' })).toBeInTheDocument();
    expect(document.querySelector('[data-wa-next]')).toHaveTextContent(/Meta refused the access token\./);
  });

  it('templates: status from Meta and the last send, text to copy, names saved; the other templates on request', async () => {
    const user = userEvent.setup();
    view = {
      ...baseView(),
      configured: true,
      tokenSaved: true,
      tested: true,
      status: 'OFF',
      check: okCheck([{ name: 'hello_world', language: 'en_US', status: 'APPROVED', category: 'UTILITY' }, { name: 'mico360_super_urgent', language: 'en', status: 'PENDING', category: 'UTILITY' }]),
    };
    wrap(<WhatsAppSettingsPage />);
    // Tested but not all approved: step 5 is the next step, open by itself.
    expect(await screen.findByRole('button', { name: /Step 5:/ })).toHaveAttribute('aria-expanded', 'true');
    const urgent = document.querySelector('[data-wa-template="superUrgent"]') as HTMLElement;
    expect(within(urgent).getByText('Waiting for Meta’s approval')).toBeInTheDocument();
    expect(within(urgent).getByText('Utility')).toBeInTheDocument();
    expect(within(urgent).getByText(/Open the task: \{\{2\}\}/)).toBeInTheDocument();
    expect(within(urgent).getByRole('button', { name: 'Copy Super Urgent task text' })).toBeInTheDocument();
    expect(within(document.querySelector('[data-wa-template="test"]') as HTMLElement).getByText('Approved at Meta')).toBeInTheDocument();
    // Only the templates in use show until asked.
    expect(document.querySelector('[data-wa-template="meeting"]')).toBeNull();
    await user.click(screen.getByRole('button', { name: /Show the other 6 templates/ }));
    await user.type(screen.getByLabelText('Sign-in code template name'), 'mico360_sign_in_code');
    await user.click(screen.getByRole('button', { name: 'Save template names' }));
    await waitFor(() => expect((calls.find((c) => c.path === '/whatsapp/templates')?.body as Record<string, unknown>)?.signIn).toEqual({ name: 'mico360_sign_in_code', language: 'en' }));
  });

  it('a template without a name, or a bad name, is stopped before it is saved', async () => {
    const user = userEvent.setup();
    view = { ...baseView(), configured: true, tokenSaved: true, status: 'OFF' };
    wrap(<WhatsAppSettingsPage />);
    await user.click(await screen.findByRole('button', { name: /Step 5:/ }));
    await user.clear(screen.getByLabelText('Super Urgent task template name'));
    await user.click(screen.getByRole('button', { name: 'Save template names' }));
    expect(await screen.findByText('Enter the name and language of the “Super Urgent task” template.')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Super Urgent task template name'), 'Super Urgent');
    await user.click(screen.getByRole('button', { name: 'Save template names' }));
    expect(await screen.findByText(/can only have small letters, numbers and _/)).toBeInTheDocument();
    expect(calls.some((c) => c.path === '/whatsapp/templates')).toBe(false);
  });

  it('delivery reports: the Callback URL and Verify token to copy; the app secret saved alone, never shown back', async () => {
    const user = userEvent.setup();
    view = { ...baseView(), configured: true, tokenSaved: true, phoneNumberId: '1098765432', businessAccountId: '2098765432', status: 'OFF', verifyToken: 'verify-abc' };
    const { container } = wrap(<WhatsAppSettingsPage />);
    await user.click(await screen.findByRole('button', { name: /Step 6:/ }));
    expect(screen.getByText('https://task.example.com/api/v1/whatsapp/webhook')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy Callback URL' })).toBeInTheDocument();
    expect(screen.getByText('verify-abc')).toBeInTheDocument();
    await user.type(screen.getByLabelText(/App secret/), 'bad secret!');
    await user.click(within(document.querySelector('[data-wa-app-secret]') as HTMLElement).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/letters and numbers only/)).toBeInTheDocument();
    await user.clear(screen.getByLabelText(/App secret/));
    await user.type(screen.getByLabelText(/App secret/), SECRET);
    await user.click(within(document.querySelector('[data-wa-app-secret]') as HTMLElement).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT' && c.path === '/whatsapp/config')?.body, JSON.stringify(calls.map((c) => c.method + ' ' + c.path))).toEqual({ phoneNumberId: '1098765432', businessAccountId: '2098765432', appSecret: SECRET }));
    expect(container.innerHTML).not.toContain(SECRET);
  });

  it('message kinds show their template and who gets it; usage and recent messages link to the WhatsApp log', async () => {
    const user = userEvent.setup();
    view = { ...baseView(), configured: true, tokenSaved: true, status: 'OFF' };
    wrap(<WhatsAppSettingsPage />);
    const meeting = (await screen.findByRole('switch', { name: 'WhatsApp: Meeting starting soon' })).closest('li') as HTMLElement;
    expect(within(meeting).getByText('mico360_meeting_soon')).toBeInTheDocument();
    expect(within(meeting).getByText('The organizer and everyone who accepted')).toBeInTheDocument();
    await user.click(screen.getByRole('switch', { name: 'WhatsApp: Meeting starting soon' }));
    await waitFor(() => expect(calls.find((c) => c.path === '/whatsapp/kinds')?.body).toEqual({ superUrgent: true, meeting: true, approval: false, urgentOverdue: false, system: false, signIn: true, rule: false }));
    const usage = screen.getByRole('heading', { name: 'Usage' }).closest('section') as HTMLElement;
    expect(await within(usage).findByText('31')).toBeInTheDocument();
    expect(within(usage).getByText('By SMS instead (30 days)').parentElement).toHaveTextContent('2');
    const recent = screen.getByRole('heading', { name: 'Recent messages' }).closest('section') as HTMLElement;
    await waitFor(() => expect(recent.querySelector('[data-wa-recent-row="FAILED"]')).toHaveTextContent('Mariam Contoso · +968 ••••4567'));
    expect(within(recent).getByText(/isn’t on WhatsApp/)).toBeInTheDocument();
    expect(within(recent).getByRole('link', { name: 'Open the full log' })).toHaveAttribute('href', '/admin/settings/sms/log?channel=WHATSAPP');
  });

  it('once everything is done and on, the setup steps fold away (one click shows them)', async () => {
    const user = userEvent.setup();
    view = { ...baseView(), configured: true, tokenSaved: true, appSecretSaved: true, tested: true, enabled: true, status: 'WORKING', check: okCheck([{ name: 'hello_world', language: 'en_US', status: 'APPROVED', category: 'UTILITY' }, { name: 'mico360_super_urgent', language: 'en', status: 'APPROVED', category: 'UTILITY' }]) };
    wrap(<WhatsAppSettingsPage />);
    expect(await screen.findByText('6 of 6 done')).toBeInTheDocument();
    expect(document.querySelector('[data-wa-step]')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'All done — show the setup steps' }));
    expect(document.querySelectorAll('[data-wa-step]')).toHaveLength(7);
  });

  it('Ctrl+S saves the details form (the page’s main form)', async () => {
    view = { ...baseView(), configured: true, tokenSaved: true, phoneNumberId: '1098765432', businessAccountId: '2098765432', status: 'OFF' };
    wrap(<WhatsAppSettingsPage />);
    await screen.findByRole('button', { name: /Step 3:/ });
    expect(document.querySelector('form[data-shortcut-save]')).toHaveAttribute('data-wa-details');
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
  it('opens filtered to WhatsApp from the WhatsApp page (?channel=WHATSAPP)', async () => {
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/admin/settings/sms/log?channel=WHATSAPP']}>
          <SmsLogPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await screen.findByText('Fabrikam pump check is Super Urgent.');
    expect(screen.getByLabelText('Channel')).toHaveValue('WHATSAPP');
    expect(calls.some((c) => c.path === '/sms/log?channel=WHATSAPP')).toBe(true);
  });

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

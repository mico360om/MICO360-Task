import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SettingsPage } from './SettingsPage';
import { useAuthStore } from '../stores/auth-store';
import { mySettingsAnswers, renderWithClient, signInAs, stubMySettingsFetch, type MySettingsRole } from '../test/my-settings-fixture';

/**
 * The personal Settings page, My settings v2 (owner, 16 Dec 2026: "improve the complete employees setting page"):
 * a profile header, one category at a time (menu on a computer, list → detail on a phone), only what applies to the
 * person, presets and a test notice, and every control that was on the page before still there for each role.
 */

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useAuthStore.setState({ user: null, accessToken: null, refreshToken: null, isAuthenticated: false });
});

function renderAs(role: MySettingsRole, hash = '', over: Record<string, unknown> = {}) {
  signInAs(role);
  const sent = stubMySettingsFetch(mySettingsAnswers(role, over));
  const view = renderWithClient(<SettingsPage />, `/settings${hash}`);
  return { sent, ...view };
}

/** A phone's width: matchMedia says no to the wide layout. */
function onAPhone() {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false }));
}

const nav = () => within(screen.getByRole('navigation', { name: 'Setting categories' }));
const categoryNames = () => nav().getAllByRole('link').map((a) => a.textContent?.replace(/\s+/g, ' ').trim());

/** Each category, and what it holds for an Employee (headings, switches, buttons) — everything the page had before. */
const EMPLOYEE: Record<string, { hash: string; ready: () => Promise<unknown>; headings: string[]; switches?: string[]; buttons?: (string | RegExp)[]; groups?: string[] }> = {
  Profile: { hash: '#profile', ready: () => screen.findByText('Site engineer · Acme Projects'), headings: ['Your details'], buttons: ['Edit profile', 'Upload photo'] },
  'Sign-in & security': {
    hash: '#security',
    ready: () => screen.findByText('Phone app'),
    headings: ['Password & signing out', 'Your devices'],
    buttons: ['Sign out', 'Sign out all other devices', 'Sign out Phone app'],
  },
  Notifications: {
    hash: '#notifications',
    ready: () => screen.findByRole('switch', { name: 'Assigned to me: in the app' }),
    headings: ['What reaches you', 'Notices on this device'],
    switches: ['Assigned to me: in the app', 'Assigned to me: phone push', 'Assigned to me: email', 'Meeting reminders: phone push', 'Meeting reminders come through quiet hours', '@mentions and direct messages come through quiet hours', 'Phone notices on this device'],
    // Notification clarity: each pause choice also says when it ends (“1 hour, until …”).
    buttons: ['Everything', 'Important only', 'Quiet', /^1 hour, until /, /^Rest of today, until /, /^Until Sunday, until /, 'Send me a test notice'],
    groups: ['Pause notifications'],
  },
  Emails: { hash: '#emails', ready: () => screen.findByRole('switch', { name: 'Send me the daily email' }), headings: ['Daily email'], buttons: ['Preview my email', 'Send me a test'] },
  'Calendar & time': { hash: '#calendar', ready: () => screen.findByRole('button', { name: 'Make my calendar link' }), headings: ['Week & time zone', 'Calendar feed'], buttons: ['Saturday', 'Sunday', 'Monday', 'Time zone'], groups: ['Week starts on'] },
  'Look & language': {
    hash: '#display',
    ready: () => screen.findByRole('group', { name: 'Theme' }),
    headings: ['Look & language', 'Layout', 'Keyboard shortcuts'],
    switches: ['Single-key shortcuts'],
    buttons: ['Light', 'Dark', 'Auto (follow device)', 'Compact', 'Comfortable', 'Detailed', 'Full', 'Icons only', 'Narrow', 'Normal', 'Wide', 'Show all shortcuts'],
    groups: ['Theme', 'Rows', 'Side menu', 'Column width'],
  },
  'Projects & apps': { hash: '#other', ready: () => screen.findByRole('button', { name: 'Connect Microsoft account' }), headings: ['Microsoft Teams'] },
};

async function expectCategory(name: string, want: (typeof EMPLOYEE)[string]) {
  await want.ready();
  expect(screen.getByRole('heading', { level: 2, name }), name).toBeInTheDocument();
  for (const h of want.headings) expect(screen.getAllByRole('heading', { name: h }).length, h).toBeGreaterThan(0);
  for (const s of want.switches ?? []) expect(screen.getByRole('switch', { name: s }), s).toBeInTheDocument();
  for (const b of want.buttons ?? []) expect(screen.getAllByRole('button', { name: b }).length, String(b)).toBeGreaterThan(0);
  for (const g of want.groups ?? []) expect(screen.getAllByRole('group', { name: new RegExp(`^${g}`) }).length, g).toBeGreaterThan(0);
}

describe('My settings — what each role sees', () => {
  it('an Employee: the categories that apply, and in each one what the page had before', async () => {
    renderAs('EMPLOYEE');
    await screen.findByText('Site engineer · Acme Projects');
    expect(categoryNames()).toEqual(Object.keys(EMPLOYEE));
    cleanup();
    for (const [name, want] of Object.entries(EMPLOYEE)) {
      renderAs('EMPLOYEE', want.hash);
      await expectCategory(name, want);
      cleanup();
    }
  });

  it('an Employee sees no manager or administrator settings, and no escalation rows that never reach them', async () => {
    renderAs('EMPLOYEE', '#notifications');
    await screen.findByRole('switch', { name: 'Assigned to me: in the app' });
    for (const name of ['Escalations (projects I run): in the app', 'Escalations to admins: in the app', 'Approvals waiting too long: in the app', 'System alerts: SMS']) expect(screen.queryByRole('switch', { name }), name).toBeNull();
    cleanup();
    renderAs('EMPLOYEE', '#emails');
    await screen.findByRole('switch', { name: 'Send me the daily email' });
    expect(screen.queryByRole('heading', { name: 'Weekly management summary' })).toBeNull();
    cleanup();
    renderAs('EMPLOYEE', '#security');
    await screen.findByText('Phone app');
    expect(screen.queryByRole('heading', { name: 'Two-step sign-in' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Projects' })).toBeNull();
  });

  it('a Manager also has two-step sign-in, the weekly summary and the escalation rows for projects they run', async () => {
    renderAs('MANAGER', '#security');
    expect(await screen.findByRole('button', { name: 'Forget all trusted browsers' })).toBeInTheDocument();
    expect(screen.getAllByRole('group', { name: /^Send my sign-in code by/ }).length).toBeGreaterThan(0);
    cleanup();
    renderAs('MANAGER', '#emails');
    expect(await screen.findByRole('switch', { name: 'Weekly management summary email' })).toBeInTheDocument();
    cleanup();
    renderAs('MANAGER', '#notifications');
    expect(await screen.findByRole('switch', { name: 'Escalations (projects I run): in the app' })).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Approvals waiting too long: in the app' })).toBeInTheDocument();
    expect(screen.queryByRole('switch', { name: 'Escalations to admins: in the app' })).toBeNull();
    expect(screen.queryByRole('switch', { name: 'Show my projects only' })).toBeNull();
  });

  it('an administrator also has Projects, escalations to admins and (where texts are on) SMS system alerts', async () => {
    renderAs('ADMIN', '#other');
    expect(await screen.findByRole('switch', { name: 'Show my projects only' })).toBeInTheDocument();
    cleanup();
    renderAs('ADMIN', '#notifications', { '/sms/me': { smsPhone: '+96890000000', smsUrgent: false, smsAvailable: true, kindsOn: { meeting: true, approval: true, urgentOverdue: true }, kinds: { smsMeeting: true, smsApproval: true, smsUrgentOverdue: true, smsSystem: true } } });
    expect(await screen.findByRole('switch', { name: 'Escalations to admins: in the app' })).toBeInTheDocument();
    expect(await screen.findByRole('switch', { name: 'System alerts: SMS' })).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Super Urgent tasks: SMS' })).toBeInTheDocument();
  });
});

describe('My settings — texts only where the site sends them', () => {
  it('no SMS or WhatsApp column while texts are off for the site', async () => {
    renderAs('EMPLOYEE', '#notifications');
    await screen.findByRole('switch', { name: 'Assigned to me: in the app' });
    expect(screen.queryByRole('switch', { name: /: SMS$/ })).toBeNull();
    expect(screen.queryByRole('switch', { name: /: WhatsApp$/ })).toBeNull();
  });

  it('with SMS on but no mobile number: the text switches wait for one, and the profile asks for it', async () => {
    renderAs('EMPLOYEE', '#notifications', { '/sms/me': { smsPhone: null, smsUrgent: false, smsAvailable: true, kindsOn: { meeting: true, approval: false, urgentOverdue: true }, kinds: { smsMeeting: true, smsApproval: true, smsUrgentOverdue: true, smsSystem: true } } });
    const urgent = await screen.findByRole('switch', { name: 'Super Urgent tasks: SMS' });
    expect(urgent).toBeDisabled();
    expect(screen.getByText('Add your mobile number in Profile first')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Meeting reminders: SMS' })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Add your mobile number' })).toBeInTheDocument();
  });

  it('texts from automatic rules (16 Dec 2026): shown only while the site sends them; the person turns theirs off', async () => {
    const me = { smsPhone: '+96890000000', smsUrgent: true, smsAvailable: true, kinds: { smsMeeting: true, smsApproval: true, smsUrgentOverdue: true, smsSystem: true, smsRule: true } };
    renderAs('EMPLOYEE', '#notifications', { '/sms/me': { ...me, kindsOn: { meeting: true, approval: true, urgentOverdue: true, rule: false } } });
    await screen.findByRole('switch', { name: 'Super Urgent tasks: SMS' });
    expect(screen.queryByRole('switch', { name: 'Texts from automatic rules: SMS' })).toBeNull();
    cleanup();
    const { sent } = renderAs('EMPLOYEE', '#notifications', { '/sms/me': { ...me, kindsOn: { meeting: true, approval: true, urgentOverdue: true, rule: true } } });
    const rule = await screen.findByRole('switch', { name: 'Texts from automatic rules: SMS' });
    expect(rule).toHaveAttribute('aria-checked', 'true');
    await userEvent.click(rule);
    await waitFor(() => expect(sent).toContainEqual(expect.objectContaining({ url: expect.stringMatching(/\/sms\/me$/), method: 'PUT', body: expect.objectContaining({ kinds: expect.objectContaining({ smsRule: false, smsMeeting: true }) }) })));
  });

  it('texts from automatic rules with only WhatsApp on: the switch sits in the WhatsApp column', async () => {
    renderAs('EMPLOYEE', '#notifications', { '/sms/me': { smsPhone: '+96890000000', smsUrgent: true, smsAvailable: false, whatsappAvailable: true, kindsOn: { meeting: false, approval: false, urgentOverdue: false, rule: true }, kinds: { smsMeeting: true, smsApproval: true, smsUrgentOverdue: true, smsSystem: true, smsRule: true } } });
    expect(await screen.findByRole('switch', { name: 'Texts from automatic rules: WhatsApp' })).toBeInTheDocument();
  });
});

describe('My settings — profile header', () => {
  it('shows the name, job title and company, and saves a new name', async () => {
    const { sent } = renderAs('EMPLOYEE');
    const header = await screen.findByRole('region', { name: 'Your profile' });
    expect(await within(header).findByText('Site engineer · Acme Projects')).toBeInTheDocument();
    expect(await within(header).findByRole('button', { name: 'Add your photo' })).toBeInTheDocument();
    expect(within(header).getByRole('progressbar', { name: 'Profile completion' })).toHaveAttribute('aria-valuetext', '2 of 5 done');
    await userEvent.click(within(header).getByRole('button', { name: 'Edit profile' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit profile' });
    const first = within(dialog).getByRole('textbox', { name: 'First name' });
    await userEvent.clear(first);
    await userEvent.type(first, 'Adah');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent).toContainEqual({ url: expect.stringMatching(/\/users\/me$/), method: 'PATCH', body: { firstName: 'Adah', lastName: 'Lovelace' } }));
  });
});

describe('My settings — notifications', () => {
  it('a preset changes the switches in one go, and Undo puts them back', async () => {
    const { sent } = renderAs('EMPLOYEE', '#notifications');
    const push = await screen.findByRole('switch', { name: 'Assigned to me: phone push' });
    expect(push).toHaveAttribute('aria-checked', 'true');
    await userEvent.click(screen.getByRole('button', { name: 'Quiet' }));
    const bodies = () => sent.filter((s) => s.url.endsWith('/notifications/preferences')).map((s) => s.body as { channels?: Record<string, unknown>; restoreChannels?: unknown });
    const saves = () => bodies().map((b) => b.channels ?? {});
    await waitFor(() => expect(saves()).toHaveLength(1));
    // One save for every kind: phone and email off, the bell on.
    expect(saves()[0]!.assigned).toEqual({ push: false });
    expect(saves()[0]!.mentions).toEqual({ push: false, email: false });
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(bodies()).toHaveLength(2));
    // Undo restores the stored choices exactly: here none of their own, so every kind follows the company again.
    expect(bodies()[1]).toEqual({ restoreChannels: { channels: {}, muted: [] } });
    await waitFor(() => expect(push).toHaveAttribute('aria-checked', 'true'));
  });

  it('"Send me a test notice" says where it went', async () => {
    const { sent } = renderAs('EMPLOYEE', '#notifications', { '/notifications/test': { bell: true, devices: 0 } });
    await userEvent.click(await screen.findByRole('button', { name: 'Send me a test notice' }));
    await waitFor(() => expect(sent.some((s) => s.url.endsWith('/notifications/test') && s.method === 'POST')).toBe(true));
    expect(await screen.findByText(/Sent to your bell/)).toBeInTheDocument();
  });

  it('every change says "Saved" at the top of the category (no Save buttons)', async () => {
    renderAs('EMPLOYEE', '#notifications');
    const sw = await screen.findByRole('switch', { name: 'Assigned to me: email' });
    fireEvent.click(sw);
    expect(await screen.findByText('Saved')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save quiet hours' })).toBeNull();
  });
});

describe('My settings — search and links', () => {
  it('finds settings across categories, and says when nothing matches', async () => {
    renderAs('EMPLOYEE');
    const box = await screen.findByRole('searchbox', { name: 'Find a setting' });
    await userEvent.type(box, 'quiet');
    expect(await screen.findByRole('heading', { name: 'What reaches you' })).toBeInTheDocument();
    await userEvent.clear(box);
    await userEvent.type(box, 'zzzz');
    expect(screen.getAllByText('No settings match “zzzz”.').length).toBeGreaterThan(0);
    await userEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(box).toHaveValue('');
  });

  it('keeps the places other pages link to (#notifications, #daily-email, #time-zone, the old #sms)', async () => {
    for (const [hash, category] of [['#notifications', 'Notifications'], ['#daily-email', 'Emails'], ['#time-zone', 'Calendar & time'], ['#sms', 'Notifications']] as const) {
      renderAs('EMPLOYEE', hash);
      expect(await screen.findByRole('heading', { level: 2, name: category }), hash).toBeInTheDocument();
      cleanup();
    }
  });

  it('marks the current category in the menu', async () => {
    renderAs('EMPLOYEE', '#emails');
    await screen.findByRole('switch', { name: 'Send me the daily email' });
    expect(nav().getByRole('link', { name: /^Emails/ })).toHaveAttribute('aria-current', 'page');
    expect(nav().getByRole('link', { name: /^Profile/ })).not.toHaveAttribute('aria-current');
  });
});

describe('My settings — on a phone', () => {
  it('lists the categories first; a category opens on its own with a way back', async () => {
    onAPhone();
    renderAs('EMPLOYEE');
    expect(await screen.findByRole('link', { name: /^Notifications/ })).toHaveAttribute('href', '#notifications');
    expect(screen.queryByRole('switch', { name: 'Assigned to me: in the app' })).toBeNull();
    cleanup();
    renderAs('EMPLOYEE', '#notifications');
    expect(await screen.findByRole('heading', { level: 1, name: 'Notifications' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Settings/ })).toBeInTheDocument();
    expect(await screen.findByRole('switch', { name: 'Assigned to me: in the app' })).toBeInTheDocument();
  });
});

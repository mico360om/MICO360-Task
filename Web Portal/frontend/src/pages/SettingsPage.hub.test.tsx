import { describe, it, expect, vi, afterEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SettingsPage } from './SettingsPage';
import { useAuthStore } from '../stores/auth-store';
import { MY_SETTINGS, MY_SETTINGS_CATEGORIES, matchesMySetting, mySettingsEntries } from '../components/settings/my-settings-catalog';
import { mySettingsAnswers, renderWithClient, signInAs, stubMySettingsFetch, type MySettingsRole } from '../test/my-settings-fixture';

/**
 * The personal Settings page as a hub (owner, 14 Dec 2026: "update the employee and manager settings page"): search,
 * categories with their own menu, status chips, and everything each role had on the page before the redesign.
 */

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useAuthStore.setState({ user: null, accessToken: null, refreshToken: null, isAuthenticated: false });
});

function renderAs(role: MySettingsRole, over: Record<string, unknown> = {}) {
  signInAs(role);
  const sent = stubMySettingsFetch(mySettingsAnswers(role, over));
  renderWithClient(<SettingsPage />);
  return sent;
}

/** Waits until every card has its answers (the role's own ones too). */
async function loaded(role: MySettingsRole) {
  await screen.findByRole('switch', { name: 'Assigned to me: in the app' });
  await screen.findByRole('button', { name: 'Make my calendar link' });
  await screen.findByText('Phone app');
  await screen.findByRole('button', { name: 'Connect Microsoft account' });
  if (role !== 'EMPLOYEE') {
    await screen.findByRole('switch', { name: 'Weekly management summary email' });
    await screen.findByRole('button', { name: 'Forget all trusted browsers' });
  }
}

/** What the page showed before the redesign (v1.39.0), taken from the page itself for each role: none of it may go. */
const EMPLOYEE = {
  headings: ['Settings', 'Profile', 'Notifications', 'SMS', 'Daily email', 'Microsoft Teams', 'Appearance', 'Calendar & dates', 'Calendar feed', 'Security & session'],
  links: [
    ['Change the time zone', '#time-zone'],
    ['Notification settings', '#notifications'],
    ['Change password', '/profile'],
  ],
  switches: [
    'Phone notices on this device', 'SMS for Super Urgent tasks', 'Meeting starting soon', 'Approval waiting too long', 'Urgent task overdue',
    'Assigned to me: in the app', 'Assigned to me: phone push', 'Assigned to me: email', 'Meeting reminders: in the app', 'Meeting reminders: phone push',
    'Meeting reminders come through quiet hours', '@mentions and direct messages come through quiet hours',
    'Send me the daily email', 'Today at a glance', 'This week', 'By priority', 'Overdue and due today', 'Coming up', 'Other open tasks',
    'Today’s meetings', 'Completed yesterday', 'Your projects', 'Others’ overdue and waiting tasks',
  ],
  radios: ['My company’s — Outside working hours (Sun–Thu, 08:00–17:00) and on days off', 'My own hours (in my time zone)', 'None — let everything through'],
  buttons: [
    'Upload photo', 'Save', '1 hour', 'Rest of today', 'Until Sunday', 'Send it at: 06:00', 'Send me a test', 'Preview my email', 'Connect Microsoft account',
    'Light', 'Dark', 'Auto (follow device)', 'Compact', 'Comfortable', 'Detailed', 'Full', 'Icons only', 'Narrow', 'Normal', 'Wide', 'Saturday', 'Sunday', 'Monday',
    'Time zone', 'Make my calendar link', 'Sign out', 'Sign out all other devices', 'Sign out Phone app',
  ],
  groups: ['Pause notifications', 'Quiet hours', 'What’s in the daily email', 'Theme', 'Rows', 'Side menu', 'Column width', 'Week starts on'],
  comboboxes: ['Country', 'Reminder timing'],
  textboxes: ['Mobile number'],
};
/** A company Manager had all of that and more; an administrator more again. */
const MANAGER_MORE = {
  headings: ['Weekly management summary'],
  switches: ['Weekly management summary email'],
  radios: ['Email', 'SMS'],
  buttons: ['Forget all trusted browsers'],
  groups: ['Send my sign-in code by'],
};
const ADMIN_MORE = { headings: ['Projects'], switches: ['System alerts', 'Show my projects only'] };
const NOT_FOR_EMPLOYEE = { headings: ['Weekly management summary', 'Projects'], switches: ['Weekly management summary email', 'System alerts', 'Show my projects only'], buttons: ['Forget all trusted browsers'] };
const NOT_FOR_MANAGER = { headings: ['Projects'], switches: ['System alerts', 'Show my projects only'] };

function expectAll(want: Partial<typeof EMPLOYEE>) {
  for (const name of want.headings ?? []) expect(screen.getAllByRole('heading', { name }).length, name).toBeGreaterThan(0);
  for (const [name, href] of want.links ?? []) expect(screen.getByRole('link', { name }), name).toHaveAttribute('href', href);
  for (const name of want.switches ?? []) expect(screen.getByRole('switch', { name }), name).toBeInTheDocument();
  for (const name of want.radios ?? []) expect(screen.getByRole('radio', { name }), name).toBeInTheDocument();
  for (const name of want.buttons ?? []) expect(screen.getAllByRole('button', { name }).length, name).toBeGreaterThan(0);
  for (const name of want.groups ?? []) expect(screen.getAllByRole('group', { name: new RegExp(`^${name}`) }).length, name).toBeGreaterThan(0);
  for (const name of want.comboboxes ?? []) expect(screen.getByRole('combobox', { name }), name).toBeInTheDocument();
  for (const name of want.textboxes ?? []) expect(screen.getByRole('textbox', { name }), name).toBeInTheDocument();
}

describe('Settings hub — nothing from before is lost, for each role', () => {
  it('an Employee still has every heading, link, switch, choice and button', async () => {
    renderAs('EMPLOYEE');
    await loaded('EMPLOYEE');
    expectAll(EMPLOYEE);
    for (const name of NOT_FOR_EMPLOYEE.headings) expect(screen.queryByRole('heading', { name }), name).toBeNull();
    for (const name of NOT_FOR_EMPLOYEE.switches) expect(screen.queryByRole('switch', { name }), name).toBeNull();
    for (const name of NOT_FOR_EMPLOYEE.buttons) expect(screen.queryByRole('button', { name }), name).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Two-step sign-in' })).toBeNull();
  });

  it('a Manager has the Employee’s, two-step sign-in and the weekly summary', async () => {
    renderAs('MANAGER');
    await loaded('MANAGER');
    expectAll(EMPLOYEE);
    expectAll(MANAGER_MORE);
    for (const name of NOT_FOR_MANAGER.headings) expect(screen.queryByRole('heading', { name }), name).toBeNull();
    for (const name of NOT_FOR_MANAGER.switches) expect(screen.queryByRole('switch', { name }), name).toBeNull();
  });

  it('an administrator (their own account) has the Manager’s, Projects and SMS system alerts', async () => {
    renderAs('ADMIN');
    await loaded('ADMIN');
    expectAll(EMPLOYEE);
    expectAll(MANAGER_MORE);
    expectAll(ADMIN_MORE);
  });

  it('keeps the places other pages link to (#notifications, #daily-email, #time-zone)', async () => {
    renderAs('EMPLOYEE');
    await loaded('EMPLOYEE');
    expect(document.querySelector('section#notifications')).toHaveTextContent('Notifications');
    expect(document.querySelector('section#daily-email')).toHaveTextContent('Daily email');
    expect(document.querySelector('#time-zone')).toHaveTextContent('Calendar & dates');
  });
});

describe('Settings hub — layout', () => {
  it('has one h1, a heading for each category shown and the cards one level below', async () => {
    renderAs('MANAGER');
    await loaded('MANAGER');
    expect(screen.getAllByRole('heading', { level: 1 }).map((h) => h.textContent)).toEqual(['Settings']);
    const h2 = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(h2).toEqual(['Your profile', 'Sign-in & security', 'Notifications & emails', 'Calendar & time', 'App & display', 'Other']);
    const entries = mySettingsEntries({ twoStep: true, management: true, admin: false, teams: true, impersonating: false });
    for (const e of entries) expect(screen.getByRole('heading', { level: 3, name: e.title }), e.id).toBeInTheDocument();
  });

  it('puts each card in its category’s section', async () => {
    renderAs('MANAGER');
    await loaded('MANAGER');
    const security = screen.getByRole('region', { name: 'Sign-in & security' });
    for (const name of ['Security & session', 'Two-step sign-in', 'Your devices']) expect(within(security).getByRole('heading', { name })).toBeInTheDocument();
    const notices = screen.getByRole('region', { name: 'Notifications & emails' });
    for (const name of ['Notifications', 'Notices on this device', 'SMS', 'Daily email', 'Weekly management summary']) expect(within(notices).getByRole('heading', { name })).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Calendar & time' })).getByRole('heading', { name: 'Calendar feed' })).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'App & display' })).getByRole('group', { name: 'Theme' })).toBeInTheDocument();
  });

  it('shows no empty category: an Employee on a site without Teams has no “Other”', async () => {
    renderAs('EMPLOYEE', { '/config': { timeZone: 'Asia/Muscat', productName: '', companyName: '', serverTime: '' } });
    await screen.findByRole('switch', { name: 'Assigned to me: in the app' });
    expect(screen.queryByRole('heading', { level: 2, name: 'Other' })).toBeNull();
    expect(within(screen.getByRole('navigation', { name: 'Setting categories' })).queryByRole('link', { name: 'Other' })).toBeNull();
  });

  it('a card alone in its row takes the whole row', () => {
    const employee = mySettingsEntries({ twoStep: false, management: false, admin: false, teams: true, impersonating: false });
    expect(employee.find((e) => e.id === 'session')?.wide).toBe(true);
    expect(employee.find((e) => e.id === 'microsoft-teams')?.wide).toBe(true);
    const manager = mySettingsEntries({ twoStep: true, management: true, admin: false, teams: false, impersonating: false });
    expect(manager.find((e) => e.id === 'session')?.wide).toBeFalsy();
    expect(manager.find((e) => e.id === 'two-step')?.wide).toBeFalsy();
  });

  it('signed in as someone else: no two-step, devices or calendar link cards', () => {
    const ids = mySettingsEntries({ twoStep: true, management: true, admin: true, teams: true, impersonating: true }).map((e) => e.id);
    expect(ids).not.toContain('two-step');
    expect(ids).not.toContain('devices');
    expect(ids).not.toContain('calendar-feed');
    expect(ids).toContain('session');
  });
});

describe('Settings hub — search', () => {
  it('is the page’s search box (the / shortcut) with a label', async () => {
    renderAs('EMPLOYEE');
    const box = await screen.findByRole('searchbox', { name: 'Find a setting' });
    expect(box).toHaveAttribute('data-page-search');
  });

  it('filters the cards as you type, by name or by other words', async () => {
    const user = userEvent.setup();
    renderAs('MANAGER');
    await loaded('MANAGER');
    const box = screen.getByRole('searchbox', { name: 'Find a setting' });
    await user.type(box, 'password');
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Security & session']);
    expect(screen.queryByRole('region', { name: 'Your profile' })).toBeNull();
    expect(document.getElementById('settings-search-result')).toHaveTextContent('1 setting found.');

    await user.clear(box);
    await user.type(box, 'dark');
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Appearance']);

    await user.clear(box);
    await user.type(box, 'sms');
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Two-step sign-in', 'SMS']);
  });

  it('keeps a hidden card’s controls where they were (hidden, not removed) and brings them back', async () => {
    const user = userEvent.setup();
    renderAs('EMPLOYEE');
    const sw = await screen.findByRole('switch', { name: 'Send me the daily email' });
    await user.type(screen.getByRole('searchbox', { name: 'Find a setting' }), 'theme');
    expect(sw.closest('[hidden]')).not.toBeNull();
    await user.clear(screen.getByRole('searchbox', { name: 'Find a setting' }));
    expect(screen.getByRole('switch', { name: 'Send me the daily email' })).toBe(sw);
  });

  it('says when nothing matches, and Clear search shows everything again', async () => {
    const user = userEvent.setup();
    renderAs('EMPLOYEE');
    await loaded('EMPLOYEE');
    const before = screen.getAllByRole('heading', { level: 3 }).length;
    await user.type(screen.getByRole('searchbox', { name: 'Find a setting' }), 'zzqx');
    expect(within(screen.getByRole('button', { name: 'Clear search' }).parentElement!).getByText('No settings match “zzqx”.')).toBeInTheDocument();
    expect(document.getElementById('settings-search-result')).toHaveTextContent('No settings match “zzqx”.');
    expect(screen.queryAllByRole('heading', { level: 3 })).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(screen.getByRole('searchbox', { name: 'Find a setting' })).toHaveValue('');
    expect(screen.getByRole('searchbox', { name: 'Find a setting' })).toHaveFocus();
    expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(before);
  });

  it('Escape empties the search box', async () => {
    const user = userEvent.setup();
    renderAs('EMPLOYEE');
    const box = await screen.findByRole('searchbox', { name: 'Find a setting' });
    await user.type(box, 'quiet{Escape}');
    expect(box).toHaveValue('');
  });

  it('matches the start of words, whatever the case or accents', () => {
    const byId = (id: string) => MY_SETTINGS.find((s) => s.id === id)!;
    expect(matchesMySetting(byId('notifications'), 'QUIET hours')).toBe(true);
    expect(matchesMySetting(byId('notifications'), 'quiét')).toBe(true);
    expect(matchesMySetting(byId('dates'), 'time zone')).toBe(true);
    expect(matchesMySetting(byId('dates'), 'zone')).toBe(true);
    expect(matchesMySetting(byId('dates'), 'one')).toBe(false);
    expect(matchesMySetting(byId('two-step'), 'two-step')).toBe(true);
    expect(matchesMySetting(byId('calendar-feed'), 'outlook')).toBe(true);
    expect(matchesMySetting(byId('profile'), '   ')).toBe(true);
  });
});

describe('Settings hub — category menu', () => {
  it('lists the categories, marks the current one and goes to a category’s section', async () => {
    const user = userEvent.setup();
    const scrolled: string[] = [];
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this.id);
    };
    try {
      renderAs('MANAGER');
      await loaded('MANAGER');
      const nav = screen.getByRole('navigation', { name: 'Setting categories' });
      const links = within(nav).getAllByRole('link');
      expect(links.map((l) => l.textContent)).toEqual(MY_SETTINGS_CATEGORIES.map((c) => c.label));
      expect(links[0]).toHaveAttribute('aria-current', 'location');
      await user.click(within(nav).getByRole('link', { name: 'Calendar & time' }));
      expect(within(nav).getByRole('link', { name: 'Calendar & time' })).toHaveAttribute('aria-current', 'location');
      expect(links[0]).not.toHaveAttribute('aria-current');
      expect(scrolled).toContain('settings-calendar');
      expect(screen.getByRole('heading', { level: 2, name: 'Calendar & time' })).toHaveFocus();
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it('shows only the categories that have matches while searching', async () => {
    const user = userEvent.setup();
    renderAs('MANAGER');
    await loaded('MANAGER');
    const nav = screen.getByRole('navigation', { name: 'Setting categories' });
    await user.type(screen.getByRole('searchbox', { name: 'Find a setting' }), 'sms');
    expect(within(nav).getAllByRole('link').map((l) => l.textContent)).toEqual(['Sign-in & security', 'Notifications & emails']);
  });
});

describe('Settings hub — status chips', () => {
  const card = (name: string) => screen.getByRole('heading', { level: 3, name }).closest('[data-setting]') as HTMLElement;

  it('shows what the page already knows', async () => {
    renderAs('MANAGER', {
      '/sms/me': { smsPhone: '+96891234567', smsUrgent: true, kinds: { smsMeeting: true, smsApproval: true, smsUrgentOverdue: true, smsSystem: true } },
      '/notifications/preferences': { muted: [], quietHours: { mode: 'custom', start: '22:00', end: '07:00', daysOff: true } },
      '/users/me/calendar-feed': { url: 'https://example.test/feed.ics' },
    });
    await screen.findByRole('button', { name: 'Copy link' });
    await screen.findByText('Phone app');
    await waitFor(() => expect(within(card('Two-step sign-in')).getByText('On')).toBeInTheDocument());
    await waitFor(() => expect(within(card('SMS')).getByText('On')).toBeInTheDocument());
    await waitFor(() => expect(within(card('Notifications')).getByText('Quiet hours 22:00–07:00')).toBeInTheDocument());
    await waitFor(() => expect(within(card('Daily email')).getByText('On at 06:00')).toBeInTheDocument());
    await waitFor(() => expect(within(card('Calendar feed')).getByText('On')).toBeInTheDocument());
    await waitFor(() => expect(within(card('Microsoft Teams')).getByText('Not connected')).toBeInTheDocument());
    await waitFor(() => expect(within(card('Your devices')).getByText('2 devices')).toBeInTheDocument());
  });

  it('says plainly when things are off', async () => {
    renderAs('EMPLOYEE', {
      '/notifications/preferences': { muted: [], quietHours: { mode: 'off', start: '22:00', end: '07:00', daysOff: true }, dailyEmails: { pending: false, completed: false, schedule: false, urgent: false, managed: false, glance: false, week: false, priority: false, comingUp: false, projects: false } },
    });
    await loaded('EMPLOYEE');
    await waitFor(() => expect(within(card('SMS')).getByText('Off')).toBeInTheDocument());
    await waitFor(() => expect(within(card('Notifications')).getByText('No quiet hours')).toBeInTheDocument());
    await waitFor(() => expect(within(card('Daily email')).getByText('Off')).toBeInTheDocument());
    await waitFor(() => expect(within(card('Calendar feed')).getByText('Off')).toBeInTheDocument());
  });
});

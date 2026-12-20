import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { NotificationSettings } from './NotificationSettings';
import { personPolicy as basePolicy } from '../../test/notify-policy';
import type { NotificationPreferences } from '../../api/notifications';
import type { PersonPolicy } from '../../api/notification-settings';
import type { PushDevice, WebPush } from '../../lib/web-push';
import { useAuthStore } from '../../stores/auth-store';

/** The person’s rules, for a demo company. */
const personPolicy = (over?: Parameters<typeof basePolicy>[0], extra: Partial<PersonPolicy> = {}): PersonPolicy => ({ ...basePolicy(over), companyName: 'Contoso', ...extra });

/** This browser, as the Phone column’s status reads it. */
function fakePush(initial: PushDevice) {
  let d = initial;
  const wp: WebPush = {
    state: vi.fn(async () => (d.permission === 'unsupported' ? 'unsupported' : d.permission === 'denied' ? 'blocked' : d.subscribed ? 'on' : 'off')),
    device: vi.fn(async () => d),
    turnOn: vi.fn(async () => ((d = { permission: 'granted', subscribed: true }), 'on' as const)),
    turnOff: vi.fn(async () => undefined),
    resync: vi.fn(async () => undefined),
  };
  return wp;
}
let push: WebPush;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

let prefs: NotificationPreferences;
let policy: ReturnType<typeof personPolicy>;
let bodies: Record<string, unknown>[];

beforeEach(() => {
  prefs = { muted: [] };
  policy = personPolicy();
  bodies = [];
  push = fakePush({ permission: 'granted', subscribed: true });
  useAuthStore.setState({ user: { id: 'me', email: 'me@acme.test', username: 'me', roles: ['EMPLOYEE'] }, isAuthenticated: true, accessToken: 'at', refreshToken: 'rt' });
  vi.useFakeTimers({ toFake: ['Date'] });
  // Wednesday 11 Nov 2026, 15:00 in Muscat.
  vi.setSystemTime(new Date('2026-11-11T11:00:00Z'));
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const u = String(url);
    if (u.includes('/notifications/preferences') && init?.method === 'PUT') {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      bodies.push(body);
      prefs = { ...prefs, ...(body as Partial<NotificationPreferences>) };
      // As the server does: the person's rules answer with their channels as saved.
      const sent = (body.channels ?? {}) as Record<string, Record<string, boolean>>;
      policy = { ...policy, kinds: policy.kinds.map((k) => (sent[k.key] ? { ...k, current: { ...k.current, ...sent[k.key] } } : k)) };
      const reset = (body.resetChannels ?? []) as string[];
      policy = { ...policy, kinds: policy.kinds.map((k) => (reset.includes(k.key) ? { ...k, current: { ...k.defaults, required: k.required } } : k)) };
      if (body.pauseUntil === null) delete prefs.pauseUntil;
      if (body.quietHours === null) delete prefs.quietHours;
      return json({ data: prefs });
    }
    if (u.includes('/notifications/preferences')) return json({ data: prefs });
    if (u.includes('/notifications/policy')) return json({ data: policy });
    return json({ data: [] });
  }));
});
afterEach(() => {
  useAuthStore.setState({ user: null, accessToken: null, refreshToken: null, isAuthenticated: false });
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function renderCard(props: { admin?: boolean } = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <MemoryRouter>
      <QueryClientProvider client={qc}>
        <NotificationSettings webPush={push} {...props} />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

describe('Settings → Notifications: each kind × channel', () => {
  it('shows the company’s defaults: bell and phone on, email only for escalations to admins and @mentions', async () => {
    renderCard();
    expect(await screen.findByRole('switch', { name: 'Overdue tasks: in the app' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('switch', { name: 'Overdue tasks: phone push' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('switch', { name: 'Overdue tasks: email' })).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByRole('switch', { name: '@mentions: email' })).toHaveAttribute('aria-checked', 'true');
    // Meeting reminders' email follows the company's reminder times: no switch here.
    expect(screen.queryByRole('switch', { name: 'Meeting reminders: email' })).toBeNull();
  });

  it('locks the bell and phone of a kind the company requires (email stays theirs)', async () => {
    policy = personPolicy({ required: ['overdue'] });
    renderCard();
    expect(await screen.findByRole('switch', { name: 'Overdue tasks: in the app' })).toBeDisabled();
    expect(screen.getByRole('switch', { name: 'Overdue tasks: phone push' })).toBeDisabled();
    expect(screen.getByRole('switch', { name: 'Overdue tasks: email' })).not.toBeDisabled();
    expect(screen.getByText('Required by Contoso')).toBeInTheDocument();
  });

  it('shows a reminder the company turned off as off, and can’t be switched', async () => {
    policy = personPolicy({ off: ['inactivity'] });
    renderCard();
    const bell = await screen.findByRole('switch', { name: 'Tasks with no activity: in the app' });
    expect(bell).toHaveAttribute('aria-checked', 'false');
    expect(bell).toBeDisabled();
    expect(screen.getByText('Turned off by Contoso')).toBeInTheDocument();
  });

  it('a phone push needs the bell: with the bell off its phone switch is off and locked', async () => {
    policy = personPolicy({ current: { comments: { bell: false, push: false } } });
    renderCard();
    const push = await screen.findByRole('switch', { name: 'Comments: phone push' });
    expect(push).toHaveAttribute('aria-checked', 'false');
    expect(push).toBeDisabled();
  });

  it('saves only the channel switched', async () => {
    renderCard();
    fireEvent.click(await screen.findByRole('switch', { name: 'Comments: email' }));
    await waitFor(() => expect(bodies).toEqual([{ channels: { comments: { email: true } } }]));
  });
});

describe('Settings → Notifications: Pause', () => {
  it('pauses for an hour, the rest of today or until the week starts — then offers Resume', async () => {
    renderCard();
    const group = await screen.findByRole('group', { name: 'Pause notifications' });
    expect(group).toHaveTextContent('1 hour');
    expect(group).toHaveTextContent('Until Sunday');
    fireEvent.click(screen.getByRole('button', { name: 'Rest of today, until Thu 12 Nov, 00:00' }));
    await waitFor(() => expect(bodies).toEqual([{ pauseUntil: '2026-11-11T20:00:00.000Z' }]));
    expect(await screen.findByText('Paused until Thu 12 Nov, 00:00 (Asia/Muscat).')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Resume now' }));
    await waitFor(() => expect(bodies.at(-1)).toEqual({ pauseUntil: null }));
    expect(await screen.findByRole('group', { name: 'Pause notifications' })).toBeInTheDocument();
  });
});

describe('Settings → Notifications: quiet hours', () => {
  it('says what the company’s quiet hours are, and saves the person’s own', async () => {
    renderCard();
    expect(await screen.findByRole('radio', { name: /My company’s — Outside working hours \(Sun–Thu, 08:00–17:00\) and on days off/ })).toBeChecked();
    fireEvent.click(screen.getByRole('radio', { name: 'My own hours (in my time zone)' }));
    await waitFor(() => expect(bodies[0]).toEqual({ quietHours: { mode: 'custom', start: '22:00', end: '07:00', daysOff: true } }));
    // My settings v2: own hours save as they change — no Save button.
    expect(screen.queryByRole('button', { name: 'Save quiet hours' })).toBeNull();
    fireEvent.change(await screen.findByLabelText('Quiet from'), { target: { value: '21:30' } });
    await waitFor(() => expect(bodies.at(-1)).toEqual({ quietHours: { mode: 'custom', start: '21:30', end: '07:00', daysOff: true } }));
    fireEvent.click(screen.getByRole('switch', { name: 'Quiet on days off' }));
    await waitFor(() => expect(bodies.at(-1)).toEqual({ quietHours: { mode: 'custom', start: '21:30', end: '07:00', daysOff: false } }));
    fireEvent.click(screen.getByRole('radio', { name: /My company’s/ }));
    await waitFor(() => expect(bodies.at(-1)).toEqual({ quietHours: null }));
  });

  it('meeting reminders and @mentions come through quiet hours until the person says no', async () => {
    renderCard();
    const meetings = await screen.findByRole('switch', { name: 'Meeting reminders come through quiet hours' });
    expect(meetings).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(meetings);
    await waitFor(() => expect(bodies).toEqual([{ breakThrough: { meetings: false, mentions: true } }]));
  });
});

describe('Settings → Notifications: the extra "due soon" reminder', () => {
  it('saves a lead time alone, and "No extra reminder" alone (null: nothing else is touched)', async () => {
    prefs = { muted: ['TASK_COMMENT'], reminderLeadMinutes: 1440 };
    renderCard();
    const select = await screen.findByRole('combobox', { name: 'Reminder timing' });
    await waitFor(() => expect(select).toHaveValue('1440'));
    fireEvent.change(select, { target: { value: '2880' } });
    await waitFor(() => expect(bodies).toEqual([{ reminderLeadMinutes: 2880 }]));
    fireEvent.change(select, { target: { value: '' } });
    await waitFor(() => expect(bodies.at(-1)).toEqual({ reminderLeadMinutes: null }));
  });
});

describe('found by the battery: switches stay usable while a change saves', () => {
  it('a switch keeps keyboard focus while it saves (it is never disabled meanwhile), so Space then Enter both save', async () => {
    renderCard();
    const sw = await screen.findByRole('switch', { name: 'Comments: in the app' });
    sw.focus();
    fireEvent.click(sw);
    expect(sw).not.toBeDisabled();
    expect(document.activeElement).toBe(sw);
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(sw).toHaveAttribute('aria-checked', 'false');
    // Flipped back at once (as the battery does: the moment the first save answers): it shows on, and stays on.
    fireEvent.click(sw);
    expect(sw).toHaveAttribute('aria-checked', 'true');
    await waitFor(() => expect(bodies).toHaveLength(2));
    for (let i = 0; i < 5; i++) {
      await new Promise((r) => setTimeout(r, 20));
      expect(sw).toHaveAttribute('aria-checked', 'true');
    }
    expect(bodies).toEqual([{ channels: { comments: { bell: false } } }, { channels: { comments: { bell: true } } }]);
  });

  it('two switches flipped at once are both saved, one after the other', async () => {
    renderCard();
    const a = await screen.findByRole('switch', { name: '@mentions: in the app' });
    const b = screen.getByRole('switch', { name: 'Overdue tasks: in the app' });
    fireEvent.click(a);
    fireEvent.click(b);
    // Both show their new state at once…
    expect(a).toHaveAttribute('aria-checked', 'false');
    expect(b).toHaveAttribute('aria-checked', 'false');
    // …and both reach the server, in order (one save at a time, so neither overwrites the other).
    await waitFor(() => expect(bodies).toHaveLength(2));
    expect(bodies).toEqual([{ channels: { mentions: { bell: false } } }, { channels: { overdue: { bell: false } } }]);
  });
});

describe('notification clarity (10): required, turned off, company default and your own choice', () => {
  it('a required row says by whom, why and who can change it — with a link for administrators only', async () => {
    policy = personPolicy({ required: ['overdue'] });
    const { unmount } = renderCard({ admin: true });
    const row = await screen.findByTestId('notice-row-overdue');
    expect(within(row).getByText('Required by Contoso')).toBeInTheDocument();
    expect(row).toHaveTextContent('Contoso makes sure everyone gets this in the app and on their phone. Only an administrator can change that; email stays your choice.');
    expect(within(row).getByRole('link', { name: 'Change it in Notification & Scheduling' })).toHaveAttribute('href', '/admin/settings/notifications?tab=reminders&company=c1');
    unmount();
    renderCard({ admin: false });
    const again = await screen.findByTestId('notice-row-overdue');
    expect(within(again).queryByRole('link')).toBeNull();
  });

  it('a kind the company turned off says who did and who can turn it back on', async () => {
    policy = personPolicy({ off: ['inactivity'] });
    renderCard({ admin: false });
    const row = await screen.findByTestId('notice-row-inactivity');
    expect(row).toHaveTextContent('Turned off by Contoso');
    expect(row).toHaveTextContent('Contoso doesn’t send this one. Only an administrator can turn it back on.');
  });

  it('a row that follows the company says so; one the person changed offers the way back to the company default', async () => {
    policy = personPolicy({ current: { comments: { email: true } } });
    renderCard();
    const overdue = await screen.findByTestId('notice-row-overdue');
    expect(within(overdue).getByText('Company default — you can change it')).toBeInTheDocument();
    const comments = screen.getByTestId('notice-row-comments');
    expect(within(comments).getByText('Your choice')).toBeInTheDocument();
    expect(comments).toHaveTextContent('Company default: in the app and phone push');
    fireEvent.click(within(comments).getByRole('button', { name: 'Use the company default for Comments' }));
    await waitFor(() => expect(bodies).toEqual([{ resetChannels: ['comments'] }]));
    // Shown as the default at once.
    expect(within(comments).getByRole('switch', { name: 'Comments: email' })).toHaveAttribute('aria-checked', 'false');
  });
});

describe('notification clarity (11): grouped, with the channels named above them', () => {
  it('groups the notices under Tasks, Comments & @mentions, Approvals & escalations, Meetings, Training, appreciation & birthdays', async () => {
    renderCard();
    const tasks = await screen.findByRole('region', { name: 'Tasks' });
    expect(within(tasks).getByRole('switch', { name: 'Overdue tasks: in the app' })).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Comments & @mentions' })).getByRole('switch', { name: '@mentions: in the app' })).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Approvals & escalations' })).getByRole('switch', { name: 'Approvals and client sign-off: in the app' })).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Meetings' })).getByRole('switch', { name: 'Meeting reminders: in the app' })).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Training, appreciation & birthdays' })).getByRole('switch', { name: 'Training: in the app' })).toBeInTheDocument();
    // The column names stay at the top while the list scrolls.
    expect(document.querySelector('[data-notice-columns]')!.className).toContain('sticky');
  });
});

describe('notification clarity (12): what a pause and quiet hours do', () => {
  it('each pause choice says exactly when it ends; the box says what it affects and what still arrives', async () => {
    policy = personPolicy({ required: ['escalation'] });
    renderCard();
    const group = await screen.findByRole('group', { name: 'Pause notifications' });
    expect(within(group).getByRole('button', { name: '1 hour, until Wed 11 Nov, 16:00' })).toBeInTheDocument();
    expect(within(group).getByRole('button', { name: 'Rest of today, until Thu 12 Nov, 00:00' })).toBeInTheDocument();
    expect(within(group).getByRole('button', { name: 'Until Sunday, until Sun 15 Nov, 00:00' })).toBeInTheDocument();
    const box = screen.getByTestId('pause-box');
    expect(box).toHaveTextContent('Affects phone notices and emails. Every notice still lands in the app (the bell).');
    const still = within(box).getByRole('list', { name: 'Still arrives during a pause' });
    expect(still).toHaveTextContent('Sign-in codes');
    expect(still).toHaveTextContent('MICO AI answers to your own questions');
    expect(still).toHaveTextContent('Meeting reminder emails your company sends');
    expect(still).toHaveTextContent('Your daily and weekly emails, at their usual time');
    expect(still).toHaveTextContent('Required by Contoso (Escalations (projects I run)): on your phone once the pause ends');
  });

  it('while paused: until when, in which time zone, and when the held required notices come', async () => {
    prefs = { muted: [], pauseUntil: '2026-11-12T14:00:00.000Z' };
    policy = personPolicy({ required: ['escalation'] }, { pause: { until: '2026-11-12T14:00:00.000Z', requiredAt: '2026-11-15T04:00:00.000Z' } });
    renderCard();
    expect(await screen.findByText('Paused until Thu 12 Nov, 18:00 (Asia/Muscat).')).toBeInTheDocument();
    expect(screen.getByTestId('pause-box')).toHaveTextContent('Required by Contoso (Escalations (projects I run)): on your phone at Sun 15 Nov, 08:00, after the quiet hours that follow the pause');
  });

  it('quiet hours: quiet now until when (or when they next start), what waits and what comes through', async () => {
    policy = personPolicy(undefined, { quiet: { now: true, endsAt: '2026-11-12T04:00:00.000Z', nextStart: null, zone: 'Asia/Muscat' } });
    const { unmount } = renderCard();
    const box = await screen.findByTestId('quiet-box');
    expect(box).toHaveTextContent('Quiet now — until Thu 12 Nov, 08:00 (Asia/Muscat).');
    expect(box).toHaveTextContent('Phone notices and emails wait until quiet hours end, then come together. Every notice still lands in the app (the bell).');
    const through = within(box).getByRole('list', { name: 'Still comes through quiet hours' });
    expect(through).toHaveTextContent('Meeting reminders');
    expect(through).toHaveTextContent('@mentions and direct messages');
    expect(through).toHaveTextContent('Sign-in codes');
    expect(box).toHaveTextContent('Required notices wait too.');
    unmount();
    prefs = { muted: [], breakThrough: { meetings: false, mentions: true } };
    policy = personPolicy(undefined, { quiet: { now: false, endsAt: null, nextStart: '2026-11-11T13:00:00.000Z', zone: 'Asia/Muscat' } });
    renderCard();
    const later = await screen.findByTestId('quiet-box');
    expect(later).toHaveTextContent('Next quiet hours start Wed 11 Nov, 17:00 (Asia/Muscat).');
    expect(within(later).getByRole('list', { name: 'Still comes through quiet hours' })).not.toHaveTextContent('Meeting reminders');
  });
});

describe('notification clarity (12): this device beside the Phone column', () => {
  it('allowed and subscribed: says phone notices arrive here', async () => {
    renderCard();
    expect(await screen.findByTestId('push-device')).toHaveTextContent('This browser: allowed, and turned on for you. Phone notices arrive here.');
    expect(screen.queryByRole('button', { name: 'Turn on for this device' })).toBeNull();
  });

  it('not asked yet, with the Phone column on: a warning and “Turn on for this device”', async () => {
    push = fakePush({ permission: 'default', subscribed: false });
    renderCard();
    const panel = await screen.findByTestId('push-device');
    await waitFor(() => expect(panel).toHaveTextContent('This browser: not asked yet.'));
    expect(panel.querySelector('[data-push-warning]')).toHaveTextContent('Your Phone column is on, but this browser won’t show those notices.');
    fireEvent.click(within(panel).getByRole('button', { name: 'Turn on for this device' }));
    await waitFor(() => expect(push.turnOn).toHaveBeenCalledWith('me'));
    await waitFor(() => expect(panel).toHaveTextContent('This browser: allowed, and turned on for you.'));
  });

  it('allowed but not turned on here, blocked, or not available: each says so', async () => {
    push = fakePush({ permission: 'granted', subscribed: false });
    const a = renderCard();
    expect(await screen.findByText(/This browser: allowed, but not turned on for you here\./)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Turn on for this device' })).toBeInTheDocument();
    a.unmount();
    push = fakePush({ permission: 'denied', subscribed: false });
    const b = renderCard();
    expect(await screen.findByText(/This browser: blocked\./)).toBeInTheDocument();
    expect(screen.getByTestId('push-device')).toHaveTextContent('Allow notifications for this site in the browser’s settings, then reload this page.');
    expect(screen.queryByRole('button', { name: 'Turn on for this device' })).toBeNull();
    b.unmount();
    push = fakePush({ permission: 'unsupported', subscribed: false });
    renderCard();
    expect(await screen.findByText(/This browser: can’t show notices from the site\./)).toBeInTheDocument();
  });

  it('with the Phone column off everywhere, no warning', async () => {
    push = fakePush({ permission: 'default', subscribed: false });
    policy = personPolicy({ current: Object.fromEntries(basePolicy().kinds.map((k) => [k.key, { push: false }])) });
    renderCard();
    const panel = await screen.findByTestId('push-device');
    await waitFor(() => expect(panel).toHaveTextContent('This browser: not asked yet.'));
    expect(panel.querySelector('[data-push-warning]')).toBeNull();
  });
});

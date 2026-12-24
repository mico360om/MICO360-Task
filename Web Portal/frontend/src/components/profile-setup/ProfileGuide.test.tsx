import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useAuthStore } from '../../stores/auth-store';
import { openProfileGuide, readDraft, useProfileGuide, writeDraft } from '../../lib/profile-setup';
import { useTourStore } from '../training/tour-store';
import { ProfileGuideHost } from './ProfileGuideHost';
import { ProfileNotice } from './ProfileNotice';

/** The server, as far as this window needs it: what is saved changes what is missing. */
interface Server {
  me: Record<string, unknown>;
  guideDue: boolean;
  declined: boolean;
  phone: string | null;
  birthday: { month: number | null; day: number | null; year: number | null };
  shownOpen: boolean;
  tourShow: boolean;
  fail: Record<string, { status: number; message: string } | undefined>;
  calls: { method: string; path: string; body?: Record<string, unknown> }[];
}
let server: Server;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const missing = () => {
  const out: string[] = [];
  if (!server.me.firstName || !server.me.lastName) out.push('name');
  if (!server.me.jobTitle) out.push('designation');
  if (!server.phone) out.push('phone');
  if (!server.me.avatarUrl) out.push('photo');
  if (!server.birthday.month && !server.declined) out.push('birthday');
  return out;
};
const profile = () => ({ missing: missing(), total: 5, complete: missing().length === 0, guideDue: server.guideDue, birthdayDeclined: server.declined });
const sms = () => ({ smsPhone: server.phone, smsUrgent: false, smsAvailable: true, countryNote: null, kindsOn: {}, kinds: {} });

beforeEach(() => {
  localStorage.clear();
  server = {
    me: { id: 'u1', email: 'nora@northwind.test', username: 'nora', firstName: 'Nora', lastName: 'Northwind', roles: ['EMPLOYEE'], avatarUrl: null, jobTitle: null },
    guideDue: false, declined: false, phone: null, birthday: { month: null, day: null, year: null }, shownOpen: true, tourShow: false, fail: {}, calls: [],
  };
  useAuthStore.setState({ user: { id: 'u1', email: 'nora@northwind.test', username: 'nora', firstName: 'Nora', lastName: 'Northwind', roles: ['EMPLOYEE'] } as never, accessToken: 'at', refreshToken: 'rt', isAuthenticated: true });
  useProfileGuide.setState({ open: false, step: null });
  useTourStore.setState({ open: false, autoShown: false });
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const path = new URL(String(url), 'http://x').pathname.replace(/^\/api\/v1/, '');
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : undefined;
    server.calls.push({ method, path, body });
    const bad = server.fail[`${method} ${path}`];
    if (bad) return json({ error: { code: 'NO', message: bad.message } }, bad.status);
    if (path === '/users/me' && method === 'GET') return json({ data: { ...server.me, profile: profile() } });
    if (path === '/users/me') return (Object.assign(server.me, body), json({ data: { ...server.me } }));
    if (path === '/users/me/profile-setup/shown') return (((server.guideDue = false), json({ data: { open: server.shownOpen } })));
    if (path === '/users/me/profile-setup/designation') return ((server.me.jobTitle = body!.designation), json({ data: { ...profile(), designation: body!.designation } }));
    if (path === '/users/me/profile-setup/birthday-declined') return ((server.declined = body!.declined === true), json({ data: profile() }));
    if (path === '/users/designations') return json({ data: ['Site Engineer', 'Planner'] });
    if (path === '/sms/me') return json({ data: sms() });
    if (path === '/sms/me/phone') return ((server.phone = `+${body!.dial}${String(body!.phone).replace(/\s/g, '')}`), json({ data: sms() }));
    if (path === '/training/access') return json({ data: { learner: true, manager: false, admin: false, teamReports: false, overdue: 0, assigned: 0, tour: { show: server.tourShow } } });
    if (path.startsWith('/users/me/birthday')) {
      if (method === 'PUT') server.birthday = { month: body!.month as number, day: body!.day as number, year: (body!.year as number) ?? null };
      return json({ data: { ...server.birthday, declined: server.declined, shared: true } });
    }
    return json({ data: {} });
  }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.querySelectorAll('[data-other]').forEach((el) => el.remove());
  useAuthStore.setState({ user: null, accessToken: null, refreshToken: null, isAuthenticated: false });
});

const Where = () => {
  const l = useLocation();
  return <p data-testid="where">{l.pathname + l.search}</p>;
};
function show(at = '/dashboard') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[at]}>
        <button type="button">On the page</button>
        <ProfileNotice />
        <ProfileGuideHost />
        <Where />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
const sent = (method: string, path: string) => server.calls.filter((c) => c.method === method && c.path === path);
const guide = () => screen.findByRole('dialog', { name: 'Complete your profile' });
/** Opens the window at a detail, once the page knows the state. */
async function openAt(step?: Parameters<typeof openProfileGuide>[0]) {
  await screen.findByRole('region', { name: 'Complete your profile' });
  act(() => openProfileGuide(step));
  return guide();
}

describe('Complete your profile: opening by itself', () => {
  it('opens once for a first sign-in, after asking the server for the one opening', async () => {
    server.guideDue = true;
    show();
    expect(await screen.findByRole('dialog', { name: 'Complete your profile' }, { timeout: 4000 })).toBeInTheDocument();
    expect(sent('POST', '/users/me/profile-setup/shown')).toHaveLength(1);
  });
  it('never when the server says another tab has it', async () => {
    server.guideDue = true;
    server.shownOpen = false;
    show();
    await waitFor(() => expect(sent('POST', '/users/me/profile-setup/shown')).toHaveLength(1), { timeout: 4000 });
    await new Promise((r) => setTimeout(r, 1200));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(sent('POST', '/users/me/profile-setup/shown')).toHaveLength(1);
  });
  it('existing staff: not by itself, and the server is not asked', async () => {
    show();
    await screen.findByRole('region', { name: 'Complete your profile' });
    await new Promise((r) => setTimeout(r, 1300));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(sent('POST', '/users/me/profile-setup/shown')).toHaveLength(0);
  });
  it('waits for the first-time tour to end, and for another window to close', async () => {
    server.guideDue = true;
    server.tourShow = true;
    const other = document.createElement('div');
    other.setAttribute('role', 'dialog');
    other.dataset.other = '1';
    document.body.appendChild(other);
    show();
    await screen.findByRole('region', { name: 'Complete your profile' });
    await new Promise((r) => setTimeout(r, 1300));
    act(() => useTourStore.getState().autoStart());
    act(() => useTourStore.getState().close());
    await new Promise((r) => setTimeout(r, 1300));
    expect(sent('POST', '/users/me/profile-setup/shown')).toHaveLength(0);
    other.remove();
    expect(await screen.findByRole('dialog', { name: 'Complete your profile' }, { timeout: 4000 })).toBeInTheDocument();
  });
  it('a reminder’s link opens it, and the address is tidied', async () => {
    show('/dashboard?complete-profile=1');
    expect(await guide()).toBeInTheDocument();
    expect(screen.getByTestId('where')).toHaveTextContent('/dashboard');
    expect(screen.getByTestId('where')).not.toHaveTextContent('complete-profile');
  });
  it('shows nothing when what is missing isn’t known', async () => {
    server.fail['GET /users/me'] = { status: 500, message: 'x' };
    show('/dashboard?complete-profile=1');
    await waitFor(() => expect(sent('GET', '/users/me').length).toBeGreaterThan(0));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('region')).toBeNull();
  });
});

describe('Complete your profile: the window', () => {
  it('starts at the first missing detail, shows the progress, and Later or Escape closes it', async () => {
    show();
    const dialog = await openAt();
    expect(within(dialog).getByText('1 of 5 done')).toBeInTheDocument();
    expect(await within(dialog).findByRole('heading', { name: 'What is your designation?' })).toHaveFocus();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Later' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await openAt();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('the designation is saved with Next, not while typing; then only an administrator changes it', async () => {
    show();
    const dialog = await openAt('designation');
    const field = await within(dialog).findByRole('combobox', { name: /Designation/ }).catch(() => within(dialog).getByRole('textbox', { name: /Designation/ }));
    await userEvent.type(field, 'S');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Next' }));
    expect(within(dialog).getByText('A designation has at least 2 characters.')).toBeInTheDocument();
    await userEvent.type(field, 'ite  Engineer ');
    await new Promise((r) => setTimeout(r, 1000));
    expect(sent('PUT', '/users/me/profile-setup/designation')).toHaveLength(0);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Next' }));
    expect(await within(dialog).findByRole('heading', { name: 'What is your mobile number?' })).toBeInTheDocument();
    expect(sent('PUT', '/users/me/profile-setup/designation').map((c) => c.body)).toEqual([{ designation: 'Site Engineer' }]);
    expect(within(dialog).getByText('2 of 5 done')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Back' }));
    expect(await within(dialog).findByText('Site Engineer')).toBeInTheDocument();
    expect(within(dialog).getByText('Ask an administrator to change it.')).toBeInTheDocument();
    expect(within(dialog).queryByRole('textbox')).toBeNull();
  });

  it('a bad number says why and is kept; a valid one saves itself, alone', async () => {
    show();
    const dialog = await openAt('phone');
    const field = await within(dialog).findByLabelText('Mobile number');
    await userEvent.type(field, '91');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Next' }));
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(field).toHaveValue('91');
    expect(sent('PUT', '/sms/me/phone')).toHaveLength(0);
    await userEvent.type(field, '234567');
    expect(await within(dialog).findByText('Saved', undefined, { timeout: 4000 })).toBeInTheDocument();
    expect(sent('PUT', '/sms/me/phone').map((c) => c.body)).toEqual([{ phone: '91234567', dial: '968' }]);
    expect(sent('PUT', '/sms/me')).toHaveLength(0);
  });

  it('a refused save keeps the text, says the server’s reason, and Try again sends it', async () => {
    server.fail['PUT /sms/me/phone'] = { status: 503, message: '' };
    show();
    const dialog = await openAt('phone');
    const field = await within(dialog).findByLabelText('Mobile number');
    await userEvent.type(field, '91234567');
    expect(await within(dialog).findByText('Couldn’t save it. What you typed is still here.', undefined, { timeout: 4000 })).toBeInTheDocument();
    expect(field).toHaveValue('91234567');
    server.fail = {};
    await userEvent.click(within(dialog).getByRole('button', { name: 'Try again' }));
    expect(await within(dialog).findByText('Saved')).toBeInTheDocument();
  });

  it('what was typed and isn’t valid yet is there again next time', async () => {
    show();
    let dialog = await openAt('phone');
    await userEvent.type(await within(dialog).findByLabelText('Mobile number'), '912');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    dialog = await openAt('phone');
    expect(await within(dialog).findByLabelText('Mobile number')).toHaveValue('912');
  });

  it('“I’d rather not say” counts, and Skip moves on without saving', async () => {
    show();
    const dialog = await openAt('photo');
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Next' }));
    expect(within(dialog).getByText('Choose a photo, or skip this step.')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Skip this step' }));
    const no = await within(dialog).findByRole('checkbox', { name: 'I’d rather not say' });
    await userEvent.click(no);
    await waitFor(() => expect(sent('PUT', '/users/me/profile-setup/birthday-declined').map((c) => c.body)).toEqual([{ declined: true }]));
    await waitFor(() => expect(within(dialog).getByText('2 of 5 done')).toBeInTheDocument());
    await userEvent.click(within(dialog).getByRole('button', { name: 'Finish' }));
    expect(await within(dialog).findByRole('heading', { name: 'Almost there' })).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add your designation' }));
    expect(await within(dialog).findByRole('heading', { name: 'What is your designation?' })).toBeInTheDocument();
  });

  // 24 Dec 2026 (owner: "some users filled but still it's not showing").
  const birthdayAt = async (day: string, month: string, year = '') => {
    const dialog = await openAt('birthday');
    await userEvent.selectOptions(await within(dialog).findByLabelText('Day'), day);
    await userEvent.selectOptions(within(dialog).getByLabelText('Month'), month);
    if (year) await userEvent.type(within(dialog).getByLabelText('Year (optional)'), year);
    return dialog;
  };
  const birthdays = () => sent('PUT', '/users/me/birthday').map((c) => c.body);
  it.each(['Later', 'Close', 'Back'])('birthday: “%s” with a half-typed year still saves the day and month', async (button) => {
    show();
    const dialog = await birthdayAt('9', '11', '19');
    expect(birthdays()).toEqual([]);
    await userEvent.click(within(dialog).getByRole('button', { name: button }));
    await waitFor(() => expect(birthdays()).toEqual([{ day: 9, month: 11, year: null }]));
  });
  it('birthday: Finish with a half-typed year says so and stays; 29 February without that year is kept', async () => {
    show();
    const dialog = await birthdayAt('29', '2', '1991');
    expect(within(dialog).getByText('29 February 1991 isn’t a real date.')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Finish' }));
    expect(within(dialog).getByRole('heading', { name: 'When is your birthday?' })).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(birthdays()).toEqual([{ day: 29, month: 2, year: null }]));
  });
  it('a birthday typed before and never saved is saved by itself; not for someone who would rather not say', async () => {
    localStorage.clear();
    writeDraft('u1', 'birthday', { day: 9, month: 11, year: '19' });
    server.declined = true;
    const page = show();
    await screen.findByRole('region', { name: 'Complete your profile' });
    await new Promise((r) => setTimeout(r, 200));
    expect(birthdays()).toEqual([]);
    page.unmount();
    server.declined = false;
    show();
    await waitFor(() => expect(birthdays()).toEqual([{ day: 9, month: 11, year: null, onlyIfEmpty: true }]));
    expect(readDraft('u1', 'birthday')).toBeNull();
  });

  /** The upload answers when the test says so. */
  const slowUpload = () => {
    let answer!: (r: Response) => void;
    const plain = globalThis.fetch;
    vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => (/avatar/.test(String(url)) ? new Promise<Response>((r) => { answer = r; }) : plain(url, init))));
    return { ok: () => ((server.me.avatarUrl = '/a.png'), answer(json({ data: { ...server.me } }))), refuse: () => answer(json({ error: { code: 'BAD', message: 'That file isn’t a picture.' } }, 400)) };
  };
  const pick = (dialog: HTMLElement) => fireEvent.change(dialog.querySelector('[data-guide-photo]')!, { target: { files: [new File(['x'], 'me.png', { type: 'image/png' })] } });

  it('photo: Next while it is still uploading waits, then goes on', async () => {
    show();
    const dialog = await openAt('photo');
    await within(dialog).findByText('A clear picture of your face works best.');
    const upload = slowUpload();
    pick(dialog);
    await within(dialog).findByText('Uploading…');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Next' }));
    expect(within(dialog).queryByText('Choose a photo, or skip this step.')).not.toBeInTheDocument();
    expect(dialog.querySelector('[data-step-panel="photo"]')).not.toBeNull();
    await act(async () => upload.ok());
    await waitFor(() => expect(dialog.querySelector('[data-step-panel="birthday"]')).not.toBeNull());
  });

  it('photo: a refused upload stays on the step; Skip works while Next waits', async () => {
    show();
    const dialog = await openAt('photo');
    await within(dialog).findByText('A clear picture of your face works best.');
    let upload = slowUpload();
    pick(dialog);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Next' }));
    await act(async () => upload.refuse());
    await within(dialog).findByRole('button', { name: 'Next' });
    expect(dialog.querySelector('[data-step-panel="photo"]')).not.toBeNull();
    upload = slowUpload();
    pick(dialog);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Next' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Skip this step' }));
    await waitFor(() => expect(dialog.querySelector('[data-step-panel="birthday"]')).not.toBeNull());
    await userEvent.click(within(dialog).getByRole('button', { name: 'Back' }));
    await act(async () => upload.ok());
    expect(dialog.querySelector('[data-step-panel="photo"]')).not.toBeNull();
  });

  it('a name can’t be emptied; a changed one saves itself', async () => {
    show();
    const dialog = await openAt('name');
    const last = await within(dialog).findByLabelText(/Last name/);
    await userEvent.clear(last);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Next' }));
    expect(within(dialog).getByText('Enter your last name.')).toBeInTheDocument();
    fireEvent.change(last, { target: { value: 'Fabrikam' } });
    await waitFor(() => expect(server.me.lastName).toBe('Fabrikam'), { timeout: 4000 });
  });

  it('offline: it says it needs internet and nothing is sent', async () => {
    show();
    await screen.findByRole('region', { name: 'Complete your profile' });
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    act(() => void window.dispatchEvent(new Event('offline')));
    act(() => openProfileGuide('phone'));
    const dialog = await guide();
    expect(await within(dialog).findByText(/This needs internet/)).toBeInTheDocument();
    vi.restoreAllMocks();
    act(() => void window.dispatchEvent(new Event('online')));
  });
});

describe('Complete your profile: the Dashboard notice', () => {
  it('names what is missing, opens the window there, and hides for today for this person only', async () => {
    show();
    const box = await screen.findByRole('region', { name: 'Complete your profile' });
    expect(within(box).getByRole('progressbar', { name: 'Profile completion' })).toHaveAttribute('aria-valuenow', '1');
    await userEvent.click(within(box).getByRole('button', { name: 'Add your birthday' }));
    expect(await within(await guide()).findByRole('heading', { name: 'When is your birthday?' })).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await userEvent.click(within(box).getByRole('button', { name: 'Hide for today' }));
    expect(screen.queryByRole('region', { name: 'Complete your profile' })).toBeNull();
    expect(Object.keys(localStorage).filter((k) => k.includes('profile-notice.hidden')).every((k) => k.includes('u1'))).toBe(true);
  });
  it('is gone when nothing is missing', async () => {
    Object.assign(server.me, { jobTitle: 'Planner', avatarUrl: '/a.png' });
    server.phone = '+96891234567';
    server.declined = true;
    show();
    await waitFor(() => expect(sent('GET', '/users/me').length).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole('region')).toBeNull();
  });
});

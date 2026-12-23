import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ClientViewScreen } from './ClientViewPage';
import { ApiError } from '../lib/api-client';
import type { ClientInspection, ClientView, ClientViewApi } from '../api/client-view';

const VIEW: ClientView = {
  viewer: { name: 'Fatma Al Harthy', email: 'fatma@client.example' },
  project: { name: 'Rig 7 Inspection', code: 'RIG', number: 'OD-2231', clientName: 'Fabrikam Logistics', status: 'ACTIVE', statusLabel: 'In progress', color: '#1E6B8B', icon: null, imageUrl: null },
  progress: { percentDone: 38 },
  timeline: { startDate: '2026-10-01', targetDate: '2026-11-20', today: '2026-10-26', elapsedPercent: 50 },
  milestones: [{ key: 'RIG-1', title: 'مسح الموقع', status: 'Done', dueDate: '2026-10-10' }],
  tasks: [
    { key: 'RIG-2', title: 'Install sensors', status: 'In progress', dueDate: '2026-11-02', late: false },
    // An older server sends no number: the row is as before.
    { title: 'Report draft', status: 'Not started', dueDate: null, late: false },
  ],
  minutes: [
    {
      id: 'm1',
      title: 'Kick-off',
      date: '2026-10-05',
      approvedOn: '2026-10-06',
      content: { summary: 'Agreed the plan.', discussion: [{ topic: 'Scope', text: 'Three rigs.' }], decisions: ['Start 1 Oct'], risks: ['Weather'], nextSteps: ['Survey'] },
    },
  ],
  inspections: [
    { id: 'i1', title: 'Rig daily check', date: '2026-10-27', place: 'Rig 3', counts: { total: 2, passed: 1, failed: 1, na: 0 }, result: '1 failed', revisionNumber: 2, reopenedOn: '2026-10-27' },
    { id: 'i2', title: 'Deck check', date: '2026-10-20', place: null, counts: { total: 1, passed: 1, failed: 0, na: 0 }, result: 'Passed', revisionNumber: 1, reopenedOn: null },
  ],
  generatedAt: '2026-10-26T08:00:00.000Z',
  timeZone: 'Asia/Muscat',
};

const REPORT: ClientInspection = {
  ...VIEW.inspections![0]!,
  sections: [{ title: 'Well head', items: [{ label: 'Pressure', kind: 'READING', result: 'Fail', reading: '162 psi', limits: '0–150 psi', note: 'Gauge read high' }, { label: 'Valves closed', kind: 'CHECK', result: 'Pass', reading: null, limits: null, note: null }] }],
  signatures: [{ role: 'Inspector', name: 'Ivan Inspector', signedAt: '2026-10-27T08:30:00.000Z', signedOn: '27 Oct 2026, 11:30', image: null, typed: true }],
  unsigned: ['Client'],
};

const signInNeeded = () => new ApiError(401, 'CLIENT_SIGN_IN', 'Enter the code we email you to open this page.');

function fakeApi(over: Partial<ClientViewApi> = {}): ClientViewApi {
  return {
    view: vi.fn(async () => VIEW),
    helpVideo: vi.fn(async () => null),
    requestCode: vi.fn(async () => ({ sent: true as const })),
    verify: vi.fn(async () => undefined),
    signOut: vi.fn(async () => undefined),
    minutesPdf: vi.fn(async () => ({ blob: new Blob(['%PDF']), fileName: 'minutes-kick-off.pdf' })),
    inspection: vi.fn(async (id: string) => ({ ...REPORT, id })),
    inspectionPdf: vi.fn(async () => ({ blob: new Blob(['%PDF']), fileName: 'inspection-rig-daily-check-2026-10-27.pdf' })),
    ...over,
  };
}

const show = (api: ClientViewApi, link = 'LINK') =>
  render(
    <MemoryRouter initialEntries={[`/client/${link}`]}>
      <Routes>
        <Route path="/client/:token" element={<ClientViewScreen api={api} />} />
      </Routes>
    </MemoryRouter>,
  );

beforeEach(() => {
  document.head.querySelectorAll('meta[name="referrer"]').forEach((m) => m.remove());
  sessionStorage.clear();
});
afterEach(() => vi.restoreAllMocks());

const stored = () => JSON.stringify({ ...sessionStorage });
const signInNeededApi = () => fakeApi({ view: vi.fn(async () => Promise.reject(signInNeeded())) });

/** Asks for a code on the email step and waits for the code step. */
async function askForCode(user = userEvent.setup()) {
  await user.type(await screen.findByLabelText('Email address'), 'fatma@client.example');
  await user.click(screen.getByRole('button', { name: 'Email me a code' }));
  return screen.findByLabelText('6-digit code');
}

describe('the client page’s code step, like the staff sign-in', () => {
  const signInFirst = () => {
    let signedIn = false;
    return fakeApi({
      view: vi.fn(async () => (signedIn ? VIEW : Promise.reject(signInNeeded()))),
      verify: vi.fn(async () => {
        signedIn = true;
      }),
    });
  };

  it('keeps the code step after the page is reloaded: remembered for this browser tab, never in the address', async () => {
    const user = userEvent.setup();
    show(signInNeededApi());
    await askForCode(user);
    cleanup(); // the page is reloaded 25 s later
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 25_000);
    const api = signInFirst();
    show(api);
    const box = await screen.findByLabelText('6-digit code');
    expect(screen.getByRole('heading', { name: 'Check your email' })).toBeInTheDocument();
    expect(screen.getByText((_, el) => el?.tagName === 'P' && /^If fatma@client\.example can open this page/.test(el.textContent ?? ''))).toBeInTheDocument();
    // The wait for another code carries on where it was.
    expect(screen.getByRole('button', { name: /send a new code/i }).textContent).toMatch(/^Send a new code in 3[45]\u00a0s$/);
    expect(window.location.href).not.toContain('fatma');
    expect(JSON.stringify({ ...localStorage })).not.toContain('fatma@client.example');
    expect(stored()).not.toContain('LINK'); // the private link itself is never stored
    await user.type(box, '482913');
    await user.click(screen.getByRole('button', { name: 'Open the project' }));
    expect(api.verify).toHaveBeenCalledWith('fatma@client.example', '482913');
    expect(await screen.findByRole('heading', { level: 1, name: 'Rig 7 Inspection' })).toBeInTheDocument();
    // Signed in: the step is forgotten.
    expect(stored()).not.toContain('fatma@client.example');
  });

  it('remembers the step for its own link only', async () => {
    show(signInNeededApi());
    await askForCode();
    cleanup();
    show(signInNeededApi(), 'OTHER');
    expect(await screen.findByLabelText('Email address')).toHaveValue('');
  });

  it('forgets the step on “Use a different email”, and after ten minutes', async () => {
    const user = userEvent.setup();
    show(signInNeededApi());
    await askForCode(user);
    await user.click(screen.getByRole('button', { name: 'Use a different email' }));
    cleanup();
    show(signInNeededApi());
    expect(await screen.findByLabelText('Email address')).toBeInTheDocument();
    await askForCode(user);
    cleanup();
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 11 * 60_000);
    show(signInNeededApi());
    expect(await screen.findByLabelText('Email address')).toBeInTheDocument();
  });

  it('asked again within a minute, says no new code was sent and how long to wait — and still takes the code already sent', async () => {
    const user = userEvent.setup();
    const api = signInFirst();
    api.requestCode = vi.fn(async () => ({ sent: false as const, retryAfterSeconds: 42 }));
    show(api);
    const box = await askForCode(user);
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent(
      'You asked for a code less than a minute ago, so we haven’t sent another. Check your email — and your spam folder — or ask again in 42 s.',
    );
    expect(status.textContent).toContain('42\u00a0s.'); // the number and its unit never split across lines
    expect(screen.getByRole('button', { name: /send a new code/i }).textContent).toMatch(/^Send a new code in 4[12]\u00a0s$/);
    await user.type(box, '482913');
    await user.click(screen.getByRole('button', { name: 'Open the project' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Rig 7 Inspection' })).toBeInTheDocument();
  });

  it('a new code sent from the code step says so: use the newest one', async () => {
    const user = userEvent.setup();
    show(signInNeededApi());
    await askForCode(user);
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 61_000);
    await user.click(await screen.findByRole('button', { name: 'Send a new code' }));
    expect(await screen.findByRole('status')).toHaveTextContent('We’ve sent a new code. Use the newest one — the earlier code no longer works.');
  });
});

describe('the client page', () => {
  it('asks for the email first, showing nothing of the project and none of the staff app', async () => {
    show(fakeApi({ view: vi.fn(async () => Promise.reject(signInNeeded())) }));
    expect(await screen.findByRole('heading', { name: 'View a shared project' })).toBeInTheDocument();
    expect(screen.getByLabelText('Email address')).toBeInTheDocument();
    expect(screen.queryByText(/Rig 7/)).toBeNull();
    for (const staff of ['Dashboard', 'Kanban Board', 'Projects', 'My Tasks', 'Chat']) expect(screen.queryByRole('link', { name: staff })).toBeNull();
    // The MICO360 wordmark: the coloured one on light, the white one in dark mode (as the staff app does).
    const logos = screen.getAllByAltText('MICO360 Tasks') as HTMLImageElement[];
    expect(logos.map((l) => [l.getAttribute('src')!.includes('logo-w'), l.className.includes('dark:hidden') || l.className.includes('dark:block')])).toEqual([
      [false, true],
      [true, true],
    ]);
  });

  it('emails a code, then opens the page with it', async () => {
    const user = userEvent.setup();
    let signedIn = false;
    const api = fakeApi({
      view: vi.fn(async () => (signedIn ? VIEW : Promise.reject(signInNeeded()))),
      verify: vi.fn(async () => {
        signedIn = true;
      }),
    });
    show(api);
    await user.type(await screen.findByLabelText('Email address'), 'fatma@client.example');
    await user.click(screen.getByRole('button', { name: 'Email me a code' }));
    expect(api.requestCode).toHaveBeenCalledWith('fatma@client.example');
    // Worded so it never says whether the address is on the list.
    expect(await screen.findByText((_, el) => el?.tagName === 'P' && /^If fatma@client\.example can open this page, we’ve emailed it a 6-digit code/.test(el.textContent ?? ''))).toBeInTheDocument();
    await user.type(screen.getByLabelText('6-digit code'), '482913');
    await user.click(screen.getByRole('button', { name: 'Open the project' }));
    expect(api.verify).toHaveBeenCalledWith('fatma@client.example', '482913');
    expect(await screen.findByRole('heading', { level: 1, name: 'Rig 7 Inspection' })).toBeInTheDocument();
  });

  it('takes a pasted code with the spaces and line break it was copied with', async () => {
    const user = userEvent.setup();
    const api = fakeApi({ view: vi.fn(async () => Promise.reject(signInNeeded())) });
    show(api);
    await user.type(await screen.findByLabelText('Email address'), 'fatma@client.example');
    await user.click(screen.getByRole('button', { name: 'Email me a code' }));
    const box = await screen.findByLabelText('6-digit code');
    // As copied from the plain-text email (indented, then a line break), and as written "482 913".
    for (const pasted of ['    482913\n', '482 913']) {
      await user.clear(box);
      await user.click(box);
      await user.paste(pasted);
      expect(box).toHaveValue('482913');
    }
    await user.click(screen.getByRole('button', { name: 'Open the project' }));
    expect(api.verify).toHaveBeenCalledWith('fatma@client.example', '482913');
  });

  it('says plainly when a code didn’t work, and keeps the code box ready for another try', async () => {
    const user = userEvent.setup();
    const refusal = 'That code didn’t work. Use the email address this page was shared with and the newest code we sent.';
    const api = fakeApi({
      view: vi.fn(async () => Promise.reject(signInNeeded())),
      verify: vi.fn(async () => Promise.reject(new ApiError(401, 'CLIENT_CODE_INVALID', refusal))),
    });
    show(api);
    await user.type(await screen.findByLabelText('Email address'), 'someone@else.example');
    await user.click(screen.getByRole('button', { name: 'Email me a code' }));
    const box = await screen.findByLabelText('6-digit code');
    await user.type(box, '111111');
    await user.click(screen.getByRole('button', { name: 'Open the project' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(refusal);
    expect(box).toHaveAttribute('aria-invalid', 'true');
  });

  it('a link that has ended (removed, replaced, archived) gets one friendly message and no form', async () => {
    show(fakeApi({ view: vi.fn(async () => Promise.reject(new ApiError(404, 'CLIENT_LINK_ENDED', 'anything the server says'))) }));
    expect(await screen.findByRole('heading', { name: 'This link no longer works' })).toBeInTheDocument();
    expect(screen.getByText('If you still need access, ask the person who shared the project with you to send a new one.')).toBeInTheDocument();
    expect(screen.queryByLabelText('Email address')).toBeNull();
  });

  it('shows progress, the timeline with today, the shared milestones and tasks in plain words, and the minutes', async () => {
    show(fakeApi());
    expect(await screen.findByRole('heading', { level: 1, name: 'Rig 7 Inspection' })).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Project progress' })).toHaveAttribute('aria-valuenow', '38');
    expect(screen.getByText('38%')).toBeInTheDocument();
    const timeline = screen.getByRole('region', { name: 'Timeline' });
    expect(within(timeline).getByText('1 Oct 2026')).toBeInTheDocument();
    expect(within(timeline).getByText('20 Nov 2026')).toBeInTheDocument();
    expect(within(timeline).getByText(/Today/)).toBeInTheDocument();
    const milestones = screen.getByRole('region', { name: 'Milestones' });
    // An Arabic title keeps its own direction (bdi) but starts on the same side as the rest of the row.
    expect(within(milestones).getByText('مسح الموقع').tagName).toBe('BDI');
    expect(within(milestones).getByText('مسح الموقع').closest('[dir="auto"]')).toBeNull();
    expect(within(milestones).getByText('Done')).toBeInTheDocument();
    const tasks = screen.getByRole('region', { name: 'Tasks' });
    expect(within(tasks).getByText('Install sensors')).toBeInTheDocument();
    expect(within(tasks).getByText('Due 2 Nov 2026')).toBeInTheDocument();
    expect(within(tasks).getByText('No due date')).toBeInTheDocument();
    const minutes = screen.getByRole('region', { name: 'Meeting minutes' });
    // Each meeting's title is a heading holding the button that opens or closes it (no <summary>).
    const heading = within(minutes).getByRole('heading', { level: 3, name: /Kick-off/ });
    const toggle = within(heading).getByRole('button', { name: /Kick-off/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(minutes.querySelector('summary, details')).toBeNull();
    expect(within(minutes).getByText('Agreed the plan.')).toBeInTheDocument();
    expect(within(minutes).getByRole('button', { name: 'Download the minutes of Kick-off (PDF)' })).toBeInTheDocument();
  });

  it('shows each shared task’s and milestone’s number as the chip, before its title (owner, 4 Nov: 1.22.3)', async () => {
    show(fakeApi());
    const milestones = await screen.findByRole('region', { name: 'Milestones' });
    const mark = within(milestones).getByText('RIG-1');
    expect(mark).toHaveAttribute('data-task-key', 'RIG-1');
    expect(mark.compareDocumentPosition(within(milestones).getByText('مسح الموقع')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const tasks = screen.getByRole('region', { name: 'Tasks' });
    expect(within(tasks).getByText('RIG-2')).toHaveAttribute('data-task-key', 'RIG-2');
    expect(within(tasks).getByText('Report draft').closest('li')!.querySelector('[data-task-key]')).toBeNull();
  });

  it('lets each line of the minutes take its own direction, so an Arabic line among English ones reads right', async () => {
    const summary = ['Agreed the plan.', 'تم الاتفاق على الخطة.'].join('\n');
    show(fakeApi({ view: vi.fn(async () => ({ ...VIEW, minutes: [{ ...VIEW.minutes[0]!, content: { ...VIEW.minutes[0]!.content, summary } }] })) }));
    const text = await screen.findByText((_, el) => el?.tagName === 'P' && el.textContent === summary);
    expect(text.className).toContain('[unicode-bidi:plaintext]');
    expect(within(screen.getByRole('region', { name: 'Meeting minutes' })).getByText('Three rigs.').className).toContain('[unicode-bidi:plaintext]');
  });

  it('keeps the minutes at a readable width on a wide screen (about 75 characters a line)', async () => {
    show(fakeApi());
    const minutes = await screen.findByRole('region', { name: 'Meeting minutes' });
    let measure: HTMLElement | null = within(minutes).getByText('Agreed the plan.');
    while (measure && !measure.className.includes('max-w-[75ch]')) measure = measure.parentElement;
    expect(measure).not.toBeNull();
    expect(measure).toContainElement(within(minutes).getByText('Start 1 Oct'));
  });

  it('gives the footer link a finger-sized target', async () => {
    show(fakeApi());
    await screen.findByRole('heading', { level: 1, name: 'Rig 7 Inspection' });
    expect(screen.getByRole('link', { name: 'Privacy notice' }).className).toMatch(/(^|\s)tap(\s|$)/);
  });

  it('links to the privacy notice written for clients, on every step (owner, 30 Oct)', async () => {
    show(fakeApi());
    await screen.findByRole('heading', { level: 1, name: 'Rig 7 Inspection' });
    expect(screen.getByRole('link', { name: 'Privacy notice' })).toHaveAttribute('href', '/privacy/client');
    cleanup();
    show(signInNeededApi());
    await screen.findByLabelText('Email address');
    expect(screen.getByRole('link', { name: 'Privacy notice' })).toHaveAttribute('href', '/privacy/client');
  });

  it('says when the page was read: "Updated 26 Oct 2026, 12:00", in the company time zone and the 24-hour clock (owner, 30 Oct)', async () => {
    show(fakeApi());
    await screen.findByRole('heading', { level: 1, name: 'Rig 7 Inspection' });
    const updated = screen.getByText((_, el) => el?.tagName === 'P' && /^Updated /.test(el.textContent ?? ''));
    expect(updated).toHaveTextContent('Updated 26 Oct 2026, 12:00');
    expect(updated.querySelector('time')).toHaveAttribute('dateTime', '2026-10-26T08:00:00.000Z');
  });

  it('marks a late task and a late milestone "Late" in words (not by colour alone); a waiting task is just in progress (owner, 30 Oct)', async () => {
    show(
      fakeApi({
        view: vi.fn(async () => ({
          ...VIEW,
          milestones: [{ title: 'Handover', status: 'Not started', dueDate: '2026-10-20', late: true }],
          tasks: [
            { title: 'Pressure test', status: 'In progress', dueDate: '2026-10-22', late: true },
            { title: 'Handed in', status: 'In progress', dueDate: '2026-10-21', late: false },
          ],
        })),
      }),
    );
    const tasks = await screen.findByRole('region', { name: 'Tasks' });
    const row = (name: string, within_: HTMLElement) => within(within_).getByText(name).closest('li')!;
    expect(row('Pressure test', tasks)).toHaveTextContent('Late');
    expect(row('Handed in', tasks)).not.toHaveTextContent('Late');
    expect(row('Handover', screen.getByRole('region', { name: 'Milestones' }))).toHaveTextContent('Late');
  });

  it('opens and closes a meeting’s minutes with its heading button', async () => {
    const user = userEvent.setup();
    show(fakeApi());
    const toggle = await screen.findByRole('button', { name: /Kick-off/, expanded: true });
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('Agreed the plan.')).toBeNull();
    await user.click(toggle);
    expect(screen.getByText('Agreed the plan.')).toBeInTheDocument();
  });

  it('downloads the client copy of the minutes', async () => {
    const user = userEvent.setup();
    const api = fakeApi();
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    show(api);
    await user.click(await screen.findByRole('button', { name: 'Download the minutes of Kick-off (PDF)' }));
    expect(api.minutesPdf).toHaveBeenCalledWith('m1');
  });

  it('lists the reports shared with the client; one opened shows its items, signatures and PDF', async () => {
    const user = userEvent.setup();
    const api = fakeApi();
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    show(api);
    const section = await screen.findByRole('region', { name: 'Inspection reports' });
    const toggle = within(section).getByRole('button', { name: /^Rig daily check/ });
    // The newest is opened, so it (alone) is read in full.
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(within(section).getAllByText('1 failed').length).toBeGreaterThan(0);
    expect((await within(section).findAllByText('Gauge read high', { exact: false })).length).toBeGreaterThan(0);
    expect(within(section).getAllByText('Ivan Inspector').length).toBeGreaterThan(0);
    expect(within(section).getByText('Not signed', { exact: false })).toBeInTheDocument();
    // Signed when, as the company's clock says it (the PDF says the same).
    expect(within(section).getByText(/Signed 27 Oct 2026, 11:30/)).toBeInTheDocument();
    expect(api.inspection).toHaveBeenCalledTimes(1);
    expect(api.inspection).toHaveBeenCalledWith('i1');
    await user.click(within(section).getByRole('button', { name: 'Download the inspection report Rig daily check (PDF)' }));
    expect(api.inspectionPdf).toHaveBeenCalledWith('i1');
    // Another one is read when it is opened.
    await user.click(within(section).getByRole('button', { name: /^Deck check/ }));
    await waitFor(() => expect(api.inspection).toHaveBeenCalledWith('i2'));
  });

  it('says which revision a reopened and signed-again report is', async () => {
    show(fakeApi());
    const section = await screen.findByRole('region', { name: 'Inspection reports' });
    expect(within(section).getAllByText(/Revision 2 · reopened on 27 Oct 2026/).length).toBeGreaterThan(0);
    expect(within(section).queryByText(/Revision 1/)).toBeNull();
  });

  it('a report that can’t be read when opened says so, with a way to try again', async () => {
    const user = userEvent.setup();
    const inspection = vi.fn().mockRejectedValueOnce(new TypeError('Failed to fetch')).mockImplementation(async (id: string) => ({ ...REPORT, id }));
    show(fakeApi({ inspection }));
    const section = await screen.findByRole('region', { name: 'Inspection reports' });
    expect(await within(section).findByText('Couldn’t load this report.', { exact: false })).toBeInTheDocument();
    await user.click(within(section).getByRole('button', { name: 'Try again' }));
    expect((await within(section).findAllByText('Gauge read high', { exact: false })).length).toBeGreaterThan(0);
  });

  it('says so when nothing has been shared yet (and has no reports section without any)', async () => {
    show(fakeApi({ view: vi.fn(async () => ({ ...VIEW, milestones: [], tasks: [], minutes: [], inspections: [] })) }));
    expect(await screen.findByText('No milestones have been shared yet.')).toBeInTheDocument();
    expect(screen.getByText('No tasks have been shared yet.')).toBeInTheDocument();
    expect(screen.getByText('No meeting minutes have been shared yet.')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Inspection reports' })).toBeNull();
    expect(screen.queryByText(/inspection reports/i)).toBeNull();
  });

  it('signs this device out', async () => {
    const user = userEvent.setup();
    const api = fakeApi();
    show(api);
    await user.click(await screen.findByRole('button', { name: 'Sign out' }));
    expect(api.signOut).toHaveBeenCalled();
    expect(await screen.findByLabelText('Email address')).toBeInTheDocument();
  });

  it('never sends its address on as a referrer', async () => {
    show(fakeApi());
    await screen.findByRole('heading', { level: 1, name: 'Rig 7 Inspection' });
    await waitFor(() => expect(document.head.querySelector('meta[name="referrer"]')).toHaveAttribute('content', 'no-referrer'));
  });
});

describe('the client page — companies', () => {
  const loaded = () => screen.findByRole('heading', { level: 1, name: 'Rig 7 Inspection' });
  /** "Shared by {company}" (the name in its own <bdi>). */
  const sharedBy = (name: string) => screen.getByText((_, el) => el?.tagName === 'SPAN' && el.textContent === `Shared by ${name}`);

  it('one company: the client page is unchanged (MICO360 Tasks logo, no company line)', async () => {
    show(fakeApi({ view: vi.fn(async () => ({ ...VIEW, company: null })) }));
    await loaded();
    expect(screen.getAllByRole('img', { name: 'MICO360 Tasks' }).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Shared by/)).toBeNull();
  });

  it('an older server without the field: unchanged too', async () => {
    show(fakeApi());
    await loaded();
    expect(screen.getAllByRole('img', { name: 'MICO360 Tasks' }).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Shared by/)).toBeNull();
  });

  it('several companies: the main company’s logo and name', async () => {
    show(fakeApi({ view: vi.fn(async () => ({ ...VIEW, company: { name: 'Alpha Co', logoUrl: '/uploads/companies/a/logo.png' } })) }));
    await loaded();
    expect(screen.getByRole('img', { name: 'Alpha Co' })).toHaveAttribute('src', expect.stringContaining('/uploads/companies/a/logo.png'));
    expect(sharedBy('Alpha Co')).toBeInTheDocument();
    expect(screen.getByText('Alpha Co', { selector: 'bdi' })).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: 'MICO360 Tasks' })).toBeNull();
  });

  it('a company without a logo keeps the built-in logo with its own name', async () => {
    show(fakeApi({ view: vi.fn(async () => ({ ...VIEW, company: { name: 'Beta Co', logoUrl: null } })) }));
    await loaded();
    const logos = screen.getAllByRole('img', { name: 'Beta Co' });
    expect(logos.length).toBeGreaterThan(0);
    for (const l of logos) expect(l).toHaveAttribute('src', expect.stringMatching(/logo/));
    expect(sharedBy('Beta Co')).toBeInTheDocument();
  });

  it('a logo that can’t be loaded gives way to the built-in one, still named for the company', async () => {
    show(fakeApi({ view: vi.fn(async () => ({ ...VIEW, company: { name: 'Alpha Co', logoUrl: '/uploads/companies/a/gone.png' } })) }));
    await loaded();
    fireEvent.error(screen.getByRole('img', { name: 'Alpha Co' }));
    const logos = screen.getAllByRole('img', { name: 'Alpha Co' });
    for (const l of logos) expect(l.getAttribute('src')).not.toContain('gone.png');
  });
});

describe('"How to use this page" (24 Dec 2026)', () => {
  const VIDEO = 'https://www.youtube.com/watch?v=abcdefghijk';
  const NAME = /How to use this page/;

  it('is on the sign-in card and on the project; it opens the video in a new tab and never passes the private link on', async () => {
    const helpVideo = vi.fn(async () => VIDEO);
    show(fakeApi({ helpVideo, view: vi.fn(async () => Promise.reject(signInNeeded())) }));
    await screen.findByLabelText('Email address');
    const link = await screen.findByRole('link', { name: NAME });
    expect(link).toHaveAttribute('href', VIDEO);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    cleanup();
    show(fakeApi({ helpVideo }));
    await screen.findByRole('heading', { level: 1, name: 'Rig 7 Inspection' });
    expect(await screen.findByRole('link', { name: NAME })).toHaveAttribute('href', VIDEO);
  });

  it('no video, a failed read or an address that isn’t https: no link, and the page is as before', async () => {
    for (const helpVideo of [vi.fn(async () => null), vi.fn(async () => Promise.reject(new Error('offline'))), vi.fn(async () => 'javascript:alert(1)')]) {
      show(fakeApi({ helpVideo }));
      await screen.findByRole('heading', { level: 1, name: 'Rig 7 Inspection' });
      await waitFor(() => expect(helpVideo).toHaveBeenCalled());
      expect(screen.queryByRole('link', { name: NAME })).toBeNull();
      cleanup();
    }
  });

  it('an ended link shows no help link', async () => {
    show(fakeApi({ helpVideo: vi.fn(async () => VIDEO), view: vi.fn(async () => Promise.reject(new ApiError(410, 'CLIENT_LINK_ENDED', 'Ended'))) }));
    await screen.findByText('This link no longer works');
    expect(screen.queryByRole('link', { name: NAME })).toBeNull();
  });
});

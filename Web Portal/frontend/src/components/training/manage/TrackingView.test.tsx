import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError } from '../../../lib/api-client';
import { windowWidth } from '../../../test/window-width';
import { ReportsTab } from './ReportsTab';
import { fakeTrainingApi, remindProgress, trackList, trackPerson, trackRow, type FakeTrainingApi } from './test-api';
import { renderManage } from './test-render';

let api: FakeTrainingApi;
const fake = vi.hoisted(() => ({ api: null as FakeTrainingApi | null }));
vi.mock('../../../api/training', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../api/training')>()),
  trainingApi: (await import('./test-api')).followFake(() => fake.api),
}));
const downloads = vi.hoisted(() => ({ calls: [] as string[] }));
vi.mock('../../../lib/download', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../lib/download')>();
  return { ...real, downloadBlob: (name: string) => downloads.calls.push(name) };
});

const ROWS = [
  trackRow(),
  trackRow({ userId: 'u-mia', name: 'Mia Manager', courseId: 'c2', courseTitle: 'Meetings basics', status: 'NOT_STARTED', overdue: false, mandatory: false, progressPct: 0, lessonsDone: 0, lessonsLeft: 5, dueDay: null, daysLate: 0, lastActivityAt: null }),
  trackRow({ userId: 'u-omar', name: 'Omar Office', status: 'COMPLETED', overdue: false, progressPct: 100, lessonsDone: 5, lessonsLeft: 0, skip: 'completed' }),
  trackRow({ userId: 'u-lee', name: 'Lee Learner', skip: 'today', lastReminded: { at: '2026-11-05T06:00:00Z', automatic: false } }),
];
beforeEach(() => {
  api = fake.api = fakeTrainingApi();
  downloads.calls = [];
  api.tracking.mockResolvedValue(trackList(ROWS));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const table = () => screen.findByRole('table', { name: 'People and courses' });
const last = <T,>(m: { mock: { calls: T[][] } }) => m.mock.calls.at(-1)![0];

describe('Learning Hub tracking: people and courses', () => {
  it('opens on the list: person, course, status, progress, lessons done and left, due, last activity, last reminded', async () => {
    renderManage(<ReportsTab />);
    const rows = within(await table()).getAllByRole('row');
    expect(rows[1]).toHaveTextContent(/Sam Shared.*Alpha Co · Field.*Tasks basics.*Mandatory.*In progress.*Overdue.*40%.*2 done · 3 left.*1 Nov.*4 days late.*3 Nov.*Never/);
    expect(rows[2]).toHaveTextContent(/Mia Manager.*Meetings basics.*Optional.*Not started.*0%.*0 done · 5 left/);
    expect(rows[3]).toHaveTextContent(/Omar Office.*Completed.*100%/);
    expect(rows[4]).toHaveTextContent(/Lee Learner.*By hand.*Reminded today/);
    expect(api.report).not.toHaveBeenCalled();
  });

  it('the totals are filters: Overdue shows only overdue, pressed again shows everyone', async () => {
    renderManage(<ReportsTab />);
    const tile = await screen.findByRole('button', { name: 'Overdue: 2' });
    await userEvent.click(tile);
    await waitFor(() => expect(last(api.tracking)).toMatchObject({ status: 'overdue' }));
    expect(screen.getByRole('combobox', { name: 'Status' })).toHaveValue('overdue');
    await userEvent.click(screen.getByRole('button', { name: 'Overdue: 2' }));
    await waitFor(() => expect(last(api.tracking)).not.toHaveProperty('status'));
  });

  it('company, department, employee and course narrow the list; Clear filters takes them all off', async () => {
    renderManage(<ReportsTab />);
    await table();
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: 'Company' }), 'co-a');
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Department' }), 'd1');
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Course' }), 'c1');
    await waitFor(() => expect(last(api.tracking)).toMatchObject({ companyId: 'co-a', departmentId: 'd1', courseId: 'c1', page: 1 }));
    await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    await waitFor(() => expect(last(api.tracking)).toEqual({ sort: 'attention', dir: 'asc', page: 1 }));
  });

  it('a column heading sorts, and turns the order round', async () => {
    renderManage(<ReportsTab />);
    await userEvent.click(within(await table()).getByRole('button', { name: /Progress/ }));
    await waitFor(() => expect(last(api.tracking)).toMatchObject({ sort: 'progress', dir: 'asc' }));
    await userEvent.click(within(await table()).getByRole('button', { name: /Progress/ }));
    await waitFor(() => expect(last(api.tracking)).toMatchObject({ sort: 'progress', dir: 'desc' }));
  });

  it('refreshes by itself every 30 seconds', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderManage(<ReportsTab />);
    await table();
    const before = api.tracking.mock.calls.length;
    await act(() => vi.advanceTimersByTimeAsync(30_500));
    expect(api.tracking.mock.calls.length).toBeGreaterThan(before);
  });

  it('pages of the list', async () => {
    api.tracking.mockResolvedValue(trackList(ROWS, { total: 120 }));
    renderManage(<ReportsTab />);
    expect(await screen.findByText('Page 1 of 3')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(last(api.tracking)).toMatchObject({ page: 2 }));
  });

  it('one person: the preview, a message, sent, and the result', async () => {
    renderManage(<ReportsTab />);
    await userEvent.click(await screen.findByRole('button', { name: 'Send a reminder to Sam Shared about Tasks basics' }));
    const dialog = await screen.findByRole('dialog', { name: 'Send a course reminder' });
    expect(await within(dialog).findByText(/1 person gets one message/)).toBeInTheDocument();
    expect(api.remindPreview).toHaveBeenCalledWith({ rows: [{ userId: 'u-sam', courseId: 'c1' }] });
    await userEvent.type(within(dialog).getByRole('textbox', { name: /Your message/ }), 'Please finish by Sunday');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send to 1 person' }));
    expect(api.remind).toHaveBeenCalledWith({ rows: [{ userId: 'u-sam', courseId: 'c1' }] }, 'Please finish by Sunday');
    expect(await within(dialog).findByText('Reminder sent to 1 person.')).toBeInTheDocument();
  });

  it('ticked rows: only those that can be reminded, and the page’s box ticks them all', async () => {
    renderManage(<ReportsTab />);
    const t = await table();
    expect(within(t).getByRole('checkbox', { name: 'Choose Omar Office, Tasks basics' })).toBeDisabled();
    expect(within(t).getByRole('checkbox', { name: 'Choose Lee Learner, Tasks basics' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Send reminder' })).toBeDisabled();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Choose this page' }));
    await userEvent.click(screen.getByRole('button', { name: 'Send reminder (2)' }));
    await waitFor(() => expect(api.remindPreview).toHaveBeenCalledWith({ rows: [{ userId: 'u-sam', courseId: 'c1' }, { userId: 'u-mia', courseId: 'c2' }] }));
  });

  it('the whole list: asks with the filters, not the rows; who is left out is said', async () => {
    api.remindPreview.mockResolvedValue({ people: 30, courses: 41, emailOn: false, skipped: [{ reason: 'completed', count: 12 }, { reason: 'today', count: 3 }] });
    api.tracking.mockResolvedValue(trackList(ROWS, { total: 120 }));
    renderManage(<ReportsTab />);
    await userEvent.click(await screen.findByRole('button', { name: 'Overdue: 2' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Choose the whole list (120 rows)' }));
    await userEvent.click(screen.getByRole('button', { name: 'Send reminder' }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText(/30 people each get one message/)).toHaveTextContent('no email is sent');
    expect(api.remindPreview).toHaveBeenCalledWith({ filter: { status: 'overdue' } });
    expect(within(dialog).getByText('12: already completed the course')).toBeInTheDocument();
    expect(within(dialog).getByText('3: already reminded today')).toBeInTheDocument();
  });

  it('a big sending: how far it is, then failures by name', async () => {
    api.remind.mockResolvedValue(remindProgress({ people: 30, done: false, sent: 10 }));
    api.remindProgress.mockResolvedValue(remindProgress({ people: 30, sent: 28, skipped: 1, failed: 1, failedNames: ['Sam Shared'] }));
    renderManage(<ReportsTab />);
    await userEvent.click(await screen.findByRole('button', { name: 'Send a reminder to Sam Shared about Tasks basics' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Send to 1 person' }));
    expect(await within(dialog).findByText('Reminder sent to 28 people.')).toBeInTheDocument();
    expect(within(dialog).getByRole('alert')).toHaveTextContent('1 person couldn’t be reminded: Sam Shared');
  });

  it('nobody to remind: said, and Send is off; a refusal shows the server’s words', async () => {
    api.remindPreview.mockResolvedValueOnce({ people: 0, courses: 0, emailOn: true, skipped: [{ reason: 'today', count: 1 }] });
    renderManage(<ReportsTab />);
    const remind = await screen.findByRole('button', { name: 'Send a reminder to Sam Shared about Tasks basics' });
    await userEvent.click(remind);
    let dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('Nobody here can be reminded now.')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Send to 0 people' })).toBeDisabled();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    api.remind.mockRejectedValue(new ApiError(409, 'NOBODY_TO_REMIND', 'Everyone here has already been reminded today.'));
    await userEvent.click(remind);
    dialog = await screen.findByRole('dialog');
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Send to 1 person' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Everyone here has already been reminded today.');
  });

  it('a person opens all their courses, with lessons by module, and files of just them', async () => {
    api.trackingPerson.mockResolvedValue(trackPerson());
    renderManage(<ReportsTab />);
    await userEvent.click(await screen.findByRole('button', { name: 'Sam Shared: all courses' }));
    const dialog = await screen.findByRole('dialog', { name: 'Sam Shared' });
    expect(await within(dialog).findByText('2 done · 1 left')).toBeInTheDocument();
    expect(within(dialog).getByText('Finish a task').closest('li')).toHaveTextContent('Not done');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Excel' }));
    await waitFor(() => expect(api.trackingFile).toHaveBeenCalledWith({ userId: 'u-sam' }, 'xlsx'));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remind about 1 course' }));
    expect(await screen.findByRole('dialog', { name: 'Send a course reminder' })).toBeInTheDocument();
  });

  it('a course shows everyone who has it', async () => {
    renderManage(<ReportsTab />);
    await userEvent.click((await screen.findAllByRole('button', { name: 'Tasks basics: everyone who has it' }))[0]!);
    await waitFor(() => expect(last(api.tracking)).toMatchObject({ courseId: 'c1' }));
  });

  it('Excel and PDF carry the filters, the search and the order', async () => {
    renderManage(<ReportsTab />);
    await table();
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: 'Company' }), 'co-a');
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search by name or course' }), 'sam');
    await userEvent.click(screen.getByRole('button', { name: 'Excel' }));
    await waitFor(() => expect(api.trackingFile).toHaveBeenCalledWith({ companyId: 'co-a', q: 'sam', sort: 'attention', dir: 'asc' }, 'xlsx'));
    await waitFor(() => expect(downloads.calls).toHaveLength(1));
  });

  it('a project manager sees the list and never the reminder controls', async () => {
    api.tracking.mockResolvedValue(trackList(ROWS, { scope: 'TEAM', canRemind: false }));
    renderManage(<ReportsTab readOnly />);
    await table();
    expect(screen.getByText('People in projects you manage')).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('button', { name: /^(remind|send)/i })).toBeNull();
  });

  it('on a phone: cards, and the filters behind a button', async () => {
    windowWidth(390);
    renderManage(<ReportsTab />);
    const cards = await screen.findByRole('list', { name: 'People and courses' });
    expect(within(cards).getAllByRole('listitem')[0]).toHaveTextContent(/Sam Shared.*Tasks basics.*In progress.*40%/);
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByRole('combobox', { name: 'Company' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Filters' }));
    expect(screen.getByRole('combobox', { name: 'Company' })).toBeInTheDocument();
  });

  it('nobody matches: said; a problem offers another try', async () => {
    api.tracking.mockResolvedValue(trackList([]));
    const view = renderManage(<ReportsTab />);
    expect(await screen.findByText('Nobody matches these filters.')).toBeInTheDocument();
    view.unmount();
    api.tracking.mockRejectedValue(new Error('x'));
    renderManage(<ReportsTab />);
    expect(await screen.findByRole('button', { name: "Retry" })).toBeInTheDocument();
  });
});

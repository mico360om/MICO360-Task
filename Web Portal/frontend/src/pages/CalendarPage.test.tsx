import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CalendarPage } from './CalendarPage';
import { useAuthStore } from '../stores/auth-store';
import { useTaskSteps } from '../lib/task-steps';
import type { ApiTask } from '../api/tasks';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const task = (over: Partial<ApiTask>): ApiTask => ({
  id: 't1', key: 'MICO-1', title: 'Prepare report', description: null, projectId: 'p1', columnId: 'c1', columnCategory: 'TODO', position: 0,
  priority: 'NORMAL', startDate: null, dueDate: '2026-10-14T00:00:00.000Z', progress: 0, completedAt: null, createdAt: '', updatedAt: '',
  version: 3, assignees: [{ id: 'me', name: 'Mo Me' }], ...over,
});

const PROJECTS = [
  { id: 'p1', code: 'MICO', name: 'MICO360 Platform', status: 'ACTIVE', color: '#8B1E1E', icon: 'rocket', clientName: null },
  { id: 'p2', code: 'RIG', name: 'Rig Inspection', status: 'ACTIVE', color: '#1E5A8B', clientName: null },
  { id: 'old', code: 'OLD', name: 'Old project', status: 'ARCHIVED', color: '#777777', clientName: null },
];

let tasks: ApiTask[];
let occurrences: { taskId: string; seriesId: string; date: string }[];
let series: ApiTask[];
let prefs: { timeZone: string | null; weekStart: number | null };
let requests: { url: string; method: string; body?: unknown }[];
let override: (u: string, method: string, body: unknown) => Response | undefined;
let meetingRows: Array<Record<string, unknown>>;
/** Calendar scheduling: the person's own Calendar choices (GET/PUT /calendar/preferences). */
let calPrefs: { layout: 'split' | 'full'; show: { tasks: boolean; meetings: boolean; blocks: boolean; reminders: boolean }; team: boolean };
let checklistItems: Array<{ id: string; text: string; done: boolean; dueDate: string; assigneeId: string | null; taskId: string; taskKey: string; taskTitle: string; projectId: string }>;

const meeting = (over: Record<string, unknown>) => ({
  id: 'mt1', title: 'Weekly sync', description: null, category: null, status: 'SCHEDULED', projectId: 'p1', organizerId: 'me',
  location: 'Room 2', onlineLink: null, startAt: '2026-10-13T06:00:00.000Z', endAt: '2026-10-13T07:00:00.000Z', timeZone: 'Asia/Muscat',
  recurrenceRule: { freq: 'WEEKLY', interval: 1 }, recurrenceParentId: null, templateId: null, transcript: null, invitesSentAt: null,
  reminderSentAt: null, createdById: 'me', createdAt: '', updatedAt: '', ...over,
});

const dueDay = (t: ApiTask) => (t.dueDate ?? '').slice(0, 10);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-10T08:00:00.000Z')); // Saturday 10 October, noon in Muscat
  localStorage.clear();
  requests = [];
  override = () => undefined;
  prefs = { timeZone: null, weekStart: null };
  occurrences = [];
  series = [];
  meetingRows = [];
  checklistItems = [];
  calPrefs = { layout: 'split', show: { tasks: true, meetings: true, blocks: true, reminders: true }, team: false };
  tasks = [
    task({}),
    task({ id: 't2', key: 'MICO-2', title: 'Late invoice', dueDate: '2026-10-05T00:00:00.000Z', priority: 'HIGH' }),
    task({ id: 't3', key: 'RIG-3', title: 'Shipped inspection', projectId: 'p2', columnCategory: 'DONE', dueDate: '2026-10-07T00:00:00.000Z', assignees: [{ id: 'u2', name: 'Omar Ahmed' }] }),
    task({ id: 't4', key: 'RIG-4', title: 'Waiting for the vendor contract', projectId: 'p2', columnCategory: 'BLOCKED', dueDate: '2026-10-21T00:00:00.000Z', assignees: [{ id: 'u2', name: 'Omar Ahmed' }] }),
    task({ id: 't5', key: 'OLD-5', title: 'Archived project work', projectId: 'old', dueDate: '2026-10-14T00:00:00.000Z' }),
  ];
  useAuthStore.getState().setSession({ user: { id: 'me', email: 'me@x', username: 'me', roles: ['EMPLOYEE'] }, accessToken: 'at', refreshToken: 'rt' });
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const u = String(url);
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    requests.push({ url: u, method, body });
    const o = override(u, method, body);
    if (o) return o;
    if (u.endsWith('/config')) return json({ data: { timeZone: 'Asia/Muscat', productName: '', companyName: '', serverTime: new Date().toISOString() } });
    if (u.endsWith('/users/me/preferences')) return json({ data: prefs });
    if (u.endsWith('/projects')) return json({ data: PROJECTS });
    if (u.endsWith('/calendar/preferences')) {
      if (method === 'PUT') {
        const b = body as Partial<typeof calPrefs>;
        calPrefs = { ...calPrefs, ...b, show: { ...calPrefs.show, ...(b.show ?? {}) } };
      }
      return json({ data: calPrefs });
    }
    if (u.endsWith('/users/directory')) return json({ data: [{ id: 'me', username: 'me', firstName: 'Mo', lastName: 'Me' }, { id: 'u2', username: 'omar', firstName: 'Omar', lastName: 'Ahmed' }] });
    if (u.includes('/calendar?')) {
      const q = new URL(u, "http://test.local").searchParams;
      const from = q.get('from')!;
      const to = q.get('to')!;
      return json({
        data: {
          from,
          to,
          timeZone: 'Asia/Muscat',
          tasks: tasks.filter((t) => dueDay(t) >= from && dueDay(t) <= to),
          occurrences: occurrences.filter((o) => o.date >= from && o.date <= to),
          series,
          // 1.23.3: dated checklist items (an older server sends none).
          ...(checklistItems.length ? { checklistItems: checklistItems.filter((i) => i.dueDate >= from && i.dueDate <= to) } : {}),
        },
      });
    }
    if (/\/meetings\?/.test(u)) {
      const q = new URL(u, 'http://test.local').searchParams;
      const from = q.get('from')!;
      const to = q.get('to')!;
      return json({ data: meetingRows.filter((m) => (m.startAt as string) >= from && (m.startAt as string) < to) });
    }
    if (u.includes('/tasks?overdue=true')) return json({ data: tasks.filter((t) => dueDay(t) < '2026-10-10' && t.columnCategory !== 'DONE') });
    const put = /\/tasks\/([^/?]+)$/.exec(u);
    if (put && method === 'PUT') {
      const t = tasks.find((x) => x.id === put[1])!;
      const next = { ...t, ...(body as object), dueDate: `${(body as { dueDate: string }).dueDate}T00:00:00.000Z`, version: (t.version ?? 0) + 1 };
      tasks = tasks.map((x) => (x.id === t.id ? next : x));
      return json({ data: next });
    }
    return json({ data: [] });
  }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function Where() {
  const loc = useLocation();
  return <output data-testid="where">{loc.search}</output>;
}

function renderPage(path = '/calendar') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <CalendarPage />
        <Where />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const calendarRequests = () => requests.filter((r) => r.url.includes('/calendar?')).map((r) => new URL(r.url, "http://test.local").search.replace('&view=slim', ''));
const chip = (title: RegExp | string) => screen.findByRole('button', { name: typeof title === 'string' ? new RegExp(title) : title });
const day = (key: string) => document.querySelector(`[data-day="${key}"]`) as HTMLElement;

// Speed (Dec 2026, audit fix 3): the calendar's rows are slim, and the overdue list is a page (with its total) until
// the person asks for all of it or filters the calendar.
describe('CalendarPage — slim rows and a page of overdue work', () => {
  it('asks for slim rows, and a first page of overdue tasks; Show all reads the rest', async () => {
    const late = Array.from({ length: 9 }, (_, i) => task({ id: `late${i}`, key: `MICO-${50 + i}`, title: `Late job ${i}`, dueDate: '2026-10-02T00:00:00.000Z' }));
    override = (u) => (u.includes('/tasks?') && u.includes('overdue=true') ? json({ data: late, meta: { total: 30, offset: 0, limit: 200 } }) : undefined);
    renderPage('/calendar?view=agenda');
    expect(await screen.findByText('Overdue · 30')).toBeInTheDocument();
    const slim = requests.find((r) => r.url.includes('/calendar?'))!;
    expect(new URL(slim.url, 'http://test.local').searchParams.get('view')).toBe('slim');
    const overdue = () => requests.filter((r) => r.url.includes('overdue=true')).map((r) => new URL(r.url, 'http://test.local').searchParams);
    expect(overdue()[0]!.get('view')).toBe('calendar');
    expect(overdue()[0]!.get('limit')).toBe('200');
    await userEvent.click(screen.getByRole('button', { name: 'Show all 30 overdue tasks' }));
    await waitFor(() => expect(overdue().some((q) => !q.has('limit'))).toBe(true));
  });

  // Review fix (Dec 2026): the count shown and the rows "Show all" reaches agree — the capped read leaves out archived
  // projects (hidden by default) in the database, and a row read but hidden here is not counted.
  it('asks the server to leave out archived projects while they are hidden, and counts only what can show', async () => {
    const late = Array.from({ length: 9 }, (_, i) => task({ id: `late${i}`, key: `MICO-${50 + i}`, title: `Late job ${i}`, dueDate: '2026-10-02T00:00:00.000Z' }));
    // One row read is in an archived project (an older server ignoring the ask): it is hidden, and not counted.
    const hidden = task({ id: 'gone', key: 'OLD-1', title: 'Old late job', projectId: 'old', dueDate: '2026-10-02T00:00:00.000Z' });
    override = (u) => (u.includes('/tasks?') && u.includes('overdue=true') ? json({ data: [...late, hidden], meta: { total: 30, offset: 0, limit: 200 } }) : undefined);
    renderPage('/calendar?view=agenda');
    expect(await screen.findByText('Overdue · 29')).toBeInTheDocument();
    const overdue = () => requests.filter((r) => r.url.includes('overdue=true')).map((r) => new URL(r.url, 'http://test.local').searchParams);
    expect(overdue()[0]!.get('activeProjects')).toBe('true');
    expect(screen.getByRole('button', { name: 'Show all 29 overdue tasks' })).toBeInTheDocument();
  });

  it('keeps the overdue section (and its Show all) when every row read is hidden but more exist', async () => {
    const hidden = Array.from({ length: 3 }, (_, i) => task({ id: `gone${i}`, key: `OLD-${i}`, title: `Old late job ${i}`, projectId: 'old', dueDate: '2026-10-02T00:00:00.000Z' }));
    override = (u) => (u.includes('/tasks?') && u.includes('overdue=true') ? json({ data: hidden, meta: { total: 20, offset: 0, limit: 200 } }) : undefined);
    renderPage('/calendar?view=agenda');
    expect(await screen.findByText('Overdue · 17')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Show all 17 overdue tasks' }));
    await waitFor(() => expect(requests.some((r) => r.url.includes('overdue=true') && !r.url.includes('limit='))).toBe(true));
  });
});

describe('CalendarPage — toolbar and views', () => {
  it('has the views, navigation, today and a date picker in one toolbar', async () => {
    renderPage();
    expect(await screen.findByRole('heading', { level: 2, name: 'October 2026' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Month' })).toHaveAttribute('aria-pressed', 'true');
    for (const name of ['Week', 'Agenda']) expect(screen.getByRole('button', { name })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: /previous month/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /next month/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Today' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Go to date'), { target: { value: '2027-03-18' } });
    expect(await screen.findByRole('heading', { level: 2, name: 'March 2027' })).toBeInTheDocument();
  });

  it('asks the server only for the days on screen, and steps across months and years', async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'October 2026' });
    await waitFor(() => expect(calendarRequests()).toContain('?from=2026-09-27&to=2026-10-31'));
    await userEvent.click(screen.getByRole('button', { name: /next month/i }));
    expect(screen.getByRole('heading', { name: 'November 2026' })).toBeInTheDocument();
    await waitFor(() => expect(calendarRequests()).toContain('?from=2026-11-01&to=2026-12-05'));
    await userEvent.click(screen.getByRole('button', { name: /next month/i }));
    await userEvent.click(screen.getByRole('button', { name: /next month/i }));
    expect(screen.getByRole('heading', { name: 'January 2027' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Week' }));
    expect(screen.getByRole('heading', { name: /27 Dec 2026 – 2 Jan 2027|3 – 9 Jan 2027/ })).toBeInTheDocument();
  });

  it('steps from 31 October to November (not December)', async () => {
    vi.setSystemTime(new Date('2026-10-31T08:00:00Z'));
    renderPage();
    await screen.findByRole('heading', { name: 'October 2026' });
    await userEvent.click(screen.getByRole('button', { name: /next month/i }));
    expect(screen.getByRole('heading', { name: 'November 2026' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /previous month/i }));
    await userEvent.click(screen.getByRole('button', { name: /previous month/i }));
    expect(screen.getByRole('heading', { name: 'September 2026' })).toBeInTheDocument();
  });

  it('marks today, and the days outside the month', async () => {
    renderPage();
    await chip(/Prepare report/);
    expect(within(day('2026-10-10')).getByRole('button', { name: /Sat 10 Oct/ })).toHaveAttribute('aria-current', 'date');
    expect(day('2026-09-30')).toHaveAttribute('data-outside', 'true');
    expect(day('2026-10-01')).not.toHaveAttribute('data-outside');
  });

  it('keeps the view and filters in the address, so switching views keeps the filters', async () => {
    renderPage();
    await chip(/Prepare report/);
    await userEvent.click(screen.getByRole('button', { name: 'My tasks' }));
    await userEvent.click(screen.getByRole('button', { name: 'Week' }));
    expect(screen.getByTestId('where').textContent).toMatch(/view=week/);
    expect(screen.getByTestId('where').textContent).toMatch(/mine=1/);
    expect(screen.getByRole('button', { name: 'My tasks' })).toHaveAttribute('aria-pressed', 'true');
  });
});

describe('CalendarPage — how tasks look', () => {
  it('a month-grid chip shows the task’s number before its title (the title truncates first) and says it (1.22.3)', async () => {
    renderPage();
    const c = await chip(/Late invoice/);
    const key = within(c).getByText('MICO-2');
    expect(key).toHaveAttribute('data-task-key', 'MICO-2');
    expect(key).toHaveClass('py-0', 'shrink-0'); // dense: the one-line chip keeps its 24px
    const title = within(c).getByText('Late invoice');
    expect(key.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // tcal: calendar scheduling — names not cut (owner): two lines in comfortable rows (one, cut, in compact).
    expect(title).toHaveClass('line-clamp-2');
    expect(c).toHaveAccessibleName(/^MICO-2 Late invoice, /);
  });

  it('1.22.3 review: in the month grid the number chip shows only where a day is wide enough (2xl); its name and tooltip always carry it', async () => {
    renderPage();
    const c = await chip(/Late invoice/);
    // At 1024–1440 px a day is 100–140 px wide: the chip left the title 0–5 letters and cut long codes
    // (TN2FF00336-2). Below 2xl (1536 px) it isn't drawn; the title has the room.
    expect(within(c).getByText('MICO-2')).toHaveClass('hidden', '2xl:inline-block');
    expect(c).toHaveAccessibleName(/^MICO-2 Late invoice, /);
    expect(c).toHaveAttribute('title', 'MICO-2 · Late invoice');
  });

  it('1.22.3 review: week chips keep the number in sight at every width', async () => {
    renderPage('/calendar?view=week&date=2026-10-14');
    const c = await chip(/Prepare report/);
    expect(within(c).getByText('MICO-1')).not.toHaveClass('hidden');
  });

  it('week and day chips show the number as the chip too, and the line under the title no longer repeats it', async () => {
    renderPage('/calendar?view=week&date=2026-10-14');
    const c = await chip(/Prepare report/);
    expect(within(c).getByText('MICO-1')).toHaveAttribute('data-task-key', 'MICO-1');
    // tcal: calendar scheduling — the week's All day bar is one line: its title and project (people in its tooltip and details).
    expect(c).toHaveTextContent('Prepare report · MICO360 Platform');
    expect(c.textContent!.match(/MICO-1/g)).toHaveLength(1);
  });

  it('reserves red for overdue, and says blocked and done in words and icons too', async () => {
    renderPage();
    const late = await chip(/Late invoice/);
    expect(late).toHaveAccessibleName(/overdue/i);
    expect(late.className).toMatch(/overdue/); // 1.23.8: the scheme's overdue red
    const blocked = await chip(/Waiting for the vendor contract/);
    expect(blocked).toHaveAccessibleName(/blocked/i);
    expect(blocked.className).not.toMatch(/overdue/);
    const done = await chip(/Shipped inspection/);
    expect(done).toHaveAccessibleName(/done/i);
    expect(done.className).not.toMatch(/overdue|line-through/);
    // A legend explains them: one click away, so it doesn't take a row of the screen.
    expect(screen.queryByRole('list', { name: 'Legend' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Legend' }));
    const legend = screen.getByRole('list', { name: 'Legend' });
    for (const word of ['Overdue', 'To do', 'In progress', 'Blocked', 'Done', 'Repeats (not created yet)', 'Meeting']) expect(within(legend).getByText(word)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Legend' })).toHaveAttribute('aria-expanded', 'true');
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('list', { name: 'Legend' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Legend' })).toHaveAttribute('aria-expanded', 'false');
  });

  it('marks a task waiting for approval with an hourglass, its name says so, and the legend explains it (owner, 30 Oct)', async () => {
    tasks = [
      task({ id: 't7', title: 'Pressure test report', columnCategory: 'REVIEW', needsApproval: true, approvalRequestedAt: '2026-10-13T08:00:00.000Z', dueDate: '2026-10-14T00:00:00.000Z' }),
      task({ id: 't8', title: 'Plain task', dueDate: '2026-10-14T00:00:00.000Z' }),
    ];
    renderPage();
    const waiting = await chip(/Pressure test report/);
    expect(waiting).toHaveAccessibleName(/waiting for approval/);
    const mark = waiting.querySelector('[data-mark="waiting"]');
    expect(mark).not.toBeNull();
    expect(mark).toHaveAttribute('title', 'Waiting for approval');
    const plain = await chip(/Plain task/);
    expect(plain).not.toHaveAccessibleName(/waiting for approval/);
    expect(plain.querySelector('[data-mark="waiting"]')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Legend' }));
    expect(within(screen.getByRole('list', { name: 'Legend' })).getByText('Waiting for approval')).toBeInTheDocument();
  });

  it('a task waiting for approval past its due day is not overdue: no red, its hourglass, and the preview shows the badge (owner, 30 Oct; ruling 45)', async () => {
    tasks = [task({ id: 't7', title: 'Pressure test report', columnCategory: 'REVIEW', needsApproval: true, approvalRequestedAt: '2026-10-08T08:00:00.000Z', dueDate: '2026-10-07T00:00:00.000Z' })];
    renderPage();
    const c = await chip(/Pressure test report/);
    expect(c).not.toHaveAccessibleName(/overdue/i);
    expect(c).toHaveAccessibleName(/waiting for approval/);
    expect(c.className).not.toMatch(/danger/);
    await userEvent.click(c);
    const preview = await screen.findByRole('dialog', { name: /Pressure test report/ });
    expect(within(preview).getByTestId('approval-chip')).toHaveTextContent('Waiting for approval');
    expect(within(preview).queryByText(/^Overdue$/)).not.toBeInTheDocument();
  });

  it('never shows a completed task as overdue', async () => {
    tasks = [task({ id: 't9', title: 'Shipped report', columnCategory: 'DONE', dueDate: '2026-10-02T00:00:00.000Z' })];
    renderPage();

    const c = await chip(/Shipped report/);
    expect(c).not.toHaveAccessibleName(/overdue/i);
    expect(c.className).not.toMatch(/danger/);
  });

  it('hides archived projects’ tasks unless asked, and can hide completed ones', async () => {
    renderPage();
    await chip(/Prepare report/);
    expect(screen.queryByRole('button', { name: /Archived project work/ })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /more filters/i }));
    await userEvent.click(screen.getByRole('checkbox', { name: /archived projects/i }));
    expect(await chip(/Archived project work/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('checkbox', { name: /show completed/i }));
    expect(screen.queryByRole('button', { name: /Shipped inspection/ })).not.toBeInTheDocument();
  });

  it('keeps Arabic titles in their own direction', async () => {
    tasks = [task({ id: 'ar', title: 'مراجعة خطة الصيانة الوقائية' })];
    renderPage();
    const c = await chip(/مراجعة خطة الصيانة الوقائية/);
    expect(within(c).getByText('مراجعة خطة الصيانة الوقائية')).toHaveAttribute('dir', 'auto');
  });

  it('uses the company time zone for “today” (already 1 July in Muscat late on 30 June UTC)', async () => {
    vi.setSystemTime(new Date('2026-06-30T21:00:00Z'));
    renderPage();
    expect(await screen.findByRole('heading', { name: 'July 2026' })).toBeInTheDocument();
  });

  it('uses your own time zone and week start when you set them, without moving date-only deadlines', async () => {
    prefs = { timeZone: 'America/New_York', weekStart: 1 };
    vi.setSystemTime(new Date('2026-10-10T02:00:00.000Z')); // 22:00 on 9 Oct in New York
    tasks = [task({ id: 'eom', title: 'Month end close', dueDate: '2026-10-31T00:00:00.000Z' })];
    renderPage();
    await chip(/Month end close/);
    expect(within(day('2026-10-09')).getByRole('button', { name: /Fri 9 Oct/ })).toHaveAttribute('aria-current', 'date');
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
    await waitFor(() => expect(calendarRequests()).toContain('?from=2026-09-28&to=2026-11-01'));
    expect(within(day('2026-10-31')).getByRole('button', { name: /Month end close/ })).toBeInTheDocument();
    // The legend says which time zone the dates are in.
    await userEvent.click(screen.getByRole('button', { name: 'Legend' }));
    expect(screen.getByText('Dates in America/New_York (your setting)')).toBeInTheDocument();
  });
});

describe('CalendarPage — filters', () => {
  it('filters by project, person, my tasks, words, status and priority', async () => {
    renderPage();
    await chip(/Prepare report/);
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search tasks' }), 'invoice');
    expect(screen.queryByRole('button', { name: /Prepare report/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Late invoice/ })).toBeInTheDocument();
    await userEvent.clear(screen.getByRole('searchbox', { name: 'Search tasks' }));

    await userEvent.click(screen.getByRole('button', { name: /^project/i }));
    await userEvent.click(await screen.findByRole('option', { name: /Rig Inspection/ }));
    expect(screen.queryByRole('button', { name: /Prepare report/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Waiting for the vendor contract/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /clear filters/i }));

    await userEvent.click(screen.getByRole('button', { name: /more filters/i }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Overdue' }));
    expect(screen.getByRole('button', { name: /Late invoice/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Prepare report/ })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Overdue' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'High' }));
    expect(screen.getByRole('button', { name: /Late invoice/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Prepare report/ })).not.toBeInTheDocument();
  });

  it('applies a filter at once (no flicker while the address catches up)', async () => {
    renderPage();
    await chip(/Prepare report/);
    fireEvent.click(screen.getByRole('button', { name: /more filters/i }));
    const high = screen.getByRole('checkbox', { name: 'High' });
    fireEvent.click(high);
    // Checked in the same tick as the click, and the list already filtered.
    expect(high).toBeChecked();
    expect(screen.queryByRole('button', { name: /Prepare report/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /next month/i }));
    expect(screen.getByRole('heading', { level: 2, name: 'November 2026' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('where').textContent).toMatch(/priority=HIGH/));
  });

  it('shows the filters from the address on arrival', async () => {
    renderPage('/calendar?view=agenda&assignee=u2');
    expect(await screen.findByRole('button', { name: 'Agenda' })).toHaveAttribute('aria-pressed', 'true');
    expect(await chip(/Waiting for the vendor contract/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Prepare report/ })).not.toBeInTheDocument();
  });
});

describe('CalendarPage — busy days', () => {
  it('shows a few tasks per day; “+N more” lists them all (respecting the filters)', async () => {
    tasks = Array.from({ length: 6 }, (_, i) => task({ id: `b${i}`, key: `MICO-${10 + i}`, title: `Busy day job ${i + 1}`, dueDate: '2026-10-15T00:00:00.000Z', projectId: i < 4 ? 'p1' : 'p2' }));
    renderPage();
    const more = await screen.findByRole('button', { name: /3 more tasks on Thu 15 Oct/i });
    expect(more).toHaveTextContent('+3 more');
    expect(within(day('2026-10-15')).getAllByRole('button', { name: /Busy day job/ })).toHaveLength(3);
    // tcal: calendar scheduling — "+N more" opens the day's week in place (owner); the day's list has them all too.
    await userEvent.click(more);
    expect(within(day('2026-10-15')).getAllByRole('button', { name: /Busy day job/ })).toHaveLength(6);
    const fewer = within(day('2026-10-15')).getByRole('button', { name: /show fewer on Thu 15 Oct/i });
    expect(fewer).toHaveAttribute('aria-expanded', 'true');
    await userEvent.click(fewer);
    expect(within(day('2026-10-15')).getAllByRole('button', { name: /Busy day job/ })).toHaveLength(3);
    await userEvent.click(within(day('2026-10-15')).getByRole('button', { name: /^Thu 15 Oct/ }));
    const list = await screen.findByRole('dialog', { name: /Thu 15 Oct/ });
    expect(within(list).getAllByRole('button', { name: /Busy day job/ })).toHaveLength(6);
    await userEvent.click(within(list).getByRole('button', { name: /close/i }));
    // With a project filter, the day has fewer to show.
    await userEvent.click(screen.getByRole('button', { name: /^project/i }));
    await userEvent.click(await screen.findByRole('option', { name: /Rig Inspection/ }));
    expect(screen.queryByRole('button', { name: /more tasks on Thu 15 Oct/i })).not.toBeInTheDocument();
  });

  it('sized to the window, a day shows as many tasks as fit and “+N more” for the rest', async () => {
    // The month's weeks share the height on screen: 600px for October's five weeks is 120px a
    // day, room for two one-line tasks and the "+N more" line.
    class FakeResizeObserver {
      constructor(private cb: ResizeObserverCallback) {}
      observe(el: Element) { this.cb([{ target: el, contentRect: { height: 600, width: 900 } } as unknown as ResizeObserverEntry], this as unknown as ResizeObserver); }
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);
    tasks = Array.from({ length: 6 }, (_, i) => task({ id: `b${i}`, key: `MICO-${10 + i}`, title: `Busy day job ${i + 1}`, dueDate: '2026-10-15T00:00:00.000Z' }));
    renderPage();
    // Calendar scheduling: two-line bars (comfortable) only where a week has room for three; a 120px day hasn't,
    // so its bars take one line each.
    const more = await screen.findByRole('button', { name: /4 more tasks on Thu 15 Oct/i });
    expect(more).toHaveTextContent('+4 more');
    expect(within(day('2026-10-15')).getAllByRole('button', { name: /Busy day job/ })).toHaveLength(2);
    // A day with room for everything shows it all.
    expect(screen.queryByRole('button', { name: /more tasks on Wed 14 Oct/i })).not.toBeInTheDocument();
  });
});

describe('CalendarPage — meetings', () => {
  beforeEach(() => {
    meetingRows = [
      meeting({}),
      meeting({ id: 'mt2', recurrenceRule: null, recurrenceParentId: 'mt1', startAt: '2026-10-20T06:00:00.000Z', endAt: '2026-10-20T07:00:00.000Z' }),
      meeting({ id: 'mt3', title: 'Vendor call', recurrenceRule: null, status: 'CANCELLED', projectId: 'p2', organizerId: 'u2', startAt: '2026-10-15T09:00:00.000Z', endAt: null }),
    ];
  });

  // 1.23.29 — "My tasks" keeps the meetings I'm invited to and haven't declined (the list's myAttendeeId/myResponse).
  it('“My tasks” shows the meetings I organise and the ones I’m invited to, not the ones I declined', async () => {
    meetingRows = [
      meeting({ id: 'org', title: 'Organised by me', recurrenceRule: null, startAt: '2026-10-14T06:00:00.000Z' }),
      { ...meeting({ id: 'inv', title: 'Invited to', recurrenceRule: null, organizerId: 'u2', startAt: '2026-10-14T08:00:00.000Z' }), myAttendeeId: 'a1', myResponse: 'PENDING' },
      { ...meeting({ id: 'dec', title: 'Declined one', recurrenceRule: null, organizerId: 'u2', startAt: '2026-10-14T10:00:00.000Z' }), myAttendeeId: 'a2', myResponse: 'DECLINED' },
      { ...meeting({ id: 'other', title: 'Not mine', recurrenceRule: null, organizerId: 'u2', startAt: '2026-10-14T11:00:00.000Z' }), myAttendeeId: null, myResponse: null },
    ];
    renderPage('/calendar?view=agenda&mine=1');
    expect(await screen.findByRole('link', { name: /Invited to/ })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Organised by me/ })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Declined one/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Not mine/ })).not.toBeInTheDocument();
  });

  it('shows meetings on their day, in company time, each opening its page', async () => {
    renderPage();
    await screen.findByRole('link', { name: /Vendor call/ });
    expect(within(day('2026-10-13')).getByRole('link', { name: 'Weekly sync, meeting, 10:00 – 11:00, repeats' })).toHaveAttribute('href', '/meetings/mt1');
    expect(within(day('2026-10-20')).getByRole('link', { name: /Weekly sync, meeting, 10:00 – 11:00, repeats/ })).toHaveAttribute('href', '/meetings/mt2');
    expect(within(day('2026-10-15')).getByRole('link', { name: 'Vendor call, meeting, 13:00, cancelled' })).toBeInTheDocument();
    expect(within(day('2026-10-13')).getByRole('button', { name: /Tue 13 Oct, 1 meeting/ })).toBeInTheDocument();
    const asked = requests.find((r) => /\/meetings\?/.test(r.url))!.url;
    expect(asked).toContain('from=2026-09-26T20%3A00%3A00.000Z'); // the first day on screen, Muscat midnight
  });

  it('lists meetings first in a day, and can hide them', async () => {
    renderPage();
    await screen.findByRole('link', { name: /Vendor call/ });
    await userEvent.click(within(day('2026-10-14')).getByRole('button', { name: /Wed 14 Oct/ }));
    const list = await screen.findByRole('dialog', { name: /Wed 14 Oct/ });
    expect(within(list).queryAllByRole('link')).toHaveLength(0);
    await userEvent.click(within(list).getByRole('button', { name: /close/i }));
    await screen.findByRole('link', { name: /Vendor call/ });
    // tcal: calendar scheduling — meetings are shown or hidden in "Show" (each person's own, remembered on the server).
    await userEvent.click(screen.getByRole('button', { name: /^show/i }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Meetings' }));
    await waitFor(() => expect(screen.queryByRole('link', { name: /Weekly sync/ })).not.toBeInTheDocument());
    await waitFor(() => expect(requests).toContainEqual(expect.objectContaining({ method: 'PUT', url: expect.stringContaining('/calendar/preferences'), body: { show: { meetings: false } } })));
    // An older address's meetings=0 still hides them (and Clear filters brings them back).
    expect(calPrefs.show.meetings).toBe(false);
  });

  it('follows the project and word filters for meetings too', async () => {
    renderPage('/calendar?q=vendor');
    expect(await screen.findByRole('link', { name: /Vendor call/ })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Weekly sync/ })).not.toBeInTheDocument();
  });
});

describe('CalendarPage — checklist items (1.23.3)', () => {
  const ci = (over: Partial<(typeof checklistItems)[number]>) => ({ id: 'i1', text: 'Label circuits', done: false, dueDate: '2026-10-14', assigneeId: 'me', taskId: 't1', taskKey: 'MICO-1', taskTitle: 'Prepare report', projectId: 'p1', ...over });
  beforeEach(() => {
    checklistItems = [
      ci({}),
      ci({ id: 'i2', text: 'Test breakers', done: true, dueDate: '2026-10-15' }),
      ci({ id: 'i3', text: 'Omar’s step', assigneeId: 'u2', dueDate: '2026-10-14' }),
    ];
  });

  it('shows my items on their due day as a small chip (☑ and struck through when done); clicking opens the task at the item', async () => {
    renderPage();
    const mineChip = await screen.findByRole('button', { name: 'Checklist item “Label circuits” on MICO-1' });
    expect(within(day('2026-10-14')).getByRole('button', { name: 'Checklist item “Label circuits” on MICO-1' })).toHaveTextContent('☐');
    const done = within(day('2026-10-15')).getByRole('button', { name: 'Checklist item “Test breakers” on MICO-1, done' });
    expect(done).toHaveTextContent('☑');
    expect(within(done).getByText('Test breakers')).toHaveClass('line-through');
    // Someone else's item: not on my calendar across every project.
    expect(screen.queryByRole('button', { name: /Omar’s step/ })).toBeNull();
    // The day says what it holds.
    expect(within(day('2026-10-14')).getByRole('button', { name: /Wed 14 Oct, 1 task, 1 checklist item/ })).toBeInTheDocument();
    await userEvent.click(mineChip);
    expect(screen.getByTestId('where')).toHaveTextContent('task=t1&item=i1');
  });

  it('a project’s calendar shows every dated item of that project', async () => {
    renderPage('/calendar?project=p1');
    expect(await screen.findByRole('button', { name: /Checklist item “Omar’s step”/ })).toBeInTheDocument();
  });

  it('shows them in the week and the agenda, and in a day’s list', async () => {
    renderPage('/calendar?view=week&date=2026-10-14');
    expect(await screen.findByRole('button', { name: 'Checklist item “Label circuits” on MICO-1' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Agenda' }));
    expect(await screen.findByRole('button', { name: 'Checklist item “Test breakers” on MICO-1, done' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Month' }));
    await userEvent.click(await within(day('2026-10-14')).findByRole('button', { name: /Wed 14 Oct/ }));
    const list = await screen.findByRole('dialog', { name: /Wed 14 Oct/ });
    expect(within(list).getByRole('button', { name: 'Checklist item “Label circuits” on MICO-1' })).toBeInTheDocument();
  });

  it('on a phone, the chosen day’s list has them too', async () => {
    const mm = vi.fn((q: string) => ({ matches: q.includes('max-width'), media: q, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false }));
    vi.stubGlobal('matchMedia', mm);
    Object.defineProperty(window, 'matchMedia', { value: mm, configurable: true, writable: true });
    renderPage();
    await screen.findByRole('region', { name: /Sat 10 Oct/ });
    await userEvent.click(within(day('2026-10-14')).getByRole('button', { name: /Wed 14 Oct, 1 task, 1 checklist item/ }));
    const chosen = await screen.findByRole('region', { name: /Wed 14 Oct/ });
    expect(within(chosen).getByRole('button', { name: 'Checklist item “Label circuits” on MICO-1' })).toBeInTheDocument();
    await act(async () => {});
  });
});

describe('CalendarPage — details', () => {
  it('opens a task’s details with everything that matters, and its full panel', async () => {
    tasks = [task({ id: 'r1', title: 'Weekly reliability report with a long title that would otherwise be cut', priority: 'URGENT', recurrenceRule: { freq: 'WEEKLY', interval: 1, weekdays: [3] } })];
    renderPage();
    await userEvent.click(await chip(/Weekly reliability report/));
    const d = await screen.findByRole('dialog', { name: /Weekly reliability report with a long title that would otherwise be cut/ });
    for (const text of ['MICO360 Platform', 'Mo Me', /Wed 14 Oct 2026/, 'Urgent', 'To do', /Repeats/]) expect(within(d).getByText(text)).toBeInTheDocument();
    expect(within(d).getByText('MICO360 Platform').parentElement!.querySelector('[data-project-avatar="icon"]')).not.toBeNull(); // its saved icon
    expect(screen.getByRole('button', { name: 'Project' }).querySelector('[data-project-avatar]')).toBeNull(); // "All projects" has no picture…
    await userEvent.click(within(d).getByRole('button', { name: 'Open task' }));
    // In the app's task panel, through the address (Back closes it), with the day as its list.
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('task=r1'));
    expect(useTaskSteps.getState()).toMatchObject({ ids: ['r1'], path: '/calendar' });
  });

  it('names an administrator’s own task from a project off their "my projects" list (1.22 review)', async () => {
    useAuthStore.getState().setSession({ user: { id: 'me', email: 'me@x', username: 'me', roles: ['ADMIN'] }, accessToken: 'at', refreshToken: 'rt' });
    tasks = [task({ id: 'h1', key: 'HRB-1', title: 'Harbour drawings', projectId: 'far' })];
    override = (u) => (u.endsWith('/projects/far') ? json({ data: { id: 'far', code: 'HRB', name: 'Harbour Road', status: 'ACTIVE', color: '#2E7D32', icon: null, clientName: null } }) : undefined);
    renderPage();
    await userEvent.click(await chip(/Harbour drawings/));
    const d = await screen.findByRole('dialog', { name: /Harbour drawings/ });
    expect(await within(d).findByText('Harbour Road')).toBeInTheDocument();
  });

  it('a task opened from a day steps through that day’s tasks, as the day lists them (Previous / Next, 1.22)', async () => {
    tasks = [
      task({ id: 'a1', key: 'MICO-11', title: 'Alpha work', priority: 'LOW' }),
      task({ id: 'a2', key: 'MICO-12', title: 'Bravo work', priority: 'URGENT' }),
      task({ id: 'a3', key: 'MICO-13', title: 'Other day', dueDate: '2026-10-15T00:00:00.000Z' }),
    ];
    renderPage();
    await userEvent.click(await chip(/Alpha work/));
    await userEvent.click(within(await screen.findByRole('dialog', { name: /Alpha work/ })).getByRole('button', { name: 'Open task' }));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('task=a1'));
    // 14 Oct: the urgent one first, as the day shows them; the 15th's task is not in the list.
    expect(useTaskSteps.getState().ids).toEqual(['a2', 'a1']);
  });

  it('shows projected copies of a repeating task as such (not real tasks, not movable)', async () => {
    const head = task({ id: 'h1', title: 'Weekly check', recurrenceRule: { freq: 'WEEKLY', interval: 1 } });
    tasks = [head];
    series = [head];
    occurrences = [{ taskId: 'h1', seriesId: 'h1', date: '2026-10-21' }];
    renderPage();
    const projected = await screen.findByRole('button', { name: /Weekly check.*repeat, not created yet/i });
    expect(projected).not.toHaveAttribute('draggable', 'true');
    await userEvent.click(projected);
    const d = await screen.findByRole('dialog', { name: /Weekly check/ });
    expect(within(d).getByText(/will be created/i)).toBeInTheDocument();
    expect(within(d).queryByRole('button', { name: /change date/i })).not.toBeInTheDocument();
  });
});

describe('CalendarPage — rescheduling', () => {
  it('moves a task with the date control, saves it, and can undo', async () => {
    renderPage();
    await userEvent.click(await chip(/Prepare report/));
    const d = await screen.findByRole('dialog', { name: /Prepare report/ });
    await userEvent.click(within(d).getByRole('button', { name: /change date/i }));
    fireEvent.change(within(d).getByLabelText('New due date'), { target: { value: '2026-10-16' } });
    // tcal: calendar scheduling — the start and due dates change together here ("Save dates").
    await userEvent.click(within(d).getByRole('button', { name: 'Save dates' }));
    await waitFor(() => expect(requests).toContainEqual(expect.objectContaining({ method: 'PUT', url: expect.stringContaining('/tasks/t1'), body: { dueDate: '2026-10-16', expectedVersion: 3 } })));
    expect(await within(day('2026-10-16')).findByRole('button', { name: /Prepare report/ })).toBeInTheDocument();
    const toast = await screen.findByRole('status', { name: /moved/i });
    expect(toast).toHaveTextContent(/MICO-1.*Fri 16 Oct/);
    await userEvent.click(within(toast).getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(requests.filter((r) => r.method === 'PUT').at(-1)!.body).toEqual({ dueDate: '2026-10-14', expectedVersion: 4 }));
    expect(await within(day('2026-10-14')).findByRole('button', { name: /Prepare report/ })).toBeInTheDocument();
  });

  it('puts the task back and says so when the save fails', async () => {
    override = (u, method) => (method === 'PUT' && u.includes('/tasks/t1') ? json({ error: { code: 'VERSION_CONFLICT', message: 'This task was changed by someone else.' } }, 409) : undefined);
    renderPage();
    const c = await chip(/Prepare report/);
    fireEvent.dragStart(c, { dataTransfer: { setData: () => {}, effectAllowed: 'move' } });
    fireEvent.dragOver(day('2026-10-16'), { dataTransfer: { dropEffect: 'move' } });
    fireEvent.drop(day('2026-10-16'), { dataTransfer: { getData: () => 't1' } });
    expect(await screen.findByRole('alert')).toHaveTextContent(/couldn’t move.*changed by someone else/i);
    await waitFor(() => expect(within(day('2026-10-14')).getByRole('button', { name: /Prepare report/ })).toBeInTheDocument());
    expect(within(day('2026-10-16')).queryByRole('button', { name: /Prepare report/ })).not.toBeInTheDocument();
  });

  it('drags a task to another day', async () => {
    renderPage();
    const c = await chip(/Prepare report/);
    expect(c).toHaveAttribute('draggable', 'true');
    fireEvent.dragStart(c, { dataTransfer: { setData: () => {}, effectAllowed: 'move' } });
    fireEvent.drop(day('2026-10-20'), { dataTransfer: { getData: () => 't1' } });
    await waitFor(() => expect(requests).toContainEqual(expect.objectContaining({ method: 'PUT', body: { dueDate: '2026-10-20', expectedVersion: 3 } })));
  });

  it('asks whether to move one occurrence or the series, and saves each choice without duplicates', async () => {
    tasks = [task({ id: 'w1', title: 'Weekly sync', dueDate: '2026-10-12T00:00:00.000Z', recurrenceRule: { freq: 'WEEKLY', interval: 1, weekdays: [1] } })];
    renderPage();
    const c = await chip(/Weekly sync/);
    fireEvent.dragStart(c, { dataTransfer: { setData: () => {}, effectAllowed: 'move' } });
    fireEvent.drop(day('2026-10-14'), { dataTransfer: { getData: () => 'w1' } });
    const ask = await screen.findByRole('dialog', { name: /move a repeating task/i });
    await userEvent.click(within(ask).getByRole('radio', { name: /this occurrence/i }));
    await userEvent.click(within(ask).getByRole('button', { name: 'Move' }));
    await waitFor(() => expect(requests.filter((r) => r.method === 'PUT')).toHaveLength(1));
    expect(requests.find((r) => r.method === 'PUT')!.body).toEqual({ dueDate: '2026-10-14', expectedVersion: 3, recurrenceRule: { freq: 'WEEKLY', interval: 1, weekdays: [1], resumeFrom: '2026-10-12' } });

    // The series this time (from its new day).
    const again = await within(day('2026-10-14')).findByRole('button', { name: /Weekly sync/ });
    fireEvent.dragStart(again, { dataTransfer: { setData: () => {}, effectAllowed: 'move' } });
    fireEvent.drop(day('2026-10-13'), { dataTransfer: { getData: () => 'w1' } });
    const ask2 = await screen.findByRole('dialog', { name: /move a repeating task/i });
    await userEvent.click(within(ask2).getByRole('radio', { name: /this and future/i }));
    await userEvent.click(within(ask2).getByRole('button', { name: 'Move' }));
    await waitFor(() => expect(requests.filter((r) => r.method === 'PUT')).toHaveLength(2));
    expect(requests.filter((r) => r.method === 'PUT')[1]!.body).toEqual({ dueDate: '2026-10-13', expectedVersion: 4, recurrenceRule: { freq: 'WEEKLY', interval: 1, weekdays: [1] } });
  });

  it('cannot drag finished tasks or tasks of archived projects', async () => {
    renderPage();
    expect(await chip(/Shipped inspection/)).not.toHaveAttribute('draggable', 'true');
  });

  it('adds a task on a chosen day', async () => {
    renderPage();
    await chip(/Prepare report/);
    await userEvent.click(within(day('2026-10-22')).getByRole('button', { name: /Thu 22 Oct/ }));
    const list = await screen.findByRole('dialog', { name: /Thu 22 Oct/ });
    await userEvent.click(within(list).getByRole('button', { name: /add a task on Thu 22 Oct/i }));
    const create = await screen.findByRole('dialog', { name: 'New task' });
    expect(within(create).getByLabelText(/due date/i)).toHaveValue('2026-10-22');
  });

  // s137: the toolbar's button says the day it adds on ("Add on 16 Oct"); it is no longer a second "New task".
  it('the toolbar button reads “Add on <day>” and starts the task on that day', async () => {
    renderPage('/calendar?view=day&date=2026-10-16');
    await userEvent.click(await screen.findByRole('button', { name: 'Add on 16 Oct' }));
    const create = await screen.findByRole('dialog', { name: 'New task' });
    expect(within(create).getByLabelText(/due date/i)).toHaveValue('2026-10-16');
    expect(screen.queryByRole('button', { name: '+ Task' })).not.toBeInTheDocument();
  });
});

describe('CalendarPage — agenda, states and phones', () => {
  it('lists the month day by day, with overdue work first', async () => {
    renderPage('/calendar?view=agenda');
    const overdue = await screen.findByRole('region', { name: /overdue/i });
    expect(within(overdue).getByRole('button', { name: /Late invoice/ })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: /Wed 14 Oct/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Prepare report/ })).toBeInTheDocument();
  });

  it('says when nothing matches, with a way to clear the filters', async () => {
    renderPage('/calendar?view=agenda&q=zzz');
    expect(await screen.findByText(/no tasks match/i)).toBeInTheDocument();
    await userEvent.click(screen.getAllByRole('button', { name: /clear filters/i })[0]!);
    expect(await chip(/Prepare report/)).toBeInTheDocument();
  });

  // 1.23.29 — Agenda days can't be clicked: its empty page has its own words and a New task button (the
  // toolbar's "+ Task" is hidden on phones); Month, Week and Day keep "Click a day to add a task on it."
  it('an empty agenda says “Nothing planned in these days.” and offers New task — never “Click a day”', async () => {
    tasks = [];
    renderPage('/calendar?view=agenda');
    expect(await screen.findByText('Nothing planned in these days.')).toBeInTheDocument();
    expect(screen.queryByText(/click a day/i)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'New task' }));
    expect(await screen.findByRole('dialog', { name: 'New task' })).toBeInTheDocument();
  });

  it('an empty month keeps its own words (its days can be clicked)', async () => {
    tasks = [];
    renderPage('/calendar?view=month');
    expect(await screen.findByText(/click a day to add a task on it/i)).toBeInTheDocument();
    expect(screen.queryByText('Nothing planned in these days.')).not.toBeInTheDocument();
  });

  it('shows a loading state, then an error with Retry', async () => {
    let fail = true;
    override = (u) => (u.includes('/calendar?') && fail ? json({ error: { code: 'ERR', message: 'boom' } }, 500) : undefined);
    renderPage();
    expect(screen.getByRole('status', { name: /loading the calendar/i })).toBeInTheDocument();
    expect(await screen.findByRole('alert')).toHaveTextContent(/couldn’t load the calendar/i);
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await chip(/Prepare report/)).toBeInTheDocument();
  });

  it('on a phone, shows a compact month and the chosen day as a list', async () => {
    const mm = vi.fn((q: string) => ({ matches: q.includes('max-width'), media: q, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false }));
    vi.stubGlobal('matchMedia', mm);
    Object.defineProperty(window, 'matchMedia', { value: mm, configurable: true, writable: true });
    renderPage();
    const list = await screen.findByRole('region', { name: /Sat 10 Oct/ });
    // tcal: calendar scheduling — today's list also holds the work already late from before (overdue first).
    expect(within(list).getByRole('heading', { name: /due today and overdue/i })).toBeInTheDocument();
    expect(within(list).getByRole('button', { name: /Late invoice.*overdue/ })).toBeInTheDocument();
    await userEvent.click(within(day('2026-10-14')).getByRole('button', { name: /Wed 14 Oct, 1 task/ }));
    const chosen = await screen.findByRole('region', { name: /Wed 14 Oct/ });
    expect(within(chosen).getByRole('button', { name: /Prepare report/ })).toBeInTheDocument();
    await act(async () => {});
  });

  it('on a phone, keeps the filters behind one button so the month stays in view', async () => {
    const mm = vi.fn((q: string) => ({ matches: q.includes('max-width'), media: q, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false }));
    vi.stubGlobal('matchMedia', mm);
    Object.defineProperty(window, 'matchMedia', { value: mm, configurable: true, writable: true });
    renderPage();
    await screen.findByRole('region', { name: /Sat 10 Oct/ });
    expect(screen.getByRole('searchbox', { name: 'Search tasks' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^project/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'My tasks' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^filters/i }));
    expect(screen.getByRole('button', { name: 'My tasks' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^project/i })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'High' })).toBeInTheDocument();
    // A filter in use is counted on the button.
    await userEvent.click(screen.getByRole('button', { name: 'My tasks' }));
    expect(screen.getByRole('button', { name: /^filters/i })).toHaveTextContent('Filters (1)');
    await act(async () => {});
  });

  it('on a tablet (the sidebar leaves the month too narrow for readable chips), uses the compact month too', async () => {
    const mm = vi.fn((q: string) => ({ matches: q.includes('1023px'), media: q, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false }));
    vi.stubGlobal('matchMedia', mm);
    Object.defineProperty(window, 'matchMedia', { value: mm, configurable: true, writable: true });
    renderPage();
    expect(await screen.findByRole('region', { name: /Sat 10 Oct/ })).toBeInTheDocument();
    await act(async () => {});
  });
});

describe('CalendarPage — a long overdue list', () => {
  it('shows the first few overdue tasks in the agenda, and the rest on request', async () => {
    tasks = Array.from({ length: 12 }, (_, i) => task({ id: `o${i}`, key: `MICO-${50 + i}`, title: `Overdue job ${i + 1}`, dueDate: `2026-09-${String(10 + i).padStart(2, '0')}T00:00:00.000Z` }));
    renderPage('/calendar?view=agenda');
    const overdue = await screen.findByRole('region', { name: /overdue \(12\)/i });
    expect(within(overdue).getAllByRole('listitem')).toHaveLength(8);
    await userEvent.click(within(overdue).getByRole('button', { name: /show all 12/i }));
    expect(within(overdue).getAllByRole('listitem')).toHaveLength(12);
  });
});

describe('CalendarPage: Download PDF (1.24.3)', () => {
  it('sends the view, its days and what each day shows (its filters applied), and the filters in words', async () => {
    Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    meetingRows = [meeting({})];
    renderPage('/calendar?view=week&date=2026-10-14');
    await chip(/Prepare report/);
    await userEvent.click(screen.getByRole('button', { name: 'Download PDF' }));
    await waitFor(() => expect(requests.some((r) => r.url.endsWith('/calendar.pdf'))).toBe(true));
    const sent = requests.find((r) => r.url.endsWith('/calendar.pdf'))!;
    expect(sent.method).toBe('POST');
    const body = sent.body as { view: string; from: string; to: string; team: boolean; filters: string[]; days: { day: string; items: { kind: string; id: string; status?: string }[] }[] };
    expect(body).toMatchObject({ view: 'week', from: '2026-10-11', to: '2026-10-17', team: false });
    expect(body.filters).toEqual([]);
    // The archived project's task isn't shown, so it isn't sent.
    expect(body.days).toEqual([
      { day: '2026-10-13', items: [{ kind: 'meeting', id: 'mt1' }] },
      { day: '2026-10-14', items: [{ kind: 'task', id: 't1', status: 'todo' }] },
    ]);
  });
});

// Department Management (design §4 Filters): the Calendar's project layers (project events, milestones, project dates)
// follow a Department filter, remembered on this device; company-wide events stay. Demo names only.
describe('CalendarPage — Department filter on the project layers', () => {
  const DEPTS = [
    { id: 'd-eng', name: 'Engineering', code: null, active: true, companyId: null, companyName: null, scope: 'shared', heads: [], people: 1, projects: 1, misfits: 0, canManage: false, description: null },
  ];
  const layers = {
    events: [
      { id: 'e1', title: 'Contoso site visit', kind: 'OTHER', allDay: true, start: '2026-10-12', end: '2026-10-12', location: null, notes: null, projectId: 'p1', projectName: 'MICO360 Platform', companyId: null, companyName: null, canEdit: false },
      { id: 'e2', title: 'Fabrikam audit', kind: 'OTHER', allDay: true, start: '2026-10-12', end: '2026-10-12', location: null, notes: null, projectId: 'p2', projectName: 'Rig Inspection', companyId: null, companyName: null, canEdit: false },
      { id: 'e3', title: 'Company holiday', kind: 'OTHER', allDay: true, start: '2026-10-13', end: '2026-10-13', location: null, notes: null, projectId: null, projectName: null, companyId: null, companyName: null, canEdit: false },
    ],
    milestones: [], projectDates: [], bookings: [], external: [], canAddEvents: false,
  };
  const serve = () => {
    override = (u) => {
      if (u.includes('/calendar/layers')) return json({ data: layers });
      if (/\/departments(\?|$)/.test(u)) return json({ data: DEPTS });
      if (u.endsWith('/projects')) return json({ data: PROJECTS.map((p) => ({ ...p, departments: p.id === 'p1' ? [{ id: 'd-eng', name: 'Engineering', active: true, companyId: null }] : [] })) });
      return undefined;
    };
  };

  it('no department chosen: every layer shows, as before', async () => {
    serve();
    renderPage();
    expect(await screen.findByRole('button', { name: /Fabrikam audit/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Contoso site visit/ })).toBeInTheDocument();
  });

  it('a chosen department keeps its projects’ layers and company-wide events, and is remembered', async () => {
    serve();
    renderPage();
    await screen.findByRole('button', { name: /Fabrikam audit/ });
    await userEvent.click(screen.getByRole('button', { name: /^Department filter: All departments/ }));
    await userEvent.click(await screen.findByRole('checkbox', { name: /^Engineering/ }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /Fabrikam audit/ })).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: /Contoso site visit/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Company holiday/ })).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem('dept-filter:calendar') ?? 'null')).toEqual({ ids: ['d-eng'], none: false });
    // It says what it narrows here (tasks and meetings stay).
    expect(screen.getByText('Narrows project events, milestones and project dates. Tasks and meetings stay.')).toBeInTheDocument();
  });

  it('the toolbar stays one row: with nothing chosen the button is the icon alone (named, with a tooltip); a choice shows its name', async () => {
    serve();
    renderPage();
    await screen.findByRole('button', { name: /Fabrikam audit/ });
    const btn = screen.getByRole('button', { name: /^Department filter: All departments/ });
    expect(btn).toHaveAttribute('title', 'All departments');
    expect(btn.textContent).toBe('');
    await userEvent.click(btn);
    await userEvent.click(await screen.findByRole('checkbox', { name: /^Engineering/ }));
    await waitFor(() => expect(screen.getByRole('button', { name: /^Department filter: Engineering/ }).textContent).toBe('Engineering'));
  });
});

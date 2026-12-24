import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { ProjectDetailPage } from './ProjectDetailPage';
import { useAuthStore } from '../stores/auth-store';
import { OVERDUE_CLASS, STATUS_CLASS } from '../lib/colour-classes';

// Live updates: a stand-in socket the test can send events through.
type Handler = (...a: unknown[]) => void;
const socketHandlers: Record<string, Handler> = {};
const fakeSocket = { on: vi.fn((ev: string, cb: Handler) => { socketHandlers[ev] = cb; }), emit: vi.fn(), connect: vi.fn(), disconnect: vi.fn() };
vi.mock('socket.io-client', () => ({ io: () => fakeSocket }));

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

const PROJECT = { id: 'p1', code: 'MICO', name: 'MICO Platform', description: 'Desc', clientName: null, status: 'ACTIVE', priority: 'HIGH', color: '#8B1E1E', ownerId: null, createdAt: '', updatedAt: '' };
const COLUMNS = [
  { id: 'c1', projectId: 'p1', name: 'To Do', category: 'TODO', position: 0, color: '#111', enabled: true },
  { id: 'c2', projectId: 'p1', name: 'Done', category: 'DONE', position: 1, color: '#222', enabled: true },
];
const task = (id: string, extra: Record<string, unknown>) => ({
  id, key: id.toUpperCase(), title: `Task ${id}`, description: null, projectId: 'p1', columnId: 'c1', position: 0, priority: 'NORMAL', startDate: null, dueDate: null, progress: 0, completedAt: null, createdAt: '', updatedAt: '', ...extra,
});

const at = (iso: string) => iso;
const pm = (id: string, extra: Record<string, unknown>) => ({
  id, title: `Meeting ${id}`, status: 'SCHEDULED', startAt: at('2026-10-06T06:00:00.000Z'), endAt: at('2026-10-06T07:00:00.000Z'), timeZone: 'Asia/Muscat',
  location: null, onlineLink: null, recurrenceRule: null, recurrenceParentId: null, organizerId: 'u1', seriesId: null, phase: 'upcoming',
  attendeeCount: 0, attendees: [], minutes: 'NONE', decisionCount: 0, openActionItemCount: 0, ...extra,
});
let overview: Record<string, unknown>;
let extraTasks: Record<string, unknown>[];
/** What the server says about the signed-in person and this project (undefined: an older server). */
let projectExtra: Record<string, unknown> = {};
let memberRole: 'MEMBER' | 'MANAGER' = 'MANAGER';
/** Set: how the server answers a team change (add, role, remove). */
let memberChange: ((method: string) => Response) | null = null;
/** GET /me/companies: how many active companies the site has (company fields show only from 2). */
let siteCompanyCount = 1;

let calls: string[] = [];
beforeEach(() => {
  calls = [];
  extraTasks = [];
  projectExtra = {};
  memberRole = 'MANAGER';
  memberChange = null;
  siteCompanyCount = 1;
  for (const k of Object.keys(socketHandlers)) delete socketHandlers[k];
  overview = {
    meetings: [
      pm('weekly', { title: 'Weekly sync', seriesId: 'weekly', recurrenceRule: { freq: 'WEEKLY', interval: 1 }, attendeeCount: 4, attendees: ['Mona M', 'Sara K', 'Omar A', 'Ali B'], openActionItemCount: 1 }),
      pm('kick', { title: 'Kick-off', status: 'COMPLETED', phase: 'completed', startAt: '2026-09-20T06:00:00.000Z', endAt: '2026-09-20T07:00:00.000Z', minutes: 'FINAL', decisionCount: 2 }),
      pm('off', { title: 'Vendor call', status: 'CANCELLED', phase: 'cancelled' }),
    ],
    decisions: [{ id: 'd1', text: 'Go live on 1 Nov', meetingId: 'kick', meetingTitle: 'Kick-off', at: '2026-09-20T06:30:00.000Z' }],
    actionItems: [
      { id: 'a1', description: 'Book the venue', status: 'OPEN', priority: 'HIGH', dueDate: '2026-09-28T00:00:00.000Z', overdue: true, assignee: { id: 'u7', name: 'Sara K' }, meetingId: 'kick', meetingTitle: 'Kick-off' },
    ],
    series: [{ id: 'weekly', title: 'Weekly sync', rule: { freq: 'WEEKLY', interval: 1 }, nextMeetingId: 'weekly', nextStartAt: '2026-10-06T06:00:00.000Z', upcoming: 1 }],
    stats: { upcoming: 1, ongoing: 0, completed: 1, cancelled: 1, nextMeetingId: 'weekly', openActionItems: 1, overdueActionItems: 1, decisions: 1 },
  };
  // A project MANAGER who is not an admin.
  useAuthStore.getState().setSession({ user: { id: 'u1', email: 'm@b.c', username: 'manager', roles: [] }, accessToken: 'at', refreshToken: 'rt' });
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-09-30T10:00:00Z')); // 14:00 on 30 Sep in Muscat
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const u = String(url);
    const method = init?.method ?? 'GET';
    calls.push(method === 'GET' ? u : `${method} ${u}`);
    if (u.endsWith('/config')) return json({ data: { timeZone: 'Asia/Muscat', productName: '', companyName: '', serverTime: '' } });
    if (u.endsWith('/me/companies')) return json({ data: { companies: [], primaryCompanyId: null, allArchived: false, siteCompanyCount } });
    if (u.includes('/client-shares')) return json({ data: [] });
    if (u.includes('/members') && method !== 'GET' && memberChange) return memberChange(method);
    if (u.includes('/members')) return json({ data: [{ id: 'u1', username: 'manager', email: '', firstName: 'Mona', lastName: 'M', role: memberRole }] });
    if (u.endsWith('/users/directory')) return json({ data: [
      { id: 'u1', username: 'manager', firstName: 'Mona', lastName: 'M', avatarUrl: null },
      { id: 'u7', username: 'sara', firstName: 'Sara', lastName: 'K', avatarUrl: null },
      { id: 'u8', username: 'layla', firstName: 'Layla', lastName: 'Gone', avatarUrl: null, active: false },
    ] });
    if (u.endsWith('/users')) return json({ error: { code: 'FORBIDDEN', message: 'Admins only' } }, 403);
    if (u.includes('/columns')) return json({ data: COLUMNS });
    if (u.endsWith('/meetings-overview') || u.endsWith('/meetings-overview?view=glance')) return json({ data: overview });
    if (u.endsWith('/projects/p1/inspections')) return json({ data: { inspections: [], canStart: true } });
    if (u.endsWith('/projects')) return json({ data: [PROJECT] });
    if (u.includes('/tasks')) return json({ data: [
      task('t1', { dueDate: '2026-09-30T00:00:00.000Z' }), // due today → not overdue
      task('t2', { dueDate: '2026-09-29T00:00:00.000Z' }), // yesterday → overdue
      task('t3', { dueDate: '2026-09-01T00:00:00.000Z', columnId: 'c2', columnCategory: 'DONE' }), // done → never overdue
      task('t4', { title: 'Go-live', isMilestone: true, dueDate: '2026-10-10T00:00:00.000Z', assignees: [{ id: 'u7', name: 'Sara K' }] }),
      ...extraTasks,
    ] });
    return json({ data: { ...PROJECT, ...projectExtra } });
  }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function renderPage(path = '/projects/p1') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <Routes>
          <Route path="/projects/:id" element={<ProjectDetailPage />} />
        </Routes>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

describe('ProjectDetailPage: Previous / Next project (1.22)', () => {
  it('steps to the next of the person’s projects from the header, keeping the tab', async () => {
    const base = fetch;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) =>
      String(url).endsWith('/projects') ? json({ data: [PROJECT, { ...PROJECT, id: 'p2', code: 'ZED', name: 'Zed works' }] }) : base(url, init)));
    renderPage('/projects/p1?tab=team');
    const steps = await screen.findByRole('navigation', { name: 'Step through projects' });
    expect(within(steps).getByRole('button', { name: 'Previous project' })).toBeDisabled();
    expect(within(steps).getByRole('button', { name: 'Next project' })).toBeEnabled();
  });
});

describe('ProjectDetailPage: Download PDF (24 Dec 2026)', () => {
  it('saves the whole project under the server’s name; a refusal is said in words', async () => {
    const saved: string[] = [];
    Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { saved.push(this.download); });
    const base = fetch;
    let busy = false;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (!String(url).endsWith('/projects/p1/export.pdf')) return base(url, init);
      return busy
        ? json({ error: { code: 'EXPORT_BUSY', message: 'Your last project PDF is still being made. Please wait for it to finish.' } }, 429)
        : new Response('%PDF', { status: 200, headers: { 'content-type': 'application/pdf', 'content-disposition': 'attachment; filename="mico-mico-platform-project.pdf"' } });
    }));
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Download PDF' }));
    await waitFor(() => expect(saved).toEqual(['mico-mico-platform-project.pdf']));
    busy = true;
    await userEvent.click(await screen.findByRole('button', { name: 'Download PDF' }));
    expect(await screen.findByText(/Your last project PDF is still being made/)).toBeInTheDocument();
    expect(saved).toHaveLength(1);
  });
});

describe('ProjectDetailPage: the dashboard', () => {
  it('gives the overview: milestones, deadlines, the manager, and the next meeting', async () => {
    renderPage();
    const marks = await screen.findByRole('region', { name: 'Milestones' });
    const goLive = await within(marks).findByRole('button', { name: 'Go-live' });
    expect(goLive).toBeInTheDocument();
    // 1.22.3: each milestone shows its number, the chip before the title.
    const mark = within(marks).getByText('T4');
    expect(mark).toHaveAttribute('data-task-key', 'T4');
    expect(mark.compareDocumentPosition(goLive) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(marks).getByText(/10 Oct 2026 · Due in 10 days/)).toBeInTheDocument();
    const soon = screen.getByRole('region', { name: 'Upcoming deadlines' });
    expect(within(soon).getByText('Task t2')).toBeInTheDocument(); // overdue, listed first
    expect(within(soon).getByText('T2')).toHaveAttribute('data-task-key', 'T2');
    expect(within(soon).getByText(/^Late/)).toBeInTheDocument();
    const team = screen.getByRole('region', { name: 'Team' });
    expect(within(team).getByText('Mona M')).toBeInTheDocument();
    const next = screen.getByRole('region', { name: 'Next meeting' });
    expect(await within(next).findByRole('link', { name: 'Weekly sync' })).toHaveAttribute('href', '/meetings/weekly');
    expect(within(next).getByText(/1 upcoming · 1 held · 1 open action item/)).toBeInTheDocument();
  });

  it('with nothing planned, “Next meeting” says so and names the last meeting held', async () => {
    overview = {
      ...overview,
      meetings: (overview.meetings as Array<{ id: string }>).filter((m) => m.id !== 'weekly'),
      stats: { ...(overview.stats as object), upcoming: 0, nextMeetingId: null },
    };
    renderPage();
    const next = await screen.findByRole('region', { name: 'Next meeting' });
    expect(await within(next).findByText(/No meeting planned\. The last one was/)).toBeInTheDocument();
    expect(within(next).getByRole('link', { name: 'Kick-off' })).toHaveAttribute('href', '/meetings/kick');
  });

  it('has an Inspections tab, where the team starts one', async () => {
    renderPage();
    await userEvent.click(await screen.findByRole('tab', { name: 'Inspections' }));
    const panel = screen.getByRole('tabpanel', { name: 'Inspections' });
    expect(await within(panel).findByRole('button', { name: 'Start an inspection' })).toBeInTheDocument();
    expect(within(panel).getByRole('region', { name: 'In progress (0)' })).toBeInTheDocument();
  });

  it('filters the tasks: ongoing, pending, overdue, completed, milestones', async () => {
    renderPage();
    await userEvent.click(await screen.findByRole('tab', { name: /tasks/i }));
    await screen.findByText('Task t1');
    await userEvent.click(screen.getByRole('button', { name: /^overdue/i }));
    expect(screen.getByText('Task t2')).toBeInTheDocument();
    expect(screen.queryByText('Task t1')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^milestones/i }));
    expect(screen.getByText('Go-live')).toBeInTheDocument();
    expect(screen.queryByText('Task t2')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^completed/i }));
    expect(screen.getByText('Task t3')).toBeInTheDocument();
  });

  it('marks the tasks shown to the project’s client in the task list', async () => {
    extraTasks = [task('t9', { title: 'Shown to the client', clientVisible: true })];
    renderPage();
    await userEvent.click(await screen.findByRole('tab', { name: /tasks/i }));
    const row = (await screen.findByText('Shown to the client')).closest('button')!;
    expect(within(row).getByRole('img', { name: 'Visible to client' })).toBeInTheDocument();
    expect(within(screen.getByText('Task t1').closest('button')!).queryByRole('img', { name: 'Visible to client' })).toBeNull();
  });

  it('shows the project’s meetings with their minutes, decisions and action items', async () => {
    renderPage('/projects/p1?tab=meetings');
    const list = await screen.findByRole('list', { name: 'Meetings' });
    expect(within(list).getByRole('link', { name: 'Weekly sync' })).toBeInTheDocument();
    expect(within(list).getByText(/4 people/)).toBeInTheDocument();
    expect(within(list).getByText('1 open action item')).toBeInTheDocument();
    expect(within(list).queryByText('Kick-off')).not.toBeInTheDocument(); // held, not upcoming
    await userEvent.click(screen.getByRole('button', { name: /^held/i }));
    expect(within(screen.getByRole('list', { name: 'Meetings' })).getByRole('link', { name: 'Kick-off' })).toBeInTheDocument();
    expect(screen.getByText('Final minutes')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Decisions' })).getByText('Go live on 1 Nov')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Action items' })).getByText('Book the venue')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Repeating meetings' })).getByText(/Repeats every week/)).toBeInTheDocument();
  });

  it('with nothing coming up, the Meetings tab says so in a box and offers the held ones', async () => {
    overview = {
      ...overview,
      meetings: (overview.meetings as Array<{ id: string }>).filter((m) => m.id !== 'weekly'),
      stats: { ...(overview.stats as object), upcoming: 0, nextMeetingId: null },
    };
    renderPage('/projects/p1?tab=meetings');
    expect(await screen.findByText('No upcoming meetings.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Show held (1)' }));
    expect(within(screen.getByRole('list', { name: 'Meetings' })).getByRole('link', { name: 'Kick-off' })).toBeInTheDocument();
  });

  it('lists the next dozen meetings of a busy project, the rest on request', async () => {
    const many = Array.from({ length: 14 }, (_, i) => pm(`d${i}`, { title: `Daily ${i + 1}`, startAt: `2026-10-${String(i + 1).padStart(2, '0')}T05:00:00.000Z`, seriesId: 'd0' }));
    overview = { ...overview, meetings: many, stats: { ...(overview.stats as object), upcoming: 14 } };
    renderPage('/projects/p1?tab=meetings');
    const list = await screen.findByRole('list', { name: 'Meetings' });
    expect(list.querySelectorAll('[data-meeting]')).toHaveLength(12);
    await userEvent.click(screen.getByRole('button', { name: 'Show all 14 meetings' }));
    expect(screen.getByRole('list', { name: 'Meetings' }).querySelectorAll('[data-meeting]')).toHaveLength(14);
  });

  it('opens a new meeting in this project', async () => {
    renderPage('/projects/p1?tab=meetings');
    await userEvent.click(await screen.findByRole('button', { name: /new meeting/i }));
    const form = await screen.findByRole('dialog', { name: 'New meeting' });
    await waitFor(() => expect(within(form).getByRole('button', { name: 'Project' })).toHaveTextContent('MICO Platform'));
  });

  it('refreshes once for a burst of meeting changes (a whole series changed at once)', async () => {
    renderPage();
    await screen.findByRole('region', { name: 'Milestones' });
    act(() => socketHandlers['connect']!());
    await waitFor(() => expect(calls.filter((u) => u.endsWith('/meetings-overview?view=glance')).length).toBeGreaterThan(0));
    const before = calls.filter((u) => u.endsWith('/meetings-overview?view=glance')).length;
    act(() => {
      for (let i = 0; i < 26; i++) socketHandlers['meeting:updated']!({ id: `m${i}` });
    });
    await waitFor(() => expect(calls.filter((u) => u.endsWith('/meetings-overview?view=glance')).length).toBe(before + 1));
    await new Promise((r) => setTimeout(r, 400));
    expect(calls.filter((u) => u.endsWith('/meetings-overview?view=glance')).length).toBe(before + 1);
  });

  it('updates live when someone changes a task or a meeting of the project', async () => {
    renderPage();
    await screen.findByRole('region', { name: 'Milestones' });
    act(() => socketHandlers['connect']!());
    expect(fakeSocket.emit).toHaveBeenCalledWith('join', { projectId: 'p1' });
    expect(await screen.findByText('Live')).toBeInTheDocument();
    extraTasks = [task('t9', { title: 'Sign the contract', isMilestone: true, dueDate: '2026-10-05T00:00:00.000Z' })];
    act(() => socketHandlers['task:created']!({ id: 't9' }));
    expect(await within(screen.getByRole('region', { name: 'Milestones' })).findByRole('button', { name: 'Sign the contract' })).toBeInTheDocument();
    overview = { ...overview, stats: { ...(overview.stats as object), upcoming: 3 } };
    act(() => socketHandlers['meeting:created']!({ id: 'm9' }));
    expect(await screen.findByText(/3 upcoming/)).toBeInTheDocument();
  });
});

describe('ProjectDetailPage', () => {
  it('shows the project number under the name, beside the code', async () => {
    const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { 'content-type': 'application/json' } });
    const base = globalThis.fetch as unknown as (u: string, i?: RequestInit) => Promise<Response>;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => (String(url).endsWith('/projects/p1') ? json({ data: { ...PROJECT, number: 'NWT-2026-014' } }) : base(url, init))));
    renderPage();
    await screen.findByRole('heading', { name: 'MICO Platform' });
    expect(await screen.findByText('Project no.', { exact: false })).toHaveTextContent('Project no. NWT-2026-014');
  });

  it('lets a project manager add members, picking from the people directory', async () => {
    renderPage();
    await screen.findByRole('heading', { level: 1, name: 'MICO Platform' });
    await userEvent.click(screen.getByRole('tab', { name: /team/i }));
    await userEvent.click(await screen.findByRole('button', { name: 'Add a member' }));
    expect(screen.getByRole('option', { name: /Sara K/ })).toBeInTheDocument();
    // Someone deactivated is never offered (the server refuses them too).
    expect(screen.queryByRole('option', { name: /Layla Gone/ })).not.toBeInTheDocument();
    expect(calls.some((u) => u.endsWith('/users'))).toBe(false);
  });

  it('offers editing the project and its owner to someone who runs it, as the server says', async () => {
    // Its owner, named manager or a MANAGER member — not only an admin.
    projectExtra = { canManage: true };
    renderPage();
    await screen.findByRole('heading', { name: 'MICO Platform' });
    await userEvent.click(screen.getByRole('button', { name: /edit project/i }));
    expect(await screen.findByRole('dialog', { name: 'Edit project' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /project owner/i })).toBeInTheDocument();
  });

  it('the header buttons wrap within the page: on a tablet "Edit project" was cut off past the right edge', async () => {
    projectExtra = { canManage: true };
    renderPage();
    await screen.findByRole('heading', { name: 'MICO Platform' });
    const group = screen.getByRole('button', { name: /edit project/i }).parentElement!;
    // A group that never shrinks (flex-none) can't wrap its own buttons: it must be able to shrink to the page's width.
    expect(group.className).not.toMatch(/(^|\s)flex-none(\s|$)/);
    expect(group.className).toMatch(/(^|\s)max-w-full(\s|$)/);
    expect(group.className).toMatch(/(^|\s)flex-wrap(\s|$)/);
  });

  it('offers neither the edit, the owner nor the team controls to a member who doesn’t run it', async () => {
    projectExtra = { canManage: false };
    memberRole = 'MEMBER';
    renderPage();
    await screen.findByRole('heading', { name: 'MICO Platform' });
    expect(screen.queryByRole('button', { name: /edit project/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /project owner/i })).not.toBeInTheDocument();
    expect(screen.getAllByText('No owner').length).toBeGreaterThan(0); // the owner is still shown, as text
    await userEvent.click(screen.getByRole('tab', { name: /team/i }));
    expect(screen.queryByLabelText(/add a member/i)).not.toBeInTheDocument();
  });

  it('offers Share with client to someone who runs the project, and opens the panel', async () => {
    projectExtra = { canManage: true };
    renderPage();
    await screen.findByRole('heading', { name: 'MICO Platform' });
    await userEvent.click(screen.getByRole('button', { name: /share with client/i }));
    const panel = await screen.findByRole('dialog', { name: 'Share with client' });
    expect(within(panel).getByText('MICO Platform')).toBeInTheDocument();
    expect(await within(panel).findByText('Not shared with anyone yet.')).toBeInTheDocument();
  });

  it('a project whose companies are all archived reads Archived, offers no New task, and its client panel is read-only', async () => {
    projectExtra = { canManage: true, status: 'ACTIVE', archived: true };
    renderPage();
    await screen.findByRole('heading', { name: 'MICO Platform' });
    expect(screen.getByRole('heading', { name: 'MICO Platform' }).parentElement).toHaveTextContent(/Archived/);
    await userEvent.click(screen.getByRole('button', { name: /share with client/i }));
    const panel = await screen.findByRole('dialog', { name: 'Share with client' });
    expect(within(panel).queryByLabelText('Client’s name')).toBeNull();
    await userEvent.keyboard('{Escape}');
    await userEvent.click(screen.getByRole('tab', { name: /^Tasks/ }));
    expect(screen.queryByRole('button', { name: /new task/i })).toBeNull();
  });

  it('an archived project still offers the panel, read-only (clients can be removed, not added)', async () => {
    projectExtra = { canManage: true, status: 'ARCHIVED' };
    renderPage();
    await screen.findByRole('heading', { name: 'MICO Platform' });
    await userEvent.click(screen.getByRole('button', { name: /share with client/i }));
    const panel = await screen.findByRole('dialog', { name: 'Share with client' });
    expect(panel).toHaveTextContent(/archived/i);
    expect(within(panel).queryByLabelText('Client’s name')).toBeNull();
  });

  it('offers Save as template to someone who runs the project; a plain member doesn’t get it', async () => {
    projectExtra = { canManage: true };
    const { unmount } = renderPage();
    await screen.findByRole('heading', { name: 'MICO Platform' });
    await userEvent.click(screen.getByRole('button', { name: /save as template/i }));
    expect(await screen.findByRole('dialog', { name: 'Save as template' })).toBeInTheDocument();
    unmount();
    projectExtra = { canManage: false };
    memberRole = 'MEMBER';
    renderPage();
    await screen.findByRole('heading', { name: 'MICO Platform' });
    expect(screen.queryByRole('button', { name: /save as template/i })).not.toBeInTheDocument();
  });

  it('doesn’t offer Share with client to a member who doesn’t run the project', async () => {
    projectExtra = { canManage: false };
    memberRole = 'MEMBER';
    renderPage();
    await screen.findByRole('heading', { name: 'MICO Platform' });
    expect(screen.queryByRole('button', { name: /share with client/i })).not.toBeInTheDocument();
  });

  it('shows the named project manager beside the owner, and who created the project', async () => {
    projectExtra = { ownerId: 'u1', managerId: 'u7', createdById: 'u1' };
    renderPage();
    await screen.findByRole('heading', { name: 'MICO Platform' });
    // Header: owner · project manager.
    expect(await screen.findByText('Project manager: Sara K')).toBeInTheDocument();
    // Overview: who created it.
    expect(screen.getByText('Created by')).toBeInTheDocument();
    expect(screen.getByText('Created by').parentElement).toHaveTextContent('Mona M');
    // Team tab: the owner and the project manager above the team.
    await userEvent.click(screen.getByRole('tab', { name: /team/i }));
    const team = screen.getByRole('tabpanel');
    expect(within(team).getByText(/Owner: Mona M/)).toBeInTheDocument();
    expect(within(team).getByText(/Project manager: Sara K/)).toBeInTheDocument();
  });

  it('says nothing about a project manager when none is named', async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'MICO Platform' });
    expect(screen.queryByText(/Project manager:/)).not.toBeInTheDocument();
  });

  it('shows the server’s reason when a team change is refused — the last manager, an inactive person', async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'MICO Platform' });
    await userEvent.click(screen.getByRole('tab', { name: /team/i }));
    memberChange = () => json({ error: { code: 'LAST_PROJECT_MANAGER', message: 'Someone has to run this project. Make another member a manager, or give it an owner, first.' } }, 409);
    await userEvent.click(await screen.findByRole('button', { name: 'Make Mona M a member' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Someone has to run this project.');
    memberChange = () => json({ error: { code: 'VALIDATION', message: 'One of the people picked isn’t an active user. Take them off and try again.' } }, 400);
    await userEvent.click(screen.getByRole('button', { name: 'Add a member' }));
    await userEvent.click(screen.getByRole('option', { name: /Sara K/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('One of the people picked isn’t an active user.'));
  });

  it('refreshes the project after a team change, so someone who stepped down loses its controls at once', async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'MICO Platform' });
    await userEvent.click(screen.getByRole('tab', { name: /team/i }));
    const projectReads = () => calls.filter((u) => u.endsWith('/projects/p1')).length;
    const before = projectReads();
    memberChange = () => json({ data: [{ id: 'u1', username: 'manager', email: '', firstName: 'Mona', lastName: 'M', role: 'MEMBER' }] });
    await userEvent.click(await screen.findByRole('button', { name: 'Make Mona M a member' }));
    await waitFor(() => expect(projectReads()).toBeGreaterThan(before));
  });

  it('lets an owner who isn’t a MANAGER member run the team (the server counts owners as running it)', async () => {
    projectExtra = { canManage: true, ownerId: 'u1' };
    memberRole = 'MEMBER';
    renderPage();
    await screen.findByRole('heading', { name: 'MICO Platform' });
    await userEvent.click(screen.getByRole('tab', { name: /team/i }));
    expect(await screen.findByLabelText(/add a member/i)).toBeInTheDocument();
  });

  it('shows the project picture in the header: its icon on its colour, or its initials', async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'MICO Platform' });
    const header = screen.getByRole('img', { name: 'MICO Platform' });
    expect(header).toHaveTextContent('MP'); // no icon or picture saved yet → initials on the project colour
    expect(header).toHaveStyle({ background: '#8B1E1E' });
  });

  it('lets an admin open the edit form, filled in with the project', async () => {
    useAuthStore.getState().setSession({ user: { id: 'u1', email: 'm@b.c', username: 'manager', roles: ['ADMIN'] }, accessToken: 'at', refreshToken: 'rt' });
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: /edit project/i }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit project' });
    expect(within(dialog).getByLabelText(/^name/i)).toHaveValue('MICO Platform');
    expect(within(dialog).getByLabelText(/^code/i)).toHaveValue('MICO');
    expect(screen.getByRole('button', { name: /project owner/i })).toBeInTheDocument();
  });

  it('opens the board of THIS project', async () => {
    renderPage();
    const link = await screen.findByRole('link', { name: /open board/i });
    expect(link).toHaveAttribute('href', '/board?project=p1');
  });

  it('counts overdue by company calendar day and never counts finished tasks', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByText('Overdue').previousElementSibling).toHaveTextContent('1'));
    expect(screen.getByText('Completed').previousElementSibling).toHaveTextContent('1');
  });

  // 1.23.29 — the tiles' numbers in the site's colours: Overdue red (the overdue colour, as on every overdue
  // date), Completed green (the Done colour); the tones named before weren't in the tile's table (no colour).
  it('shows the Overdue number in the overdue red and the Completed number in the Done green', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByText('Overdue').previousElementSibling).toHaveTextContent('1'));
    expect(screen.getByText('Overdue').previousElementSibling).toHaveClass(OVERDUE_CLASS.text);
    expect(screen.getByText('Completed').previousElementSibling).toHaveClass(STATUS_CLASS.DONE.text);
    expect(screen.getByText('Ongoing').previousElementSibling).toHaveClass('text-info');
    for (const label of ['Total tasks', 'Completed', 'Ongoing', 'Overdue', 'Completion']) {
      expect(screen.getByText(label).previousElementSibling!.className).not.toMatch(/undefined/);
    }
  });

  it('shows one completion figure: "Work done" says the same share of tasks finished as the Completion tile', async () => {
    // An open task 90% of the way through: the tasks' average progress (38%) is not the project's completion (1 of 5 = 20%).
    extraTasks = [task('t5', { progress: 90 })];
    renderPage();
    await waitFor(() => expect(screen.getByText('Completion').previousElementSibling).toHaveTextContent('20%'));
    const work = await screen.findByText(/^1 of 5 tasks/);
    expect(work).toHaveTextContent('1 of 5 tasks · 20% done');
    expect(screen.queryByText(/38%/)).not.toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Work done' })).toHaveAttribute('aria-valuenow', '20');
  });

  it('a project that does not exist gets a clear "not found" page, not a broken one', async () => {
    const base = fetch;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url);
      if (/\/projects\/p1$/.test(u)) return json({ error: { code: 'NOT_FOUND', message: 'Project not found.' } }, 404);
      return base(url, init);
    }));
    renderPage();
    expect(await screen.findByRole('heading', { level: 1, name: 'Project not found' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /back to projects/i })).toHaveAttribute('href', '/projects');
    // Nothing of the empty page shell (tabs, zero counters) is shown, and there is nothing to retry.
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /try again/i })).not.toBeInTheDocument();
  });

  it('a project that fails to load says so and offers to try again', async () => {
    const base = fetch;
    let fail = true;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url);
      if (/\/projects\/p1$/.test(u) && fail) return json({ error: { code: 'INTERNAL', message: 'Something went wrong.' } }, 500);
      return base(url, init);
    }));
    renderPage();
    expect(await screen.findByRole('heading', { level: 1, name: 'Couldn’t load this project' })).toBeInTheDocument();
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(await screen.findByRole('heading', { level: 1, name: 'MICO Platform' })).toBeInTheDocument();
  });

  it('draws the page once its first data is in, so nothing on screen jumps as the parts arrive', async () => {
    // The people directory (owner and manager names) answers last: until then the header, tiles and
    // tabs wait as one placeholder; they never appear half-filled and then move down.
    const base = fetch;
    let release: () => void = () => {};
    const later = new Promise<void>((r) => { release = r; });
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).endsWith('/users/directory')) await later;
      return base(url, init);
    }));
    renderPage();
    expect(await screen.findByLabelText('Loading project')).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole('heading', { level: 1 })).toBeNull();
    expect(screen.queryByRole('tab', { name: 'Overview' })).toBeNull();
    release();
    expect(await screen.findByRole('heading', { level: 1, name: 'MICO Platform' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Overview' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Loading project')).toBeNull();
  });

  it('keeps the title wide enough that no word breaks: the buttons go under it first', async () => {
    renderPage();
    const h1 = await screen.findByRole('heading', { level: 1, name: 'MICO Platform' });
    // The title's group asks for 20rem (avatar and title) before the buttons may sit beside it.
    expect(h1.closest('.basis-80')).not.toBeNull();
  });

  it('shows placeholders, not zero counters, while the project and its tasks are loading', async () => {
    const base = fetch;
    const never = new Promise<Response>(() => {});
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url);
      if (/\/projects\/p1$/.test(u) || u.includes('/tasks')) return never;
      return base(url, init);
    }));
    renderPage();
    expect(await screen.findByLabelText('Loading project')).toBeInTheDocument();
    // All five tiles (total, completed, in progress, overdue, completion) wait for the data.
    expect(screen.getAllByText('—')).toHaveLength(5);
    expect(screen.queryByText('0%')).not.toBeInTheDocument();
  });
});

describe('ProjectDetailPage: its companies', () => {
  const ref = (id: string, name: string, isMain: boolean, logoUrl: string | null = null) => ({ id, name, code: id.toUpperCase(), logoUrl, isMain, timeZone: 'Asia/Muscat', weekStart: 0 });
  const alphaMain = ref('alpha', 'Alpha Co', true, '/uploads/alpha.png');
  const beta = ref('beta', 'Beta Co', false);

  it('the project page shows its companies only on a multi-company site', async () => {
    projectExtra = { companies: [ref('prolens', 'Prolens Projects LLC', true)], mainCompanyId: 'prolens' };
    const { unmount } = renderPage();
    await screen.findByRole('heading', { level: 1, name: 'MICO Platform' });
    await waitFor(() => expect(calls.some((c) => c.endsWith('/me/companies'))).toBe(true));
    await act(async () => {});
    expect(screen.queryByLabelText('Companies')).toBeNull();
    unmount();

    siteCompanyCount = 2;
    projectExtra = { companies: [alphaMain, beta], mainCompanyId: 'alpha' };
    renderPage();
    const list = await screen.findByRole('list', { name: 'Companies' });
    expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Alpha CoMain', 'Beta Co']);
    expect(within(list).getAllByRole('listitem')[0]!.querySelector('img')?.getAttribute('src')).toMatch(/\/uploads\/alpha\.png$/);
    expect(within(list).getAllByRole('listitem')[0]!.querySelector('bdi')).toHaveTextContent('Alpha Co');
  });

  it('a project in two companies shows them even before the site’s count is known', async () => {
    siteCompanyCount = 1;
    projectExtra = { companies: [alphaMain, beta], mainCompanyId: 'alpha' };
    renderPage();
    const list = await screen.findByRole('list', { name: 'Companies' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
  });

  it('an older server (no companies on the project): nothing', async () => {
    siteCompanyCount = 2;
    renderPage();
    await screen.findByRole('heading', { level: 1, name: 'MICO Platform' });
    await waitFor(() => expect(calls.some((c) => c.endsWith('/me/companies'))).toBe(true));
    await act(async () => {});
    expect(screen.queryByRole('list', { name: 'Companies' })).toBeNull();
  });
});

// 1.23 Client accounts: who may open the project in the Client portal, on its Team tab.
describe('ProjectDetailPage: Clients with access (1.23)', () => {
  const HAMAD = {
    id: 'cl1', name: 'Hamad Al Busaidi', organisation: 'Northwind Trading', email: 'hamad@northwind.test', status: 'ACTIVE',
    access: ['Progress, milestones and tasks', 'Meetings and minutes', 'Comment on tasks', 'Sign off finished tasks'],
    modules: { progress: true, meetings: true }, actions: { comment: true, signOff: true, respond: false, download: false },
  };
  const NOOR = {
    id: 'cl2', name: 'Noor Al Said', organisation: null, email: 'noor@acme.test', status: 'INACTIVE',
    access: ['Meetings and minutes'], modules: { progress: false, meetings: true }, actions: { comment: false, signOff: false, respond: false, download: false },
  };
  let asked = false;
  const answer = (clients: unknown[], canChange: boolean) => {
    asked = false;
    const base = globalThis.fetch as unknown as (u: string, i?: RequestInit) => Promise<Response>;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (!String(url).endsWith('/projects/p1/clients')) return base(url, init);
      asked = true;
      return json({ data: { clients, canChange } });
    }));
  };
  const openTeam = async () => {
    renderPage();
    await screen.findByRole('heading', { level: 1, name: 'MICO Platform' });
    await userEvent.click(screen.getByRole('tab', { name: /team/i }));
  };

  it('a project manager sees each client, their organisation and what they may do — read-only, asked to go to an administrator', async () => {
    answer([HAMAD, NOOR], false);
    await openTeam();
    const section = await screen.findByRole('region', { name: 'Clients with access' });
    const hamad = within(section).getByText('Hamad Al Busaidi').closest('li')!;
    expect(within(hamad).getByText('Northwind Trading')).toBeInTheDocument();
    expect(within(hamad).getByRole('list', { name: 'What Hamad Al Busaidi may do' })).toHaveTextContent(/Progress, milestones and tasks.*Meetings and minutes.*Comment on tasks.*Sign off finished tasks/);
    const noor = within(section).getByText('Noor Al Said').closest('li')!;
    expect(within(noor).getByText('Inactive')).toBeInTheDocument();
    expect(within(hamad).queryByText('Active')).toBeNull();
    expect(within(section).getByText('Ask an administrator to change this.')).toBeInTheDocument();
    expect(within(section).queryByRole('link', { name: /clients page/i })).toBeNull();
    // Nothing on the page changes a client's access.
    expect(within(section).queryByRole('button')).toBeNull();
  });

  it('an administrator gets a link to the Clients page instead', async () => {
    useAuthStore.getState().setSession({ user: { id: 'u1', email: 'm@b.c', username: 'manager', roles: ['ADMIN'] }, accessToken: 'at', refreshToken: 'rt' });
    answer([HAMAD], true);
    await openTeam();
    const section = await screen.findByRole('region', { name: 'Clients with access' });
    expect(within(section).getByRole('link', { name: 'Manage on the Clients page' })).toHaveAttribute('href', '/admin/clients');
    expect(within(section).queryByText('Ask an administrator to change this.')).toBeNull();
  });

  it('with no clients: nothing for the team', async () => {
    answer([], false);
    await openTeam();
    await waitFor(() => expect(asked).toBe(true));
    await act(async () => {});
    expect(screen.queryByRole('region', { name: 'Clients with access' })).toBeNull();
  });

  it('with no clients, an administrator sees one quiet line and the link', async () => {
    useAuthStore.getState().setSession({ user: { id: 'u1', email: 'm@b.c', username: 'manager', roles: ['ADMIN'] }, accessToken: 'at', refreshToken: 'rt' });
    answer([], true);
    await openTeam();
    const section = await screen.findByRole('region', { name: 'Clients with access' });
    expect(within(section).getByText('No clients can open this project in the Client portal.')).toBeInTheDocument();
    expect(within(section).getByRole('link', { name: 'Manage on the Clients page' })).toBeInTheDocument();
  });

  it('an older server (no such list): nothing', async () => {
    await openTeam();
    await act(async () => {});
    expect(screen.queryByRole('region', { name: 'Clients with access' })).toBeNull();
  });
});

describe('ProjectDetailPage: archived tasks (task archive)', () => {
  /** The project's archived tasks (GET /tasks?projectId=&archived=only). */
  function withArchived(rows: Record<string, unknown>[]) {
    const base = fetch;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => (String(url).includes('archived=only') ? json({ data: rows }) : base(url, init))));
  }

  it('an “Archived tasks” link next to the header’s actions, for anyone on the project', async () => {
    memberRole = 'MEMBER';
    projectExtra = { canManage: false };
    renderPage();
    const link = await screen.findByRole('link', { name: /Archived tasks/ });
    expect(link).toHaveAttribute('href', '/projects/p1/archived');
  });

  it('figures: an archived Done task still counts as done (1 of 4 open… 2 of 5 done); an archived open task doesn’t count', async () => {
    withArchived([
      task('t8', { columnId: 'c2', columnCategory: 'DONE', archivedAt: '2026-09-20T06:00:00.000Z' }),
      task('t9', { archivedAt: '2026-09-20T06:00:00.000Z' }),
    ]);
    renderPage();
    // 4 listed (1 done) + the archived Done one = 2 of 5 = 40%; the archived open one is in no figure.
    await waitFor(() => expect(screen.getByText('Completion').previousElementSibling).toHaveTextContent('40%'));
    expect(screen.getByText('Total tasks').previousElementSibling).toHaveTextContent('5');
    expect(screen.getByText('Completed').previousElementSibling).toHaveTextContent('2');
    expect(await screen.findByText(/^2 of 5 tasks/)).toHaveTextContent('2 of 5 tasks · 40% done');
    // It is in no list: the Overdue tile is the listed tasks' only.
    expect(screen.getByText('Overdue').previousElementSibling).toHaveTextContent('1');
    // The Tasks tab counts what it lists (4), never an archived task.
    expect(screen.getByRole('tab', { name: /^Tasks/ })).toHaveTextContent(/4/);
    expect(screen.getByRole('tab', { name: /^Tasks/ })).not.toHaveTextContent(/5/);
  });
});

describe('ProjectDetailPage: speed (Dec 2026)', () => {
  it('the Overview reads its meetings at a glance; the Meetings tab reads them in full', async () => {
    renderPage();
    const next = await screen.findByRole('region', { name: 'Next meeting' });
    expect(await within(next).findByRole('link', { name: 'Weekly sync' })).toBeInTheDocument();
    expect(calls.some((u) => u.endsWith('/meetings-overview?view=glance'))).toBe(true);
    expect(calls.some((u) => u.endsWith('/meetings-overview'))).toBe(false);
    await userEvent.click(screen.getByRole('tab', { name: /^Meetings/ }));
    await waitFor(() => expect(calls.some((u) => u.endsWith('/meetings-overview'))).toBe(true));
  });

  it('the Overview reads the slim task rows; the full list loads only when the Tasks tab opens', async () => {
    renderPage();
    await screen.findByRole('region', { name: 'Milestones' });
    await waitFor(() => expect(calls.some((u) => u.includes('/tasks?') && u.includes('view=summary') && !u.includes('archived'))).toBe(true));
    const fullList = () => calls.filter((u) => /\/tasks\?projectId=p1$/.test(u));
    expect(fullList()).toHaveLength(0);
    // The archived ones (figures only) come slim too.
    expect(calls.some((u) => u.includes('archived=only') && u.includes('view=summary'))).toBe(true);
    await userEvent.click(screen.getByRole('tab', { name: /^Tasks/ }));
    await waitFor(() => expect(fullList()).toHaveLength(1));
  });
});

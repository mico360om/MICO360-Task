import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ProjectsPage } from './ProjectsPage';
import { ShortcutProvider } from '../components/shortcuts/ShortcutProvider';
import { useAuthStore } from '../stores/auth-store';
import type { ProjectOverview, ProjectStats } from '../api/projects';
import { invalidateTaskQueries } from '../lib/task-cache';
import { PAGE_NEEDS_INTERNET } from '../lib/offline/online-only';
import { resetOfflineSyncState, useOfflineSyncState } from '../lib/offline/sync-state';

const env = vi.hoisted(() => ({ mode: 'tab' as 'installed' | 'tab' }));
vi.mock('../lib/offline/mode', () => ({ offlineMode: () => env.mode, useOfflineMode: () => env.mode }));

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const person = (id: string, name: string) => ({ id, name, avatarUrl: null });
const SARA = person('u1', 'Sara Ahmed');
const OMAR = person('u2', 'Omar Said');
const HASSAN = person('u4', 'Hassan Ahmed');
const ME = person('u9', 'Khurram Admin');

function project(id: string, name: string, extra: Partial<Omit<ProjectOverview, 'stats'>> & { stats?: Partial<ProjectStats> } = {}): ProjectOverview {
  const { stats, ...rest } = extra;
  return {
    id,
    code: id.toUpperCase(),
    number: null,
    name,
    clientName: null,
    status: 'ACTIVE',
    color: '#3A6EA5',
    icon: null,
    imageUrl: null,
    ownerId: null,
    targetDate: null,
    owner: null,
    team: [],
    teamCount: (rest.team ?? []).length,
    mine: false,
    ...rest,
    stats: { total: 0, done: 0, open: 0, overdue: 0, nextDue: null, lastActivityAt: '2026-10-20T00:00:00.000Z', ...stats },
  };
}

// Today is Friday 23 October 2026 in Muscat.
const LIST: ProjectOverview[] = [
  project('p4', 'Mobile App (Phase 2)', { code: 'MOB', status: 'PLANNING', ownerId: 'u4', owner: HASSAN, team: [HASSAN, ME], mine: true, targetDate: '2026-12-02T00:00:00.000Z', stats: { total: 6, open: 6, nextDue: '2026-10-30' } }),
  project('p1', 'Rig Inspection Portal', { code: 'RIG', number: 'C-2041', clientName: 'Northwind Trading', ownerId: 'u1', owner: SARA, team: [SARA, OMAR], targetDate: '2026-11-30T00:00:00.000Z', stats: { total: 40, done: 25, open: 15, overdue: 4, nextDue: '2026-10-26' } }),
  project('p6', 'Website Refresh', { code: 'WEB', status: 'COMPLETED', ownerId: 'u2', owner: OMAR, mine: true, stats: { total: 3, done: 3 } }),
  project('p3', 'Falcon CRM', { code: 'FCRM', number: '2026-014', clientName: 'Globex', status: 'ON_HOLD', ownerId: 'u2', owner: OMAR, targetDate: '2026-10-20T00:00:00.000Z', stats: { total: 20, done: 17, open: 3, nextDue: '2026-10-29' } }),
  project('p2', 'MICO360 Services', { code: 'MSSP', clientName: 'Internal', ownerId: 'u9', owner: ME, mine: true, stats: { total: 15, done: 3, open: 12, overdue: 2 } }),
  project('p5', 'Old Portal', { code: 'OLD', status: 'ARCHIVED', ownerId: 'u1', owner: SARA, stats: { total: 9, done: 9 } }),
];

let calls: { method: string; url: string; body: unknown }[] = [];
let overview: ProjectOverview[] = LIST;
let failOverview = false;
let failUpdate = false;
/** Set: the list's refetches never answer (so only the page itself can put things back). */
let holdRefetch = false;
/** Set: a status change waits for this before the server answers. */
let updateGate: Promise<void> | null = null;
/** 1.22: the administrator's "Show my projects only" (Settings), and what the server lists then. */
let myProjectsOnly = false;
/** Set: saving the setting fails. */
let failPreference = false;
/** Set: reading the settings waits for this. */
let preferenceGate: Promise<void> | null = null;

beforeEach(() => {
  calls = [];
  overview = LIST;
  failOverview = false;
  failUpdate = false;
  holdRefetch = false;
  updateGate = null;
  myProjectsOnly = false;
  failPreference = false;
  preferenceGate = null;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-23T10:00:00Z'));
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
      calls.push({ method, url, body });
      if (url.endsWith('/config')) return json({ data: { timeZone: 'Asia/Muscat', productName: '', companyName: '', serverTime: '' } });
      if (url.endsWith('/users/me/preferences') && method === 'PUT') {
        if (failPreference) return json({ error: { code: 'INTERNAL', message: 'Something went wrong.' } }, 500);
        if (typeof body?.myProjectsOnly === 'boolean') myProjectsOnly = body.myProjectsOnly;
      }
      if (url.endsWith('/users/me/preferences') && preferenceGate) await preferenceGate;
      if (url.endsWith('/users/me/preferences')) return json({ data: { timeZone: null, weekStart: null, myProjectsOnly } });
      // With the setting on the server lists the administrator's own projects; ?all=1 every one.
      if (url.endsWith('/projects/overview?all=1')) return json({ data: overview });
      if (url.endsWith('/projects/overview') && myProjectsOnly) return json({ data: overview.filter((p) => p.mine) });
      if (url.endsWith('/projects/overview')) {
        if (holdRefetch) return new Promise<Response>(() => {});
        return failOverview ? json({ error: { code: 'INTERNAL', message: 'Something went wrong.' } }, 500) : json({ data: overview });
      }
      // The server remembers changes, so the refetch after one shows it.
      const save = (id: string, patch: Partial<ProjectOverview>) => {
        overview = overview.map((p) => (p.id === id ? { ...p, ...patch } : p));
        return json({ data: overview.find((p) => p.id === id) });
      };
      const archive = url.match(/\/projects\/(\w+)\/archive$/);
      if (archive && method === 'POST') return save(archive[1]!, { status: 'ARCHIVED' });
      const one = url.match(/\/projects\/(\w+)$/);
      if (one && method === 'GET') {
        // The full project, as the edit form needs it (the list carries only what the cards show).
        const p = overview.find((x) => x.id === one[1])!;
        return json({ data: { id: p.id, code: p.code, number: p.number, name: p.name, clientName: p.clientName, status: p.status, color: p.color, icon: p.icon, imageUrl: p.imageUrl, ownerId: p.ownerId, targetDate: p.targetDate, description: 'Inspect every rig twice a year.', priority: 'HIGH', startDate: null, createdAt: '', updatedAt: '' } });
      }
      if (one && method === 'PUT') {
        if (updateGate) await updateGate;
        if (failUpdate) return json({ error: { code: 'INTERNAL', message: 'Something went wrong.' } }, 500);
        return save(one[1]!, body as Partial<ProjectOverview>);
      }
      return json({ data: [] });
    }),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  useAuthStore.setState({ user: null, accessToken: null, refreshToken: null, isAuthenticated: false });
});

const signIn = (roles: string[]) =>
  useAuthStore.getState().setSession({ user: { id: 'u9', email: 'k@mico360.test', username: 'khurram', roles }, accessToken: 'at', refreshToken: 'rt' });

function Where() {
  const loc = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <p data-testid="where">{loc.pathname + loc.search}</p>
      <button type="button" onClick={() => navigate(-1)}>Go back</button>
    </>
  );
}

function renderPage(at: string | string[] = '/projects', qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  const entries = Array.isArray(at) ? at : [at];
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={entries} initialIndex={entries.length - 1}>
        <ShortcutProvider>
          <Routes>
            <Route path="/projects" element={<><ProjectsPage /><Where /></>} />
            <Route path="*" element={<Where />} />
          </Routes>
        </ShortcutProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const cardNames = () => screen.queryAllByRole('link').filter((a) => a.getAttribute('href')?.startsWith('/projects/')).map((a) => a.textContent);
const where = () => screen.getByTestId('where').textContent;
const tab = (name: RegExp) => screen.getByRole('tab', { name });
const loaded = () => screen.findByRole('link', { name: 'Rig Inspection Portal' });
/** The count line: a polite live region, so changes are announced. */
const countLine = () => screen.getByTestId('projects-count');

describe('ProjectsPage', () => {
  it('loads the whole list, figures included, in one request', async () => {
    renderPage();
    await loaded();
    // (Training Center: the header's "Learn this feature" asks once whether a Projects course exists — not the list.)
    // Department Management: the Department filter's list of departments is its own small request.
    const api = calls.filter((c) => !c.url.endsWith('/config') && !c.url.includes('/training/learn') && !c.url.endsWith('/departments'));
    expect(api.map((c) => c.url.replace(/^.*\/api\/v1/, ''))).toEqual(['/projects/overview']);
  });

  it('fetches its figures again after a task changes anywhere (they count tasks)', async () => {
    // As in the app: data stays fresh for 30 seconds unless something marks it stale.
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 } } });
    renderPage('/projects', qc);
    await loaded();
    const fetches = () => calls.filter((c) => c.url.endsWith('/projects/overview')).length;
    expect(fetches()).toBe(1);
    await act(() => invalidateTaskQueries(qc));
    await waitFor(() => expect(fetches()).toBe(2));
  });

  it('heads the page with how many projects there are and how many need attention', async () => {
    renderPage();
    await loaded();
    expect(screen.getByRole('heading', { level: 1, name: 'Projects' })).toBeInTheDocument();
    expect(screen.getByText('5 projects · 3 need attention')).toBeInTheDocument();
  });

  it('shows every project but the archived ones under All, most overdue first, with a count on each tab', async () => {
    renderPage();
    await loaded();
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['All 5', 'Active 2', 'Planning 1', 'On hold 1', 'Completed 1', 'Archived 1']);
    expect(tab(/^All/)).toHaveAttribute('aria-selected', 'true');
    expect(cardNames()).toEqual(['Rig Inspection Portal', 'MICO360 Services', 'Falcon CRM', 'Mobile App (Phase 2)', 'Website Refresh']);
    expect(countLine()).toHaveTextContent('5 projects · most overdue first');
    expect(countLine()).toHaveAttribute('role', 'status');
  });

  it('a project whose companies are all archived sits under Archived, from the one list', async () => {
    // Only administrators see such a project; the server's list calls it archived (status ARCHIVED,
    // its own status being Active), so the page needs no second list.
    overview = LIST.map((p) => (p.id === 'p1' ? { ...p, status: 'ARCHIVED' as const } : p));
    signIn(['ADMIN']);
    renderPage();
    await screen.findByRole('link', { name: 'MICO360 Services' });
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['All 4', 'Active 1', 'Planning 1', 'On hold 1', 'Completed 1', 'Archived 2']);
    expect(cardNames()).not.toContain('Rig Inspection Portal');
    await userEvent.click(tab(/^Archived/));
    expect(cardNames()).toEqual(expect.arrayContaining(['Rig Inspection Portal', 'Old Portal']));
    await act(async () => {});
    expect(calls.filter((c) => c.method === 'GET' && /\/projects$/.test(c.url))).toEqual([]);
  });

  it('shows archived projects only under their own tab, and keeps the tab in the address', async () => {
    renderPage();
    await loaded();
    await userEvent.click(tab(/^Archived/));
    expect(tab(/^Archived/)).toHaveAttribute('aria-selected', 'true');
    expect(cardNames()).toEqual(['Old Portal']);
    expect(where()).toBe('/projects?status=archived');
    expect(screen.getByRole('tabpanel')).toHaveAttribute('aria-labelledby', tab(/^Archived/).id);
  });

  it('moves between tabs with the arrow keys, Home and End', async () => {
    renderPage();
    await loaded();
    tab(/^All/).focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(tab(/^Active/)).toHaveFocus();
    expect(tab(/^Active/)).toHaveAttribute('aria-selected', 'true');
    expect(cardNames()).toEqual(['Rig Inspection Portal', 'MICO360 Services']);
    await userEvent.keyboard('{End}');
    expect(tab(/^Archived/)).toHaveFocus();
    await userEvent.keyboard('{ArrowRight}');
    expect(tab(/^All/)).toHaveFocus();
    // Only the chosen tab is a Tab stop.
    expect(screen.getAllByRole('tab').filter((t) => t.tabIndex === 0)).toEqual([tab(/^All/)]);
  });

  it('searches name, code, client and project number, every word required, and announces the count', async () => {
    renderPage();
    await loaded();
    const box = screen.getByRole('searchbox', { name: 'Search projects' });
    await userEvent.type(box, 'NORTHWIND portal');
    expect(cardNames()).toEqual(['Rig Inspection Portal']);
    expect(countLine()).toHaveTextContent('1 project · most overdue first');
    await waitFor(() => expect(where()).toBe('/projects?q=NORTHWIND+portal'));
    await userEvent.clear(box);
    await userEvent.type(box, '2026-014');
    expect(cardNames()).toEqual(['Falcon CRM']);
  });

  it('keeps every key typed fast in the search box, while the address catches up', async () => {
    renderPage();
    await loaded();
    const user = userEvent.setup({ delay: null });
    const box = screen.getByRole('searchbox', { name: 'Search projects' });
    await user.type(box, 'northwind portal');
    expect(box).toHaveValue('northwind portal');
    expect(cardNames()).toEqual(['Rig Inspection Portal']);
    await waitFor(() => expect(where()).toBe('/projects?q=northwind+portal'));
  });

  it('follows Back: the previous tab and search come back from the address', async () => {
    renderPage();
    await loaded();
    const box = screen.getByRole('searchbox', { name: 'Search projects' });
    await userEvent.type(box, 'portal');
    await waitFor(() => expect(where()).toBe('/projects?q=portal'));
    await userEvent.click(tab(/^Archived/));
    expect(cardNames()).toEqual(['Old Portal']);
    await userEvent.click(screen.getByRole('button', { name: 'Go back' }));
    await waitFor(() => expect(tab(/^All/)).toHaveAttribute('aria-selected', 'true'));
    expect(box).toHaveValue('portal');
    expect(cardNames()).toEqual(['Rig Inspection Portal']);
    await userEvent.click(screen.getByRole('button', { name: 'Go back' }));
    await waitFor(() => expect(box).toHaveValue(''));
    expect(cardNames()).toHaveLength(5);
  });

  it('follows the search into the tab counts', async () => {
    renderPage();
    await loaded();
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search projects' }), 'portal');
    expect(tab(/^All/)).toHaveAccessibleName('All 1');
    expect(tab(/^Archived/)).toHaveAccessibleName('Archived 1');
  });

  it('jumps to the search box with the page-search shortcut (/)', async () => {
    renderPage();
    await loaded();
    expect(screen.getByRole('searchbox', { name: 'Search projects' })).toHaveAttribute('data-page-search');
    act(() => {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '/', code: 'Slash', bubbles: true, cancelable: true }));
    });
    expect(screen.getByRole('searchbox', { name: 'Search projects' })).toHaveFocus();
  });

  it('starts from the address: tab, search, owner and sort', async () => {
    renderPage('/projects?status=on-hold&q=falcon&owner=u2&sort=name');
    expect(await screen.findByRole('link', { name: 'Falcon CRM' })).toBeInTheDocument();
    expect(tab(/^On hold/)).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('searchbox', { name: 'Search projects' })).toHaveValue('falcon');
    expect(screen.getByRole('combobox', { name: 'Owner' })).toHaveValue('u2');
    expect(screen.getByRole('combobox', { name: 'Sort' })).toHaveValue('name');
    expect(cardNames()).toEqual(['Falcon CRM']);
  });

  it('ignores an owner from a shared link who owns none of the projects you can see, and drops them from the address', async () => {
    renderPage(['/elsewhere', '/projects?owner=ghost&sort=name']);
    await loaded();
    expect(screen.getByRole('combobox', { name: 'Owner' })).toHaveValue('');
    expect(cardNames()).toHaveLength(5);
    expect(screen.queryByText('No projects match')).not.toBeInTheDocument();
    await waitFor(() => expect(where()).toBe('/projects?sort=name'));
    // Replaced, not added: Back leaves the page rather than bringing the unknown owner back.
    await userEvent.click(screen.getByRole('button', { name: 'Go back' }));
    await waitFor(() => expect(where()).toBe('/elsewhere'));
  });

  it('filters by owner, offering anyone and the people who own projects', async () => {
    renderPage();
    await loaded();
    const owner = screen.getByRole('combobox', { name: 'Owner' });
    expect(within(owner).getAllByRole('option').map((o) => o.textContent)).toEqual(['Anyone', 'Hassan Ahmed', 'Khurram Admin', 'Omar Said', 'Sara Ahmed']);
    await userEvent.selectOptions(owner, 'u2');
    expect(cardNames()).toEqual(['Falcon CRM', 'Website Refresh']);
    expect(where()).toBe('/projects?owner=u2');
  });

  it('sorts by name, recent updates, target date or progress when chosen', async () => {
    renderPage();
    await loaded();
    const sort = screen.getByRole('combobox', { name: 'Sort' });
    expect(within(sort).getAllByRole('option').map((o) => o.textContent)).toEqual(['Needs attention', 'Name', 'Recently updated', 'Target date', 'Progress']);
    await userEvent.selectOptions(sort, 'name');
    expect(cardNames()).toEqual(['Falcon CRM', 'MICO360 Services', 'Mobile App (Phase 2)', 'Rig Inspection Portal', 'Website Refresh']);
    expect(countLine()).toHaveTextContent('5 projects · A to Z');
    expect(where()).toBe('/projects?sort=name');
    await userEvent.selectOptions(sort, 'target');
    expect(cardNames()).toEqual(['Falcon CRM', 'Rig Inspection Portal', 'Mobile App (Phase 2)', 'MICO360 Services', 'Website Refresh']);
  });

  // 1.22.1 (owner, 4 Nov): the tick IS "Show my projects only" — saved on the server, for every
  // device, session and page (the ones they own, manage or are on the team of).
  it('offers “Only my projects” to an administrator, and ticking it saves “Show my projects only”', async () => {
    signIn(['ADMIN']);
    renderPage();
    await loaded();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Only my projects' }));
    await waitFor(() => expect(cardNames()).toEqual(['MICO360 Services', 'Mobile App (Phase 2)', 'Website Refresh']));
    expect(calls.filter((c) => c.method === 'PUT' && c.url.endsWith('/users/me/preferences')).map((c) => c.body)).toEqual([{ myProjectsOnly: true }]);
    expect(screen.getByRole('checkbox', { name: 'Only my projects' })).toBeChecked();
    expect(screen.getByText('Showing only your projects')).toBeInTheDocument();
    expect(where()).toBe('/projects');
  });

  it('offers “Only my projects” to a company Manager too (owner, 24 Dec 2026)', async () => {
    signIn(['MANAGER']);
    renderPage();
    await loaded();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Only my projects' }));
    await waitFor(() => expect(screen.getByText('Showing only your projects')).toBeInTheDocument());
    expect(calls.filter((c) => c.method === 'PUT' && c.url.endsWith('/users/me/preferences')).map((c) => c.body)).toEqual([{ myProjectsOnly: true }]);
  });

  it('shows an empty state with Clear filters when nothing matches, and clearing brings everything back', async () => {
    renderPage('/projects?q=zzz&owner=u1');
    expect(await screen.findByText('No projects match')).toBeInTheDocument();
    expect(countLine()).toHaveTextContent('No projects');
    await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(cardNames()).toHaveLength(5);
    expect(where()).toBe('/projects');
    expect(screen.getByRole('searchbox', { name: 'Search projects' })).toHaveFocus();
  });

  it('1.23.6: a client found by search — its projects only, with a chip to take it off; Clear filters takes it off too', async () => {
    renderPage('/projects?client=No%20Such%20Client');
    expect(await screen.findByText('No projects match')).toBeInTheDocument();
    expect(screen.getByText('No Such Client')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(cardNames()).toHaveLength(5);
    expect(where()).toBe('/projects');
  });

  it('says when a tab has nothing in it', async () => {
    overview = LIST.filter((p) => p.status !== 'ARCHIVED');
    renderPage('/projects?status=archived');
    expect(await screen.findByText('No archived projects')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Clear filters' })).not.toBeInTheDocument();
  });

  it('invites an administrator to create the first project when there are none', async () => {
    signIn(['ADMIN']);
    overview = [];
    renderPage();
    expect(await screen.findByText('No projects yet', { selector: 'p' })).toBeInTheDocument();
    expect(screen.getByText(/A project holds one piece of work/)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /new project/i })).toHaveLength(2);
    // Nothing to filter yet: no tabs, search, owner or sort, and no "No projects" count line.
    expect(screen.queryByRole('tablist')).toBeNull();
    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(screen.queryByRole('combobox', { name: 'Sort' })).toBeNull();
    expect(screen.queryByTestId('projects-count')).toBeNull();
  });

  it('opens the New project form from the address (/projects?new=1), then drops it from the address', async () => {
    renderPage('/projects?new=1');
    expect(await screen.findByRole('dialog', { name: 'New project' })).toBeInTheDocument();
    await waitFor(() => expect(where()).toBe('/projects'));
  });

  it('beside one or two projects, a tile starts another (not with more, and not while filtering)', async () => {
    overview = LIST.slice(0, 2);
    renderPage();
    await loaded();
    await userEvent.click(screen.getByRole('button', { name: /Start another project/ }));
    expect(await screen.findByRole('dialog', { name: 'New project' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search projects' }), 'rig');
    await waitFor(() => expect(screen.queryByRole('button', { name: /Start another project/ })).toBeNull());
  });

  it('no “Start another project” tile beside three or more projects', async () => {
    renderPage();
    await loaded();
    expect(screen.queryByRole('button', { name: /Start another project/ })).toBeNull();
  });
});

describe('ProjectsPage status tabs on a phone (below 768px)', () => {
  /** Lays the tab row out as a phone would: 300px showing part of 700px of tabs, each 110px wide. */
  function layOut(list: HTMLElement) {
    const metrics = { scrollLeft: 0 };
    Object.defineProperty(list, 'clientWidth', { configurable: true, get: () => 300 });
    Object.defineProperty(list, 'scrollWidth', { configurable: true, get: () => 700 });
    Object.defineProperty(list, 'scrollLeft', { configurable: true, get: () => metrics.scrollLeft, set: (v: number) => { metrics.scrollLeft = v; } });
    list.scrollTo = ((o: ScrollToOptions) => { metrics.scrollLeft = o.left ?? 0; list.dispatchEvent(new Event('scroll')); }) as typeof list.scrollTo;
    within(list).getAllByRole('tab').forEach((t, i) => {
      Object.defineProperty(t, 'offsetLeft', { configurable: true, get: () => 4 + i * 116 });
      Object.defineProperty(t, 'offsetWidth', { configurable: true, get: () => 110 });
    });
    list.dispatchEvent(new Event('scroll'));
    return metrics;
  }

  it('sit in one row that scrolls sideways, each tab whole; they wrap from 768px as before', async () => {
    renderPage();
    await loaded();
    const list = screen.getByRole('tablist', { name: 'Project status' });
    expect(list.className).toMatch(/(^|\s)overflow-x-auto(\s|$)/);
    expect(list.className).toMatch(/(^|\s)md:flex-wrap(\s|$)/);
    expect(list.className).toMatch(/(^|\s)md:overflow-visible(\s|$)/);
    expect(list.className).toMatch(/(^|\s)scroll-row(\s|$)/);
    for (const t of within(list).getAllByRole('tab')) expect(t.className).toMatch(/(^|\s)shrink-0(\s|$)/);
  });

  it('fade at the edge where more tabs are hidden', async () => {
    renderPage();
    await loaded();
    const list = screen.getByRole('tablist', { name: 'Project status' });
    const m = layOut(list);
    await waitFor(() => expect(list).toHaveAttribute('data-more', 'end'));
    m.scrollLeft = 200;
    list.dispatchEvent(new Event('scroll'));
    await waitFor(() => expect(list).toHaveAttribute('data-more', 'both'));
    m.scrollLeft = 400;
    list.dispatchEvent(new Event('scroll'));
    await waitFor(() => expect(list).toHaveAttribute('data-more', 'start'));
  });

  it('a tab chosen before (a reload, a shared link) is scrolled into view once the list has loaded and the tabs have their counts', async () => {
    renderPage('/projects?status=archived');
    // Laid out before the list arrives: the counts that come with it can move the tabs.
    const m = layOut(screen.getByRole('tablist', { name: 'Project status' }));
    await loaded().catch(() => undefined);
    await waitFor(() => expect(m.scrollLeft).toBe(584 + 110 + 32 - 300));
  });

  it('scroll the chosen tab into view (from the keyboard too), clear of the fade', async () => {
    renderPage();
    await loaded();
    const list = screen.getByRole('tablist', { name: 'Project status' });
    const m = layOut(list);
    tab(/^All/).focus();
    await userEvent.keyboard('{End}');
    expect(tab(/^Archived/)).toHaveAttribute('aria-selected', 'true');
    // Archived starts at 584 and is 110 wide: its end and the fade's 32px must be in view.
    await waitFor(() => expect(m.scrollLeft).toBe(584 + 110 + 32 - 300));
    await userEvent.keyboard('{Home}');
    await waitFor(() => expect(m.scrollLeft).toBe(0));
  });
});

describe('ProjectsPage for an administrator', () => {
  beforeEach(() => signIn(['ADMIN']));

  it('opens the new-project form, and the edit form from a card’s “⋯” menu', async () => {
    renderPage();
    await loaded();
    await userEvent.click(screen.getByRole('button', { name: /new project/i }));
    expect(await screen.findByRole('dialog', { name: 'New project' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'More actions for Rig Inspection Portal' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Edit' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit project' });
    expect(within(dialog).getByLabelText(/^name/i)).toHaveValue('Rig Inspection Portal');
    // The form gets the full project (the list doesn't carry the description).
    expect(within(dialog).getByLabelText(/^description/i)).toHaveValue('Inspect every rig twice a year.');
    expect(calls.some((c) => c.method === 'GET' && /\/projects\/p1$/.test(c.url))).toBe(true);
  });

  it('changes a status from the card’s status menu through the API', async () => {
    renderPage();
    await loaded();
    await userEvent.click(screen.getByRole('button', { name: /status: active\. change the status of rig inspection portal/i }));
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'On hold' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT')).toMatchObject({ url: expect.stringMatching(/\/projects\/p1$/), body: { status: 'ON_HOLD' } }));
  });

  it('keeps focus on the status button when the change moves the card within the tab', async () => {
    // Browsers drop focus from an element that is moved in the page (jsdom keeps it): do the same here.
    for (const method of ['insertBefore', 'appendChild'] as const) {
      const original = Node.prototype[method] as (this: Node, ...args: Node[]) => Node;
      vi.spyOn(Node.prototype, method).mockImplementation(function (this: Node, ...args: Node[]) {
        const active = document.activeElement as HTMLElement | null;
        const moving = active && args[0]!.isConnected && args[0]!.contains(active);
        const result = original.apply(this, args);
        if (moving) active.blur();
        return result;
      } as never);
    }
    // Falcon CRM is past its target (attention) with nothing due; Completed sends it down the list.
    overview = LIST.map((p) => (p.id === 'p3' ? { ...p, stats: { ...p.stats, nextDue: null } } : p));
    renderPage();
    await loaded();
    expect(cardNames()).toEqual(['Rig Inspection Portal', 'MICO360 Services', 'Falcon CRM', 'Mobile App (Phase 2)', 'Website Refresh']);
    await userEvent.click(screen.getByRole('button', { name: /change the status of falcon crm/i }));
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'Completed' }));
    await waitFor(() => expect(cardNames()).toEqual(['Rig Inspection Portal', 'MICO360 Services', 'Mobile App (Phase 2)', 'Falcon CRM', 'Website Refresh']));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: /status: completed\. change the status of falcon crm/i })));
  });

  it('shows the new status at once, then puts it back itself and says so when the change fails', async () => {
    renderPage();
    await loaded();
    failUpdate = true;
    holdRefetch = true; // a fresh list from the server would hide whether the page put the status back
    let answer!: () => void;
    updateGate = new Promise<void>((resolve) => (answer = resolve));
    await userEvent.click(screen.getByRole('button', { name: /status: active\. change the status of rig inspection portal/i }));
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'On hold' }));
    // At once, before the server answers:
    expect(await screen.findByRole('button', { name: /status: on hold\. change the status of rig inspection portal/i })).toBeInTheDocument();
    answer();
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t change the status of Rig Inspection Portal.');
    expect(screen.getByRole('button', { name: /status: active\. change the status of rig inspection portal/i })).toBeInTheDocument();
  });

  it('asks before archiving from the status menu, and does nothing when kept', async () => {
    renderPage();
    await loaded();
    await userEvent.click(screen.getByRole('button', { name: /change the status of rig inspection portal/i }));
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'Archived' }));
    const ask = await screen.findByRole('alertdialog', { name: 'Archive Rig Inspection Portal?' });
    await userEvent.click(within(ask).getByRole('button', { name: 'Keep it' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(calls.some((c) => c.method !== 'GET')).toBe(false);
  });

  it('archives through the archive action once confirmed from “⋯”', async () => {
    renderPage();
    await loaded();
    await userEvent.click(screen.getByRole('button', { name: 'More actions for Rig Inspection Portal' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Archive…' }));
    const ask = await screen.findByRole('alertdialog', { name: 'Archive Rig Inspection Portal?' });
    await userEvent.click(within(ask).getByRole('button', { name: 'Archive' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'POST')).toMatchObject({ url: expect.stringMatching(/\/projects\/p1\/archive$/) }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    // It leaves All (archived projects live under their own tab)…
    expect(cardNames()).toEqual(['MICO360 Services', 'Falcon CRM', 'Mobile App (Phase 2)', 'Website Refresh']);
    expect(tab(/^All/)).toHaveAccessibleName('All 4');
    expect(tab(/^Archived/)).toHaveAccessibleName('Archived 2');
    // …and focus, whose "⋯" went with the card, lands on the list rather than nowhere.
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('tabpanel')));
    expect(screen.getByTestId('projects-count')).toHaveTextContent('4 projects · most overdue first');
  });
});

describe('ProjectsPage for someone who is not an administrator', () => {
  beforeEach(() => signIn(['EMPLOYEE']));

  it('offers New project to everyone — the button and the N shortcut — but not “Only my projects”', async () => {
    renderPage();
    await loaded();
    expect(screen.queryByRole('checkbox', { name: 'Only my projects' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /new project/i }));
    expect(await screen.findByRole('dialog', { name: 'New project' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    act(() => {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', code: 'KeyN', bubbles: true, cancelable: true }));
    });
    expect(await screen.findByRole('dialog', { name: 'New project' })).toBeInTheDocument();
  });

  it('invites them to create the first project when they are on none', async () => {
    overview = [];
    renderPage();
    expect(await screen.findByText('No projects yet', { selector: 'p' })).toBeInTheDocument();
    expect(screen.getByText(/create one with “new project”/i)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /new project/i })).toHaveLength(2);
  });

  it('lets them change only the projects they run (as the server says): status, Edit and Archive', async () => {
    overview = LIST.map((p) => ({ ...p, canManage: p.id === 'p1' }));
    renderPage();
    await loaded();
    // Rig Inspection Portal is theirs to run: its status is a menu and "⋯" offers Edit and Archive.
    expect(screen.getByRole('button', { name: /change the status of rig inspection portal/i })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'More actions for Rig Inspection Portal' }));
    expect(screen.getByRole('menuitem', { name: 'Edit' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Archive…' })).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    // The others are only theirs to see: a plain status label and no Edit or Archive.
    expect(screen.queryByRole('button', { name: /change the status of falcon crm/i })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'More actions for Falcon CRM' }));
    expect(screen.queryByRole('menuitem', { name: 'Edit' })).not.toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Archive…' })).not.toBeInTheDocument();
  });
});

describe('ProjectsPage when the projects cannot be loaded', () => {
  it('says so in plain words and loads them on Retry', async () => {
    failOverview = true;
    renderPage();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Couldn’t load projects.');
    expect(alert).not.toHaveTextContent(/API/);
    failOverview = false;
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await loaded();
  });
});

describe('ProjectsPage with “Show my projects only” (1.22)', () => {
  it('starts from the setting: only my projects, ticked, and a line that says so with a way to change it', async () => {
    myProjectsOnly = true;
    signIn(['ADMIN']);
    renderPage();
    await waitFor(() => expect(cardNames()).toEqual(['MICO360 Services', 'Mobile App (Phase 2)', 'Website Refresh']));
    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Only my projects' })).toBeChecked());
    expect(screen.getByText('Showing only your projects')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Change “Show my projects only” in Settings' })).toHaveAttribute('href', '/settings');
    expect(where()).toBe('/projects');
  });

  it('can’t be ticked before the saved setting is known: a click meant to turn it off never turned it on again', async () => {
    myProjectsOnly = true;
    let open = () => {};
    preferenceGate = new Promise((r) => { open = r; });
    signIn(['MANAGER']);
    renderPage();
    const box = await screen.findByRole('checkbox', { name: 'Only my projects' });
    expect(box).toBeDisabled();
    await userEvent.click(box);
    expect(calls.some((c) => c.method === 'PUT')).toBe(false);
    open();
    await waitFor(() => expect(box).toBeEnabled());
    expect(box).toBeChecked();
  });

  it('unticking saves the setting off: every project shows, and it is still off on the next visit', async () => {
    myProjectsOnly = true;
    signIn(['ADMIN']);
    const first = renderPage();
    const box = await screen.findByRole('checkbox', { name: 'Only my projects' });
    await waitFor(() => expect(box).toBeChecked());
    await userEvent.click(box);
    await waitFor(() => expect(cardNames()).toHaveLength(5));
    expect(box).not.toBeChecked();
    expect(calls.filter((c) => c.method === 'PUT' && c.url.endsWith('/users/me/preferences')).map((c) => c.body)).toEqual([{ myProjectsOnly: false }]);
    expect(myProjectsOnly).toBe(false); // kept on the server
    expect(screen.queryByText('Showing only your projects')).not.toBeInTheDocument();
    first.unmount();
    // The next visit (another device or session: nothing in memory) reads it back from the server.
    renderPage();
    await loaded();
    expect(screen.getByRole('checkbox', { name: 'Only my projects' })).not.toBeChecked();
    expect(cardNames()).toHaveLength(5);
  });

  it('ticked again on the next visit when it was saved on: the setting comes back from the server', async () => {
    signIn(['ADMIN']);
    const first = renderPage();
    await loaded();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Only my projects' }));
    await waitFor(() => expect(myProjectsOnly).toBe(true));
    first.unmount();
    renderPage();
    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Only my projects' })).toBeChecked());
    await waitFor(() => expect(cardNames()).toEqual(['MICO360 Services', 'Mobile App (Phase 2)', 'Website Refresh']));
  });

  it('a save that fails leaves the tick as it was and says so', async () => {
    failPreference = true;
    signIn(['ADMIN']);
    renderPage();
    await loaded();
    const box = screen.getByRole('checkbox', { name: 'Only my projects' });
    await userEvent.click(box);
    expect(await screen.findByText('Couldn’t save that change. Please try again.')).toBeInTheDocument();
    expect(box).not.toBeChecked();
    expect(cardNames()).toHaveLength(5);
  });

  it('an administrator on no project yet sees the line and an empty tab, not the first-project invitation', async () => {
    myProjectsOnly = true;
    overview = LIST.map((p) => ({ ...p, mine: false }));
    signIn(['ADMIN']);
    renderPage();
    expect(await screen.findByText('Showing only your projects')).toBeInTheDocument();
    expect(await screen.findByText('No open projects')).toBeInTheDocument();
    expect(screen.queryByText('No projects yet')).not.toBeInTheDocument();
  });

  it('with the setting off: no line, the tick is clear and every project shows', async () => {
    signIn(['ADMIN']);
    renderPage();
    await loaded();
    expect(screen.queryByText('Showing only your projects')).not.toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Only my projects' })).not.toBeChecked();
    expect(calls.some((c) => c.url.includes('?all=1'))).toBe(false);
  });
});

describe('ProjectsPage: Download PDF (1.24.3)', () => {
  it('sends the cards shown, in their order, with the tab and filters in words', async () => {
    Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    renderPage('/projects?status=on-hold&owner=u2&sort=name');
    await screen.findByRole('tablist');
    await userEvent.click(await screen.findByRole('button', { name: 'Download PDF' }));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/projects/overview.pdf'))).toBe(true));
    const sent = calls.find((c) => c.url.endsWith('/projects/overview.pdf'))!;
    expect(sent.method).toBe('POST');
    expect(sent.body).toEqual({ tab: 'on-hold', ids: ['p3'], filters: ['Owner: Omar Said', 'Sort: Name'] });
    click.mockRestore();
  });

  it('every card of “All”, most overdue first, and the search words', async () => {
    Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    renderPage('/projects?q=portal');
    await screen.findByRole('tablist');
    await userEvent.click(await screen.findByRole('button', { name: 'Download PDF' }));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/projects/overview.pdf'))).toBe(true));
    const sent = calls.find((c) => c.url.endsWith('/projects/overview.pdf'))!.body as { ids: string[]; filters: string[]; tab: string };
    expect(sent.tab).toBe('all');
    expect(sent.ids).toEqual(['p1']);
    expect(sent.filters).toEqual(['Search: “portal”', 'Sort: Needs attention']);
    click.mockRestore();
  });
});

// Video findings (Dec 2026): offline with no list on this device is not "No projects".
describe('ProjectsPage offline without its list', () => {
  beforeEach(() => {
    signIn(['EMPLOYEE']);
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    onlineManager.setOnline(false);
  });
  afterEach(() => {
    env.mode = 'tab';
    resetOfflineSyncState();
    onlineManager.setOnline(true);
  });
  const nothingClaimed = () => {
    expect(screen.queryByText(/^No (open )?projects/)).toBeNull();
    expect(screen.queryByRole('tablist')).toBeNull();
  };

  it('the installed app before its first sync: no offline copy yet, connect once', async () => {
    env.mode = 'installed';
    renderPage();
    expect(await screen.findByText('No offline copy yet')).toBeInTheDocument();
    expect(screen.getByText('Connect to the internet once to get your offline copy.')).toBeInTheDocument();
    nothingClaimed();
  });

  it('the installed app with a copy, but this page never opened online: it needs internet', async () => {
    env.mode = 'installed';
    useOfflineSyncState.setState({ lastSyncAt: '2026-10-23T09:00:00.000Z' });
    renderPage();
    expect(await screen.findByText(PAGE_NEEDS_INTERNET)).toBeInTheDocument();
    expect(screen.queryByText('No offline copy yet')).toBeNull();
    nothingClaimed();
  });

  it('a browser tab that lost its connection before the list came: it needs internet', async () => {
    renderPage();
    expect(await screen.findByText(PAGE_NEEDS_INTERNET)).toBeInTheDocument();
    nothingClaimed();
  });

  it('a list kept on the device is shown', async () => {
    env.mode = 'installed';
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qc.setQueryData(['projects', 'overview'], LIST);
    renderPage('/projects', qc);
    await loaded();
    expect(screen.queryByText('No offline copy yet')).toBeNull();
  });

  it('back online: the list opens by itself', async () => {
    env.mode = 'installed';
    renderPage();
    await screen.findByText('No offline copy yet');
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    act(() => {
      window.dispatchEvent(new Event('online'));
      onlineManager.setOnline(true);
    });
    await loaded();
  });
});

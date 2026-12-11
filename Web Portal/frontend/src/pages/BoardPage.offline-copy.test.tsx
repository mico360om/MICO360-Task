import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { render, screen } from '@testing-library/react';
import { BoardPage } from './BoardPage';
import { useAuthStore } from '../stores/auth-store';
import type { KanbanColumnData } from '../components/KanbanColumn';
import type { ApiTask } from '../api/tasks';
import { memoryOfflineStore } from '../lib/offline/db';
import { createOutbox, type Outbox } from '../lib/offline/outbox';
import { createAppQueryClient } from '../lib/query-client';
import { applyOfflineDefaults } from '../lib/offline/persist';
import { NeedsInternetNotice } from '../components/offline/NeedsInternetNotice';
import { getQueue, localStorageQueueStore } from '../lib/offline-queue';
import { act, within } from '@testing-library/react';

// Offline app (Task 15, ruling 4): the installed app offline shows the board from the synced copy.
const offlineEnv = vi.hoisted(() => ({ mode: 'tab' as 'installed' | 'tab', session: null as null | { userId: string; outbox: Outbox; qc: QueryClient } }));
vi.mock('../lib/offline/mode', () => ({ offlineMode: () => offlineEnv.mode, useOfflineMode: () => offlineEnv.mode }));
vi.mock('../lib/offline/sync', () => ({ currentOfflineSession: () => offlineEnv.session }));
vi.mock('../lib/useBoardRealtime', () => ({ useBoardRealtime: () => {} }));
// Fix round 2: the board's drop, to call as a drag would.
const drag = vi.hoisted(() => ({ onMove: null as null | ((key: string, toColumnId: string, toIndex: number) => void) }));
vi.mock('../components/KanbanBoard', () => ({
  KanbanBoard: ({ columns, onMove }: { columns: KanbanColumnData[]; onMove?: (key: string, toColumnId: string, toIndex: number) => void }) => (
    (drag.onMove = onMove ?? null),
    <div data-testid="kanban">
      {columns.map((c) => (
        <section key={c.id} aria-label={c.name}>
          {c.tasks.map((t) => (
            <p key={t.key}>{`${t.key} ${t.title}`}</p>
          ))}
        </section>
      ))}
    </div>
  ),
}));

const project = (id: string, code: string, name: string) => ({ id, code, name, description: null, clientName: null, status: 'ACTIVE', priority: 'HIGH', color: '#8B1E1E', icon: null, imageUrl: null, createdAt: '', updatedAt: '' });
const task = (id: string, key: string, extra: Partial<ApiTask> = {}) =>
  ({ id, key, title: `Pump check ${key}`, description: null, projectId: 'p1', columnId: 'p1-todo', columnCategory: 'TODO', position: 0, priority: 'NORMAL', startDate: null, dueDate: null, progress: 0, completedAt: null, createdAt: '', updatedAt: '', ...extra }) as ApiTask;

let qc: QueryClient;

beforeEach(() => {
  localStorage.clear();
  useAuthStore.getState().setSession({ user: { id: 'u1', email: 'a@b.c', username: 'ada', roles: ['MEMBER'] }, accessToken: 'at', refreshToken: 'rt' });
  // No connection: every request fails as the browser's would.
  vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))));
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  qc = createAppQueryClient();
  applyOfflineDefaults(qc);
  // What the background sync wrote (lib/offline/sync.ts runSync).
  qc.setQueryData(['projects'], [project('p1', 'MICO', 'Pump station'), project('p2', 'OPS', 'Operations')]);
  qc.setQueryData(['board', 'p1'], [task('t1', 'MICO-1'), task('t2', 'MICO-2', { columnId: 'p1-done', columnCategory: 'DONE' })]);
  qc.setQueryData(['tasks', 'all'], [task('t1', 'MICO-1'), task('t9', 'OPS-9', { projectId: 'p2', columnId: 'p2-todo' })]);
  offlineEnv.mode = 'installed';
  offlineEnv.session = { userId: 'u1', outbox: createOutbox(memoryOfflineStore(), async () => ({ status: 0, network: true, body: null, headers: {} }), { locks: null }), qc };
});
afterEach(() => {
  offlineEnv.mode = 'tab';
  offlineEnv.session = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  qc.clear();
});

function renderAt(path: string) {
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <BoardPage />
        <NeedsInternetNotice />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('the Kanban board offline in the installed app (Task 15)', () => {
  it('shows the project’s synced tasks under their statuses — no endless spinner, no error', async () => {
    renderAt('/board?project=p1');
    expect(await screen.findByText('MICO-1 Pump check MICO-1', {}, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.getByText('MICO-2 Pump check MICO-2')).toBeInTheDocument();
    expect(screen.queryByText(/Couldn.t load/i)).not.toBeInTheDocument();
    // Fix round 1 (M-5): the day board offline isn't the server's day rule — it says so.
    expect(screen.getByText('Offline — showing every synced task')).toBeInTheDocument();
  });

  it('All projects: the synced task list', async () => {
    renderAt('/board?project=all');
    expect(await screen.findByText('OPS-9 Pump check OPS-9', {}, { timeout: 3000 })).toBeInTheDocument();
  });
});

describe('fix round 2: a task that needs approval, dragged offline', () => {
  it('snaps back; nothing is queued (new outbox or old queue); only the Needs internet words show', async () => {
    qc.setQueryData(['board', 'p1'], [task('t1', 'MICO-1', { needsApproval: true }), task('t2', 'MICO-2', { columnId: 'p1-done', columnCategory: 'DONE' })]);
    const fetchMock = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
    renderAt('/board?project=p1');
    const card = await screen.findByText('MICO-1 Pump check MICO-1', {}, { timeout: 3000 });
    const from = card.closest('section')!.getAttribute('aria-label');
    const doneColumn = screen.getByText('MICO-2 Pump check MICO-2').closest('section')!;
    const doneId = [...document.querySelectorAll('section')].indexOf(doneColumn);
    expect(doneId).toBeGreaterThan(-1);
    fetchMock.mockClear();
    await act(async () => drag.onMove!('MICO-1', 'p1-done', 0));
    expect(await screen.findByText('Needs internet — this works when you’re back online.')).toBeInTheDocument();
    expect(screen.queryByText(/the move was saved/i)).not.toBeInTheDocument();
    // Back where it was.
    expect(screen.getByText('MICO-1 Pump check MICO-1').closest('section')!.getAttribute('aria-label')).toBe(from);
    expect(within(doneColumn).queryByText('MICO-1 Pump check MICO-1')).toBeNull();
    expect(getQueue(localStorageQueueStore)).toEqual([]);
    expect(await offlineEnv.session!.outbox.list()).toEqual([]);
    expect(fetchMock.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method && (init as RequestInit).method !== 'GET')).toBe(false);
  });
});

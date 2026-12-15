import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ReactNode } from 'react';
import { act, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { ShortcutProvider } from './shortcuts/ShortcutProvider';
import { TaskDrawer } from './TaskDrawer';
import type { ApiTask } from '../api/tasks';
import type { TaskBookmarks } from './bookmarks/TaskBookmarks';

// Keyboard shortcuts, Dec 2026 update: the task panel's own keys — M (done / not done), A (assign to me), C (the
// comment box), B (bookmark), Shift+D (duplicate). Each only when the panel offers that action to this person.
const task: ApiTask = {
  id: 't3', key: 'MICO-3', title: 'Prepare monthly report', description: null, projectId: 'p1', columnId: 'todo', columnCategory: 'TODO', position: 0,
  priority: 'HIGH', startDate: null, dueDate: null, progress: 40, completedAt: null, createdAt: '', updatedAt: '',
} as ApiTask;
const columns = [
  { id: 'backlog', name: 'Backlog', category: 'BACKLOG' as const },
  { id: 'todo', name: 'To Do', category: 'TODO' as const },
  { id: 'done', name: 'Completed', category: 'DONE' as const },
];
const people = [
  { id: 'me', name: 'Sara Admin' },
  { id: 'omar', name: 'Omar Haddad' },
];

function wrap(ui: ReactNode) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <ShortcutProvider>{ui}</ShortcutProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
const drawer = (extra: Record<string, unknown> = {}) =>
  wrap(<TaskDrawer task={task} checklist={[]} comments={[]} statusColumns={columns} assignableUsers={people} assignees={[]} myId="me" onClose={vi.fn()} {...extra} />);
const press = (code: string, key: string, init: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key, code, ...init });
  act(() => {
    (document.activeElement ?? document.body).dispatchEvent(e);
  });
  return e;
};
const inPanel = () => screen.getByRole('button', { name: 'Close' }).focus();
const bookmarks = (on = false): TaskBookmarks => ({
  taskBookmarkId: on ? 'b1' : null,
  isCommentBookmarked: () => false,
  toggleTask: vi.fn(),
  toggleComment: vi.fn(),
  setNote: vi.fn(),
  offerNoteFor: null,
  dismissNote: vi.fn(),
  error: null,
  clearError: vi.fn(),
});

beforeEach(() => localStorage.clear());

describe('the task panel’s own keys', () => {
  it('M marks the task done (its project’s done column) and says so', async () => {
    const onChangeStatus = vi.fn();
    drawer({ onChangeStatus });
    inPanel();
    expect(press('KeyM', 'm').defaultPrevented).toBe(true);
    expect(onChangeStatus).toHaveBeenCalledWith('done');
    expect(await screen.findByText('Status: Completed')).toBeInTheDocument();
  });

  it('M on a done task opens it again (To Do)', () => {
    const onChangeStatus = vi.fn();
    drawer({ onChangeStatus, task: { ...task, columnId: 'done', columnCategory: 'DONE' } });
    inPanel();
    press('KeyM', 'm');
    expect(onChangeStatus).toHaveBeenCalledWith('todo');
  });

  it('M does nothing when the status can’t be changed (an archived task)', () => {
    drawer({ onChangeStatus: undefined });
    inPanel();
    expect(press('KeyM', 'm').defaultPrevented).toBe(false);
  });

  it('A assigns me; already assigned it just says so', async () => {
    const onAssignUser = vi.fn();
    const { unmount } = drawer({ onAssignUser });
    inPanel();
    press('KeyA', 'a');
    expect(onAssignUser).toHaveBeenCalledWith('me');
    expect(await screen.findByText('Assigned to you')).toBeInTheDocument();
    unmount();
    const again = vi.fn();
    drawer({ onAssignUser: again, assignees: [{ id: 'me', name: 'Sara Admin' }] });
    inPanel();
    press('KeyA', 'a');
    expect(again).not.toHaveBeenCalled();
    expect(await screen.findByText('You’re already assigned')).toBeInTheDocument();
  });

  it('A does nothing for someone who can’t be assigned here (not on the project)', () => {
    const onAssignUser = vi.fn();
    drawer({ onAssignUser, myId: 'stranger' });
    inPanel();
    expect(press('KeyA', 'a').defaultPrevented).toBe(false);
    expect(onAssignUser).not.toHaveBeenCalled();
  });

  it('C jumps to the comment box (and it says its key)', () => {
    drawer({ onAddComment: vi.fn() });
    inPanel();
    press('KeyC', 'c');
    const box = screen.getByRole('textbox', { name: 'Add a comment' });
    expect(document.activeElement).toBe(box);
    expect(box).toHaveAttribute('aria-keyshortcuts', 'C');
    // Typing C there types it.
    expect(press('KeyC', 'c').defaultPrevented).toBe(false);
  });

  it('B bookmarks the task or removes its bookmark', async () => {
    const bm = bookmarks(false);
    const { unmount } = drawer({ bookmarks: bm });
    inPanel();
    press('KeyB', 'b');
    expect(bm.toggleTask).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('Bookmarked')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Bookmark this task' })).toHaveAttribute('aria-keyshortcuts', 'B');
    unmount();
    const on = bookmarks(true);
    drawer({ bookmarks: on });
    inPanel();
    press('KeyB', 'b');
    expect(await screen.findByText('Bookmark removed')).toBeInTheDocument();
  });

  it('Shift+D opens Duplicate', () => {
    const onDuplicate = vi.fn();
    drawer({ onDuplicate });
    inPanel();
    press('KeyD', 'D', { shiftKey: true });
    expect(onDuplicate).toHaveBeenCalledTimes(1);
  });

  it('none of them while typing in the panel, or with single keys switched off', () => {
    localStorage.setItem('mico360.shortcuts.singleKeys', 'off');
    const onChangeStatus = vi.fn();
    const onDuplicate = vi.fn();
    drawer({ onChangeStatus, onDuplicate, onAddComment: vi.fn() });
    inPanel();
    press('KeyM', 'm');
    press('KeyD', 'D', { shiftKey: true });
    press('KeyC', 'c');
    expect(onChangeStatus).not.toHaveBeenCalled();
    expect(onDuplicate).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close' }));
  });
});

import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { CommentsSection, type DrawerComment } from './comments';
import { FromCommentLink } from './comment-task-links';

// Comment to task (25 Dec 2026): "Make a task" beside Reply and Bookmark, "Task: ACME-7" under a comment a task was
// made from, and "From a comment on ACME-1" on that task.
const comment = (id: string, more: Partial<DrawerComment> = {}): DrawerComment => ({ id, body: `Comment ${id}`, authorName: 'Bilal Khan', createdAt: '2026-12-25T08:00:00Z', ...more });
const Where = () => {
  const { search } = useLocation();
  return <output data-testid="where">{search}</output>;
};

describe('Make a task under a comment', () => {
  it('on every comment and reply, not on one still waiting to be sent or a deleted one', async () => {
    const onMakeTask = vi.fn();
    render(<CommentsSection comments={[comment('a'), comment('a1', { parentId: 'a' }), comment('w', { waiting: true }), comment('g1', { parentId: 'gone' })]} people={[]} onMakeTask={onMakeTask} />);
    const buttons = screen.getAllByRole('button', { name: 'Make a task from comment by Bilal Khan' });
    expect(buttons).toHaveLength(3);
    await userEvent.click(within(document.getElementById('comment-a1')!).getByRole('button', { name: /^Make a task/ }));
    expect(onMakeTask).toHaveBeenCalledWith('a1');
    expect(within(document.getElementById('comment-w')!).queryByRole('button', { name: /^Make a task/ })).toBeNull();
  });

  it('nobody who can’t add tasks here sees it, but the links stay', () => {
    render(<CommentsSection comments={[comment('a', { tasks: [{ id: 't7', key: 'ACME-7' }] })]} people={[]} />);
    expect(screen.queryByRole('button', { name: /^Make a task/ })).toBeNull();
    expect(screen.getByText(/^Task:/)).toHaveTextContent('Task: ACME-7');
  });

  it('every task made from it, each opening that task; the button stays', async () => {
    render(
      <MemoryRouter initialEntries={['/tasks?task=t1&item=i1&comment=c9']}>
        <CommentsSection comments={[comment('a', { tasks: [{ id: 't7', key: 'ACME-7' }, { id: 't8', key: 'ACME-8' }] })]} people={[]} onMakeTask={vi.fn()} />
        <Where />
      </MemoryRouter>,
    );
    expect(screen.getByText(/^Tasks:/)).toHaveTextContent('Tasks: ACME-7, ACME-8');
    expect(screen.getByRole('button', { name: /^Make a task/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('link', { name: 'Open ACME-8, a task made from this comment' }));
    expect(screen.getByTestId('where')).toHaveTextContent('?task=t8');
    expect(screen.getByTestId('where')).not.toHaveTextContent(/item|comment/);
  });
});

describe('From a comment on …', () => {
  it('opens the source task at the comment', async () => {
    render(
      <MemoryRouter initialEntries={['/tasks?task=t7']}>
        <FromCommentLink from={{ id: 't1', key: 'ACME-1', commentId: 'c1' }} />
        <Where />
      </MemoryRouter>,
    );
    const link = screen.getByRole('link', { name: 'Open ACME-1, the task with the comment this was made from' });
    expect(link).toHaveAttribute('href', '/tasks?task=t1&comment=c1');
    await userEvent.click(link);
    expect(screen.getByTestId('where')).toHaveTextContent('?task=t1&comment=c1');
  });
  it('a comment deleted since: just the task', () => {
    render(<FromCommentLink from={{ id: 't1', key: 'ACME-1', commentId: null }} />);
    expect(screen.getByRole('link')).toHaveAttribute('href', '?task=t1');
  });
});

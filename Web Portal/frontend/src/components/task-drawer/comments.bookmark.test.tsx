import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CommentsSection, type DrawerComment } from './comments';
import { COMMENTS_PAGE } from '../../lib/comment-feed';

// 1.25.0 Bookmarks on a comment: a Bookmark toggle beside Reply, a mark on a bookmarked one, and opening the panel
// at a comment (…&comment=<id>) brings it into view — further back than the first page too.
const at = (min: number) => new Date(Date.UTC(2026, 10, 10, 8, min)).toISOString();
const comment = (id: string, min: number, more: Partial<DrawerComment> = {}): DrawerComment => ({ id, body: `Comment ${id}`, authorName: 'Bilal Khan', createdAt: at(min), ...more });

afterEach(() => vi.restoreAllMocks());

describe('CommentsSection: bookmarks (1.25.0)', () => {
  it('offers Bookmark on each comment and reply, pressed when bookmarked', async () => {
    const toggle = vi.fn();
    const list = [comment('a', 1), comment('a1', 2, { parentId: 'a' }), comment('b', 3)];
    render(<CommentsSection comments={list} people={[]} onAdd={vi.fn()} bookmarks={{ isBookmarked: (id) => id === 'b', toggle }} />);
    const off = screen.getAllByRole('button', { name: 'Bookmark comment by Bilal Khan' });
    expect(off).toHaveLength(2);
    off.forEach((b) => expect(b).toHaveAttribute('aria-pressed', 'false'));
    const on = screen.getByRole('button', { name: 'Remove bookmark from comment by Bilal Khan' });
    expect(on).toHaveAttribute('aria-pressed', 'true');
    expect(within(document.getElementById('comment-b')!).getByLabelText('Bookmarked')).toBeInTheDocument();
    await userEvent.click(off[0]!);
    expect(toggle).toHaveBeenCalledWith(expect.stringMatching(/^a1?$/));
  });

  it('offers no Bookmark without the bookmarks prop', () => {
    render(<CommentsSection comments={[comment('a', 1)]} people={[]} onAdd={vi.fn()} />);
    expect(screen.queryByRole('button', { name: /Bookmark comment/ })).toBeNull();
  });

  it('brings a comment beyond the first page into view and marks it', async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const many = Array.from({ length: COMMENTS_PAGE + 5 }, (_, i) => comment(`c${i}`, i));
    // The oldest comment is shown last: past the first page.
    render(<CommentsSection comments={many} people={[]} onAdd={vi.fn()} focusCommentId="c0" />);
    await waitFor(() => expect(document.getElementById('comment-c0')).not.toBeNull());
    await waitFor(() => expect(document.getElementById('comment-c0')).toHaveAttribute('data-found', 'true'));
    expect(scroll).toHaveBeenCalled();
  });

  it('marks a reply it was opened at', async () => {
    Element.prototype.scrollIntoView = vi.fn();
    render(<CommentsSection comments={[comment('a', 1), comment('a1', 2, { parentId: 'a' })]} people={[]} onAdd={vi.fn()} focusCommentId="a1" />);
    await waitFor(() => expect(document.getElementById('comment-a1')).toHaveAttribute('data-found', 'true'));
  });

  it('says so when the comment it was opened at is gone', async () => {
    render(<CommentsSection comments={[comment('a', 1)]} people={[]} onAdd={vi.fn()} focusCommentId="zzz" />);
    expect(await screen.findByText('That comment is no longer available.')).toBeInTheDocument();
  });

  it('review M3: a deleted comment whose replies remain (its "Comment deleted" place) is gone too', async () => {
    render(<CommentsSection comments={[comment('a1', 2, { parentId: 'a' })]} people={[]} onAdd={vi.fn()} focusCommentId="a" />);
    expect(screen.getByText('Comment deleted')).toBeInTheDocument();
    expect(await screen.findByText('That comment is no longer available.')).toBeInTheDocument();
  });

  it('waits for the comments to load before deciding it is gone', () => {
    render(<CommentsSection comments={[]} loaded={false} people={[]} onAdd={vi.fn()} focusCommentId="a" />);
    expect(screen.queryByText('That comment is no longer available.')).toBeNull();
  });
});

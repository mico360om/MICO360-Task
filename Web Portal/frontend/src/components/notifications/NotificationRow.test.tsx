import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NotificationRow } from './NotificationRow';
import type { ApiNotification } from '../../api/notifications';

const lines = Array.from({ length: 12 }, (_, i) => `• ACME-${i + 1} Pour slab ${i + 1} (overdue, due 2026-09-02)`);
const digest: ApiNotification = {
  id: 'n1', type: 'TASK_DIGEST', title: 'Your daily digest — 12 overdue', body: lines.join('\n'), readAt: null, createdAt: '2026-12-18T05:00:00.000Z',
};
const row = (n: ApiNotification, onOpen = vi.fn()) =>
  render(<ul><NotificationRow n={n} timeZone="Asia/Muscat" selectable={false} selected={false} onToggleSelect={vi.fn()} onOpen={onOpen} onToggleRead={vi.fn()} onRemove={vi.fn()} /></ul>);

describe('NotificationRow: a long notice (speed & ease of use, Dec 2026)', () => {
  it('the daily digest shows its first lines and “Show all”, which opens the rest without opening the notice', async () => {
    const onOpen = vi.fn();
    row(digest, onOpen);
    expect(screen.getByText(/ACME-3 Pour slab 3/)).toBeInTheDocument();
    expect(screen.queryByText(/ACME-4 Pour slab 4/)).toBeNull();
    expect(screen.getByText('and 9 more')).toBeInTheDocument();
    const more = screen.getByRole('button', { name: 'Show all' });
    expect(more).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(more);
    expect(screen.getByText(/ACME-12 Pour slab 12/)).toBeInTheDocument();
    expect(onOpen).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Show less' }));
    expect(screen.queryByText(/ACME-12 Pour slab 12/)).toBeNull();
  });

  it('a short notice is shown whole, with no button', () => {
    row({ ...digest, type: 'TASK_ASSIGNED', body: 'You were assigned\nby Sam' });
    expect(screen.getByText(/You were assigned/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Show all' })).toBeNull();
  });
});

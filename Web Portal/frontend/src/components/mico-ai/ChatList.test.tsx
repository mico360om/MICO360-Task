import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ChatList, chatWhen } from './ChatList';

const chat = { id: 'c1', title: 'Overdue tasks', createdAt: '2026-11-04T08:00:00Z', updatedAt: '2026-11-04T08:00:00Z', lastMessageAt: '2026-11-04T08:00:00Z', match: null };

describe('MICO AI chat list: buttons a finger can hit (1.22 design pass)', () => {
  it('New chat, a chat and its "More for…" button are 44px on a touch screen', () => {
    render(
      <ChatList chats={[chat]} activeId={null} query="" onQuery={vi.fn()} onOpen={vi.fn()} onNew={vi.fn()} onRename={vi.fn()} onDelete={vi.fn()} timeZone="Asia/Muscat" now={new Date('2026-11-04T09:00:00Z')} />,
    );
    expect(screen.getByRole('button', { name: /New chat/ }).className).toContain('touch-wide:!min-h-11');
    expect(screen.getByRole('button', { name: /^Overdue tasks/ }).className).toContain('touch-wide:!min-h-11');
    const more = screen.getByRole('button', { name: 'More for Overdue tasks' }).className;
    expect(more).toContain('touch-wide:h-11');
    expect(more).toContain('touch-wide:w-11');
  });
});

describe('when each chat was last used (24 Dec 2026)', () => {
  it('a time today and yesterday, a weekday this week, else a date — in the person’s time zone', () => {
    const now = new Date('2026-11-04T09:00:00Z');
    const at = (iso: string) => chatWhen(iso, now, 'Asia/Muscat');
    expect(at('2026-11-04T08:00:00Z')).toBe('12:00');
    expect(at('2026-11-03T05:30:00Z')).toBe('09:30');
    expect(at('2026-11-01T08:00:00Z')).toBe('Sun');
    expect(at('2026-10-20T08:00:00Z')).toBe('20 Oct');
    expect(at('2025-10-20T08:00:00Z')).toBe('20 Oct 2025');
    expect(at('')).toBe('');
  });
});

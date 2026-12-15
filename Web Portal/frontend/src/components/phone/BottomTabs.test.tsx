import { describe, it, expect, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BottomTabs } from './BottomTabs';

function renderTabs(path = '/dashboard', props: Partial<Parameters<typeof BottomTabs>[0]> = {}) {
  const onMore = vi.fn();
  render(
    <MemoryRouter initialEntries={[path]}>
      <BottomTabs chatUnread={0} tasksDue={0} moreOpen={false} onMore={onMore} {...props} />
    </MemoryRouter>,
  );
  return { onMore, nav: screen.getByRole('navigation', { name: 'Quick menu' }) };
}

describe('BottomTabs: the phone’s tab bar (owner 15 Dec 2026)', () => {
  it('Home, My Tasks, Meetings, Chat and More, in that order', () => {
    const { nav } = renderTabs();
    const names = [...within(nav).getAllByRole('link'), within(nav).getByRole('button')].map((e) => e.textContent?.trim());
    expect(names).toEqual(['Home', 'My Tasks', 'Meetings', 'Chat', 'More']);
    expect(within(nav).getByRole('link', { name: 'Home' })).toHaveAttribute('href', '/dashboard');
    expect(within(nav).getByRole('link', { name: 'My Tasks' })).toHaveAttribute('href', '/my-tasks');
    expect(within(nav).getByRole('link', { name: 'Meetings' })).toHaveAttribute('href', '/meetings');
    expect(within(nav).getByRole('link', { name: 'Chat' })).toHaveAttribute('href', '/chat');
  });

  it('marks the page you are on (a meeting is under Meetings)', () => {
    const { nav } = renderTabs('/meetings/m1');
    expect(within(nav).getByRole('link', { name: 'Meetings' })).toHaveAttribute('aria-current', 'page');
    expect(within(nav).getByRole('link', { name: 'Home' })).not.toHaveAttribute('aria-current');
  });

  it('only on a phone: hidden from the md width, where the side menu is', () => {
    const { nav } = renderTabs();
    expect(nav.className).toContain('md:hidden');
    expect(nav).toHaveAttribute('data-bottom-tabs');
  });

  it('badges: what is due on My Tasks, unread messages on Chat — in the names too', () => {
    const { nav } = renderTabs('/dashboard', { tasksDue: 15, chatUnread: 120 });
    const tasks = within(nav).getByRole('link', { name: 'My Tasks, 15 due now' });
    expect(tasks.querySelector('[data-tab-badge]')).toHaveTextContent('15');
    const chat = within(nav).getByRole('link', { name: 'Chat, 120 unread messages' });
    expect(chat.querySelector('[data-tab-badge]')).toHaveTextContent('99+');
  });

  it('no badge when nothing is due or unread', () => {
    const { nav } = renderTabs();
    expect(nav.querySelector('[data-tab-badge]')).toBeNull();
  });

  it('More opens the full menu (a dialog), says whether it is open, and is the tour’s menu stop', async () => {
    const { nav, onMore } = renderTabs('/dashboard', { moreOpen: true });
    const more = within(nav).getByRole('button', { name: 'More' });
    expect(more).toHaveAttribute('aria-haspopup', 'dialog');
    expect(more).toHaveAttribute('aria-expanded', 'true');
    expect(more).toHaveAttribute('data-tour', 'menu');
    await userEvent.click(more);
    expect(onMore).toHaveBeenCalledOnce();
  });
});

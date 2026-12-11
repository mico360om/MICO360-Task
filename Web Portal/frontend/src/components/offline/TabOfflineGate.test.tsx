import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const env = vi.hoisted(() => ({ mode: 'tab' as 'installed' | 'tab' }));
vi.mock('../../lib/offline/mode', () => ({ offlineMode: () => env.mode, useOfflineMode: () => env.mode }));

import { TabOfflineGate } from './NeedsInternet';
import { PAGE_NEEDS_INTERNET } from '../../lib/offline/online-only';

afterEach(() => {
  env.mode = 'tab';
  vi.restoreAllMocks();
});

const goOffline = () => vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
const page = (path: string) =>
  render(
    <TabOfflineGate path={path}>
      <p>the page</p>
    </TabOfflineGate>,
  );

// Offline app (Task 16, design §2): the worker opens the app shell in a tab too (it can't tell a tab from the installed
// app). A tab has no offline copy, so a tab that opened with no internet shows the full-page card instead of a broken page.
describe('<TabOfflineGate> (Task 16)', () => {
  it('a tab opened offline: the full-page "needs internet" card', () => {
    goOffline();
    page('/board');
    expect(screen.getByText(PAGE_NEEDS_INTERNET)).toBeInTheDocument();
    expect(screen.queryByText('the page')).not.toBeInTheDocument();
  });

  it('a tab opened offline on an inspection or a door screen: the page as before (they keep their own copy)', () => {
    goOffline();
    for (const path of ['/inspections/i1', '/door']) {
      const { unmount } = page(path);
      expect(screen.getByText('the page'), path).toBeInTheDocument();
      unmount();
    }
  });

  it('back online: the page opens by itself', () => {
    const onLine = goOffline();
    page('/calendar');
    expect(screen.queryByText('the page')).not.toBeInTheDocument();
    onLine.mockReturnValue(true);
    act(() => void window.dispatchEvent(new Event('online')));
    expect(screen.getByText('the page')).toBeInTheDocument();
  });

  // Fix round 1 (M8): "Try again" opens the page (the browser's online flag can lag behind a working connection).
  it('"Try again" drops the card and opens the page', async () => {
    goOffline();
    page('/board');
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(screen.getByText('the page')).toBeInTheDocument();
    expect(screen.queryByText(PAGE_NEEDS_INTERNET)).not.toBeInTheDocument();
  });

  it('a tab online: unchanged, even if it goes offline later', () => {
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    page('/board');
    onLine.mockReturnValue(false);
    act(() => void window.dispatchEvent(new Event('offline')));
    expect(screen.getByText('the page')).toBeInTheDocument();
  });

  it('the installed app offline: the page (it opens from its offline copy)', () => {
    env.mode = 'installed';
    goOffline();
    page('/board');
    expect(screen.getByText('the page')).toBeInTheDocument();
  });
});

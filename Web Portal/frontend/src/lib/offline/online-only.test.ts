import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';

const env = vi.hoisted(() => ({ mode: 'tab' as 'installed' | 'tab' }));
vi.mock('./mode', () => ({ offlineMode: () => env.mode }));

import { isOnlineOnlyRoute, NEEDS_INTERNET, ONLINE_ONLY_ROUTES, PAGE_NEEDS_INTERNET, useNeedsInternet } from './online-only';

afterEach(() => {
  env.mode = 'tab';
  vi.restoreAllMocks();
});

const goOffline = () => vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);

describe('the online-only pages (Task 15)', () => {
  it('lists the admin pages, reports, MICO AI, server search, rooms, course management, the Recycle Bin and imports', () => {
    for (const path of ['/admin', '/admin/users', '/admin/settings/kpis', '/reports', '/reports/x', '/mico-ai', '/search', '/rooms', '/door/confirm/abc', '/training/manage', '/training/manage/courses/1', '/learning/manage', '/recycle-bin', '/import', '/imports/42', '/settings', '/profile']) {
      expect(isOnlineOnlyRoute(path), path).toBe(true);
    }
    expect(ONLINE_ONLY_ROUTES).toContain('/admin');
  });

  it('leaves the pages the offline copy serves (and look-alike paths) alone', () => {
    for (const path of ['/dashboard', '/my-tasks', '/board', '/calendar', '/meetings', '/meetings/1', '/projects/p1', '/training', '/training/courses/1', '/searching', '/administrator', '/settings-help', '/']) {
      expect(isOnlineOnlyRoute(path), path).toBe(false);
    }
  });

  // Final re-review: chat is no longer in the saved copy — offline it shows the Needs internet card, not an empty chat.
  it('the Chat page needs internet', () => {
    for (const path of ['/chat', '/chat?dm=u1']) expect(isOnlineOnlyRoute(path.split('?')[0]!), path).toBe(true);
    expect(isOnlineOnlyRoute('/chatter')).toBe(false);
  });

  it('has the exact words', () => {
    expect(NEEDS_INTERNET).toBe('Needs internet');
    expect(PAGE_NEEDS_INTERNET).toBe('This page needs internet. You’re offline — it opens when you’re back online.');
  });
});

describe('useNeedsInternet', () => {
  it('is false in a normal tab, even offline (a tab behaves as today)', () => {
    goOffline();
    const { result } = renderHook(() => useNeedsInternet());
    expect(result.current).toBe(false);
  });

  it('is false in the installed app while online', () => {
    env.mode = 'installed';
    const { result } = renderHook(() => useNeedsInternet());
    expect(result.current).toBe(false);
  });

  it('is true in the installed app offline, and follows the connection', () => {
    env.mode = 'installed';
    const offline = goOffline();
    const { result } = renderHook(() => useNeedsInternet());
    expect(result.current).toBe(true);
    offline.mockReturnValue(true);
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    expect(result.current).toBe(false);
    offline.mockReturnValue(false);
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    expect(result.current).toBe(true);
  });
});

import { describe, it, expect } from 'vitest';
import { WINDOW_FIT_PAGES, pageFrameClass, pageLayout } from './page-layout';

describe('pageLayout (how wide a page is, and whether it is sized to the window)', () => {
  it('gives every page the full width (owner, 10 Dec 2026): no 1680px limit anywhere', () => {
    for (const path of ['/dashboard', '/projects', '/projects/p1', '/meetings', '/meetings/m1', '/settings', '/management', '/reports', '/admin/users', '/admin/clients', '/admin/guests', '/admin/rooms', '/admin/settings', '/admin/ai', '/my-tasks', '/action-items', '/templates', '/notifications', '/activity', '/learn', '/kpis/u1', '/board', '/calendar', '/rooms']) {
      expect(pageLayout(path).wide, path).toBe(true);
    }
    expect(pageFrameClass()).toBe('mx-auto w-[95%]');
    expect(pageFrameClass()).not.toMatch(/max-w-/);
  });

  it('knows the pages that size themselves to the window (their footer stays in view)', () => {
    // 1.23.8: the Timeline too (its chart grows to the window's height).
    expect(WINDOW_FIT_PAGES).toEqual(['/chat', '/mico-ai', '/calendar', '/board', '/timeline']);
    expect(pageLayout('/chat').fitsWindow).toBe(true);
    expect(pageLayout('/chat/abc').fitsWindow).toBe(true);
    expect(pageLayout('/board').fitsWindow).toBe(true);
    expect(pageLayout('/boards').fitsWindow).toBe(false);
    expect(pageLayout('/dashboard').fitsWindow).toBe(false);
  });
});

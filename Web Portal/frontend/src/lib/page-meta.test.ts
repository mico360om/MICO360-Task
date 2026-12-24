import { describe, it, expect, beforeEach } from 'vitest';
import { applyPageMeta, pageMetaFor, PRODUCT_NAME } from './page-meta';

describe('pageMetaFor', () => {
  it('names every page of the portal', () => {
    const titles: Record<string, string> = {
      '/login': 'Sign in',
      '/forgot': 'Forgot password',
      '/reset': 'Reset password',
      '/privacy': 'Privacy policy',
      '/terms': 'Terms of use',
      '/dashboard': 'Dashboard',
      '/board': 'Kanban Board',
      '/projects': 'Projects',
      '/projects/abc123': 'Project',
      '/my-tasks': 'My Tasks',
      '/calendar': 'Calendar',
      '/timeline': 'Timeline',
      '/workload': 'Workload',
      '/management': 'Management',
      '/meetings': 'Meetings',
      '/meetings/abc123': 'Meeting',
      '/my-action-items': 'My Action Items',
      '/templates': 'Templates',
      '/chat': 'Chat',
      '/mico-ai': 'MICO AI',
      '/activity': 'Activity',
      '/search': 'Search results',
      '/notifications': 'Notifications',
      '/settings': 'Settings',
      '/profile': 'Your profile',
      '/reports': 'Reports',
      '/admin/settings': 'System Settings',
      '/admin/ai': 'AI Management',
      '/admin/audit': 'Audit Logs',
      '/admin/error-log': 'Error Log',
      '/admin/users': 'User Management',
      '/admin/companies': 'Companies',
      // 1.24 The admins' list of guests.
      '/admin/guests': 'Guest contacts',
      // 1.28 Meeting rooms.
      '/admin/rooms': 'Manage rooms',
      '/rooms': 'Rooms',
      '/admin/clients': 'Clients',
      '/client/AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcde': 'Shared project',
      '/privacy/client': 'Privacy notice for clients',
      // 1.23 The Client portal.
      '/portal': 'Your projects',
      '/portal/projects/p1/progress': 'Progress & tasks',
      '/portal/projects/p1/tasks/t1': 'Shared task',
      '/portal/projects/p1/meetings': 'Meetings & minutes',
      '/portal/projects/p1/meetings/m1': 'Shared meeting',
    };
    for (const [path, title] of Object.entries(titles)) expect(pageMetaFor(path).title, path).toBe(title);
    // Every title is different, so browser tabs and history can be told apart.
    expect(new Set(Object.values(titles)).size).toBe(Object.keys(titles).length);
  });

  it('only the sign-in, privacy and terms pages may be listed by search engines', () => {
    for (const path of ['/login', '/login/', '/privacy', '/terms']) expect(pageMetaFor(path).indexable, path).toBe(true);
    for (const path of ['/dashboard', '/projects/abc', '/admin/users', '/reset', '/forgot', '/somewhere-new', '/client/AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcde', '/portal', '/portal/projects/p1']) {
      expect(pageMetaFor(path).indexable, path).toBe(false);
    }
  });

  it('an unknown address gets the product name and stays private', () => {
    expect(pageMetaFor('/somewhere-new')).toEqual({ title: '', indexable: false });
  });
});

describe('applyPageMeta', () => {
  beforeEach(() => {
    document.title = '';
    document.head.querySelectorAll('meta[name="robots"]').forEach((m) => m.remove());
  });

  it('sets the tab title as "Page · Product"', () => {
    applyPageMeta('/calendar');
    expect(document.title).toBe(`Calendar · ${PRODUCT_NAME}`);
    applyPageMeta('/somewhere-new');
    expect(document.title).toBe(PRODUCT_NAME);
  });

  it('puts a specific name first when the page knows one (a project, a meeting)', () => {
    applyPageMeta('/projects/abc', 'Rig Inspection Portal');
    expect(document.title).toBe(`Rig Inspection Portal · Project · ${PRODUCT_NAME}`);
  });

  it('marks private pages noindex and clears the mark on public pages', () => {
    const robots = () => document.head.querySelector('meta[name="robots"]')?.getAttribute('content') ?? null;
    applyPageMeta('/dashboard');
    expect(robots()).toBe('noindex, nofollow');
    applyPageMeta('/login');
    expect(robots()).toBeNull();
    applyPageMeta('/reset');
    expect(robots()).toBe('noindex, nofollow');
    expect(document.head.querySelectorAll('meta[name="robots"]')).toHaveLength(1);
  });
});

describe('every page in App.tsx has a tab title (1.34.1)', () => {
  it('no top-level route falls back to the bare product name', async () => {
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const app = readFileSync(resolve(__dirname, '../App.tsx'), 'utf8');
    const routes = [...new Set([...app.matchAll(/path="(\/[^"]*)"/g)].map((m) => m[1]!))].filter((r) => r !== '/' && r !== '*');
    const missing = routes.filter((r) => pageMetaFor(r.replace(/:[^/]+/g, 'x').replace(/\/\*$/, '')).title === '');
    expect(missing).toEqual([]);
  });
});

describe('the canonical address (25 Dec 2026)', () => {
  it('follows the public page and is taken away on a private one', () => {
    document.head.insertAdjacentHTML('beforeend', '<link rel="canonical" href="https://task.example/login">');
    const canonical = () => document.head.querySelector('link[rel="canonical"]')?.getAttribute('href') ?? null;
    // The site root: past the dashboard to the sign-in page.
    applyPageMeta('/');
    applyPageMeta('/dashboard');
    expect(canonical()).toBeNull();
    applyPageMeta('/login');
    expect(canonical()).toBe('https://task.example/login');
    applyPageMeta('/privacy/');
    expect(canonical()).toBe('https://task.example/privacy');
    applyPageMeta('/projects');
    expect(canonical()).toBeNull();
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import { useTaskFieldsOf } from './useProjectTaskFields';
import { useAuthStore } from '../stores/auth-store';

// Speed check (18 Dec 2026, item 7): My Tasks asked for each project's custom fields one at a time (40 requests for an
// administrator). Several projects now come in one request; one project still reads its own list (shared with its form).
const field = (id: string, archived = false) => ({ id, name: id, type: 'TEXT', archived, showOnCard: true, required: false, options: [], position: 0 });
let urls: string[];

beforeEach(() => {
  urls = [];
  useAuthStore.getState().setSession({ user: { id: 'u1', email: 'a@b.c', username: 'ada', roles: ['EMPLOYEE'] }, accessToken: 'at', refreshToken: 'rt' });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const u = String(url);
      urls.push(u.replace(/^.*\/api\/v1/, ''));
      const body = u.includes('/task-fields?projectIds=')
        ? { data: { p1: [field('f1'), field('old', true)], p2: [field('f2')] } }
        : { data: { fields: [field('f9')], canManage: false } };
      return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{children}</QueryClientProvider>;

describe('useTaskFieldsOf', () => {
  it('several projects: one request, live fields by project (archived ones left out)', async () => {
    const { result } = renderHook(() => useTaskFieldsOf(['p2', 'p1', 'p1', 'p3']), { wrapper });
    await waitFor(() => expect(result.current.get('p1')?.map((f) => f.id)).toEqual(['f1']));
    expect(result.current.get('p2')?.map((f) => f.id)).toEqual(['f2']);
    // A project the server left out (not visible): no fields.
    expect(result.current.get('p3')).toEqual([]);
    expect(urls.filter((u) => u.includes('task-fields'))).toEqual(['/task-fields?projectIds=p1%2Cp2%2Cp3']);
  });

  it('one project: its own list, as before', async () => {
    const { result } = renderHook(() => useTaskFieldsOf(['p9']), { wrapper });
    await waitFor(() => expect(result.current.get('p9')?.map((f) => f.id)).toEqual(['f9']));
    expect(urls.filter((u) => u.includes('task-fields'))).toEqual(['/projects/p9/task-fields']);
  });
});

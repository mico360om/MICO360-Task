import { describe, it, expect, vi, afterEach } from 'vitest';
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import { useMonthlyMenu } from './monthly-reports-access';

afterEach(() => vi.unstubAllGlobals());

const menu = async (access: object) => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ data: { submitter: false, reviewer: false, distribution: false, admin: false, ...access } }), { status: 200, headers: { 'content-type': 'application/json' } })));
  const qc = new QueryClient();
  const { result } = renderHook(() => useMonthlyMenu(), { wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider> });
  await waitFor(() => expect(qc.isFetching()).toBe(0));
  return result.current;
};

describe('who has Management reports in the menu', () => {
  it('a company’s Manager and a receiver do; someone else doesn’t; an older server’s answer still works', async () => {
    expect(await menu({ manages: [{ id: 'c', name: 'Contoso' }] })).toEqual({ reports: false, management: true });
    expect(await menu({ distribution: true, manages: [] })).toEqual({ reports: false, management: true });
    expect(await menu({ manages: [] })).toEqual({ reports: false, management: false });
    expect(await menu({})).toEqual({ reports: false, management: false });
  });
});

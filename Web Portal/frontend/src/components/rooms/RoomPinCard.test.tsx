import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RoomPinCard } from './RoomPinCard';
import { useAuthStore } from '../../stores/auth-store';

// 1.28 Meeting rooms stage 1b: Profile → Room PIN — made by the system, shown once.
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
let hasPin = false;
beforeEach(() => {
  hasPin = false;
  useAuthStore.getState().setSession({ user: { id: 'u1', email: 'a@b.c', username: 'omar', roles: ['EMPLOYEE'] }, accessToken: 'at', refreshToken: 'rt' });
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === 'POST') {
      hasPin = true;
      return json({ data: { pin: '482915' } });
    }
    return json({ data: { hasPin, updatedAt: null } });
  }));
});
afterEach(() => vi.unstubAllGlobals());

describe('Room PIN', () => {
  it('makes a PIN and shows it once', async () => {
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <RoomPinCard />
      </QueryClientProvider>,
    );
    expect(await screen.findByText('You don’t have a room PIN yet.')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Make my PIN' }));
    expect(await screen.findByText('482915')).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'Make a new PIN' })).toBeTruthy();
  });
});

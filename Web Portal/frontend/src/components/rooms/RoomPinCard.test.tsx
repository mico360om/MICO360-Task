import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RoomPinCard } from './RoomPinCard';
import { useAuthStore } from '../../stores/auth-store';

// 1.28 Meeting rooms (owner change 3 Dec): Rooms → Your room PIN. Everyone starts with 1234; the person chooses
// their own 4–6 digits (typed twice), or goes back to 1234.
const json = (body: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
let isDefault = true;
let sent: { method: string; body: unknown }[];
beforeEach(() => {
  isDefault = true;
  sent = [];
  useAuthStore.getState().setSession({ user: { id: 'u1', email: 'a@b.c', username: 'omar', roles: ['EMPLOYEE'] }, accessToken: 'at', refreshToken: 'rt' });
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    sent.push({ method, body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined });
    if (method === 'POST') {
      isDefault = false;
      return json({ data: { isDefault, updatedAt: '2027-01-12T06:00:00.000Z' } });
    }
    if (method === 'DELETE') {
      isDefault = true;
      return json(null, 204);
    }
    return json({ data: { isDefault, updatedAt: null } });
  }));
});
afterEach(() => vi.unstubAllGlobals());

const renderCard = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RoomPinCard />
    </QueryClientProvider>,
  );

describe('Your room PIN', () => {
  it('starts as 1234; the person chooses their own (typed twice), then can go back to 1234', async () => {
    renderCard();
    expect(await screen.findByText(/You’re using the starting PIN 1234/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Back to 1234' })).toBeNull();
    await userEvent.type(screen.getByLabelText('New PIN'), '4321');
    await userEvent.type(screen.getByLabelText('Type it again'), '4321');
    await userEvent.click(screen.getByRole('button', { name: 'Save PIN' }));
    await waitFor(() => expect(sent).toContainEqual({ method: 'POST', body: { pin: '4321' } }));
    expect(await screen.findByText(/You chose your own PIN/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Back to 1234' }));
    await waitFor(() => expect(sent.some((s) => s.method === 'DELETE')).toBe(true));
    expect(await screen.findByText(/You’re using the starting PIN 1234/)).toBeTruthy();
  });

  it('says what is wrong: not 4–6 digits, or the two don’t match (nothing sent)', async () => {
    renderCard();
    await screen.findByText(/starting PIN 1234/);
    await userEvent.type(screen.getByLabelText('New PIN'), '12');
    await userEvent.type(screen.getByLabelText('Type it again'), '12');
    await userEvent.click(screen.getByRole('button', { name: 'Save PIN' }));
    expect(await screen.findByText('Use 4 to 6 digits.')).toBeTruthy();
    await userEvent.clear(screen.getByLabelText('New PIN'));
    await userEvent.type(screen.getByLabelText('New PIN'), '5678');
    await userEvent.clear(screen.getByLabelText('Type it again'));
    await userEvent.type(screen.getByLabelText('Type it again'), '5679');
    await userEvent.click(screen.getByRole('button', { name: 'Save PIN' }));
    expect(await screen.findByText('The two PINs don’t match.')).toBeTruthy();
    expect(sent.some((s) => s.method === 'POST')).toBe(false);
  });
});

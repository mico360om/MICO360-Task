import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RemovePersonalData } from './RemovePersonalData';
import { useAuthStore } from '../../stores/auth-store';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}
let calls: { url: string; method: string; body: unknown }[] = [];
let reply: () => Response = () => json({ data: { formerName: 'Former user 4821' } });

beforeEach(() => {
  calls = [];
  reply = () => json({ data: { formerName: 'Former user 4821' } });
  useAuthStore.getState().setSession({ user: { id: 'me', email: 'a@b.c', username: 'admin', roles: ['ADMIN'] }, accessToken: 'at', refreshToken: 'rt' });
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : null });
    return reply();
  }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  useAuthStore.getState().logout();
});

const zee = { id: 'u-zee', firstName: 'Zara', lastName: 'Contoso', username: 'zara', email: 'zara@contoso.test' };
function show(status: 'ACTIVE' | 'INACTIVE' | 'SUSPENDED', onDone = vi.fn()) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <RemovePersonalData person={{ ...zee, status }} onDone={onDone} />
    </QueryClientProvider>,
  );
  return onDone;
}

describe('Remove personal data… (Edit user danger zone)', () => {
  it('is only offered once the account is deactivated', () => {
    show('ACTIVE');
    expect(screen.getByRole('button', { name: /remove personal data/i })).toBeDisabled();
    expect(screen.getByText(/deactivate the account and save first/i)).toBeInTheDocument();
  });

  it('says exactly what happens, and waits for the person’s current email before removing', async () => {
    const onDone = show('INACTIVE');
    await userEvent.click(screen.getByRole('button', { name: /remove personal data/i }));
    const dialog = screen.getByRole('alertdialog', { name: /remove zara contoso’s personal data/i });
    expect(within(dialog).getByText(/cannot be undone/i)).toBeInTheDocument();
    expect(within(dialog).getByText(/tasks, comments and meeting records stay/i)).toBeInTheDocument();
    expect(within(dialog).getByText(/devices, sign-ins/i)).toBeInTheDocument();
    const go = within(dialog).getByRole('button', { name: /^remove personal data$/i });
    expect(go).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText(/type their email/i), 'zara@contoso');
    expect(go).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText(/type their email/i), '.TEST');
    expect(go).toBeEnabled();
    await userEvent.click(go);
    await waitFor(() => expect(onDone).toHaveBeenCalledWith('Former user 4821'));
    expect(calls).toEqual([{ url: expect.stringContaining('/users/u-zee/personal-data/remove'), method: 'POST', body: { confirmEmail: 'zara@contoso.TEST' } }]);
  });

  it('shows the server’s reason and stays open when it fails', async () => {
    reply = () => json({ error: { code: 'NOT_DEACTIVATED', message: 'Deactivate this person first.' } }, 409);
    const onDone = show('INACTIVE');
    await userEvent.click(screen.getByRole('button', { name: /remove personal data/i }));
    const dialog = screen.getByRole('alertdialog');
    await userEvent.type(within(dialog).getByLabelText(/type their email/i), zee.email);
    await userEvent.click(within(dialog).getByRole('button', { name: /^remove personal data$/i }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Deactivate this person first.');
    expect(onDone).not.toHaveBeenCalled();
  });
});

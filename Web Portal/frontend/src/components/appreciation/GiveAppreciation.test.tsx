import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useAuthStore } from '../../stores/auth-store';
import { MyAppreciationsPage } from '../../pages/MyAppreciationsPage';
import { AppreciationsPage } from '../../pages/AppreciationsPage';

import type { ApiAppreciationTemplate, ApiColleague, ApiManagedAppreciation } from '../../api/appreciations';

// Colleague appreciations (owner, 15 Dec 2026): "Give appreciation" on My appreciations (and ?give=… from the account
// menu): pick a colleague, a template or an own message; the weekly allowance, colleagues already thanked today greyed,
// the server's plain words when a limit is hit. The Appreciations history marks them "Colleague" and can withdraw one.
const api = vi.hoisted(() => ({ history: vi.fn(), giveStatus: vi.fn(), colleagues: vi.fn(), giveTemplates: vi.fn(), give: vi.fn(), me: vi.fn(), list: vi.fn(), people: vi.fn(), templates: vi.fn(), cancel: vi.fn() }));
vi.mock('../../api/appreciations', async (orig) => ({ ...(await orig<typeof import('../../api/appreciations')>()), appreciationsApi: () => api }));

const C = (id: string, name: string, jobTitle: string | null = null): ApiColleague => ({ id, name, avatarUrl: null, jobTitle });
const COLLEAGUES = [C('u-sara', 'Sara Khan', 'Site engineer'), C('u-ali', 'Ali Noor')];
const TEMPLATES: ApiAppreciationTemplate[] = [
  { id: 't1', name: 'Helping Hand', title: 'Helping Hand', message: 'Thank you, {name}, for always being ready to help.', theme: 'ocean', icon: 'team', animation: 'none', builtIn: true, archived: false, updatedAt: '2026-11-01T00:00:00.000Z' },
];

function Where() {
  const l = useLocation();
  return <p data-testid="where">{l.pathname + l.search}</p>;
}
const show = (at = '/appreciations/mine') => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[at]}>
        <Routes>
          <Route path="/appreciations/mine" element={<><MyAppreciationsPage /><Where /></>} />
          <Route path="/admin/appreciations" element={<AppreciationsPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
};
const dialog = () => screen.getByRole('dialog', { name: 'Give an appreciation' });
const sendButton = () => within(dialog()).getByRole('button', { name: 'Send appreciation' }) as HTMLButtonElement;

beforeEach(() => {
  for (const f of Object.values(api)) f.mockReset();
  api.history.mockResolvedValue([]);
  api.giveStatus.mockResolvedValue({ perWeek: 5, leftThisWeek: 3, thankedToday: ['u-ali'], nextFreeDay: null });
  api.colleagues.mockResolvedValue(COLLEAGUES);
  api.giveTemplates.mockResolvedValue(TEMPLATES);
  api.give.mockResolvedValue({ id: 'a9', leftThisWeek: 2 });
  useAuthStore.setState({ user: { id: 'u-omar', username: 'omar', firstName: 'Omar', lastName: 'Said', email: 'omar@contoso.test', roles: ['EMPLOYEE'] } as never, isAuthenticated: true });
});
afterEach(() => {
  useAuthStore.setState({ user: null, isAuthenticated: false } as never);
});

describe('Give an appreciation', () => {
  it('opens from My appreciations; says what is left; greys a colleague already thanked today', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Give appreciation' }));
    expect(screen.getByTestId('where').textContent).toBe('/appreciations/mine?give=1');
    expect(await within(dialog()).findByText(/You can send 3 more this week/)).toBeTruthy();
    expect((await within(dialog()).findByRole('radio', { name: /Ali Noor/ })).hasAttribute('disabled')).toBe(true);
    expect(within(dialog()).getByText('Thanked today')).toBeTruthy();
    expect((within(dialog()).getByRole('radio', { name: /Sara Khan/ }) as HTMLInputElement).disabled).toBe(false);
    expect(sendButton().disabled).toBe(true);
  });

  it('own message: sent trimmed to the chosen colleague, then “Sent to …” with what is left', async () => {
    show('/appreciations/mine?give=1');
    fireEvent.click(await within(dialog()).findByRole('radio', { name: /Sara Khan/ }));
    expect(sendButton().disabled).toBe(true); // no message yet
    fireEvent.change(within(dialog()).getByLabelText(/Your message/), { target: { value: '  Thanks for the site visit!  ' } });
    expect(within(dialog()).getByLabelText('Preview').textContent).toMatch(/Thanks for the site visit!.*From Omar Said/);
    fireEvent.click(sendButton());
    await waitFor(() => expect(api.give).toHaveBeenCalledWith({ recipientId: 'u-sara', templateId: null, message: 'Thanks for the site visit!' }));
    expect(await within(dialog()).findByText(/Sent to/)).toBeTruthy();
    expect(within(dialog()).getByText('You can send 2 more this week.')).toBeTruthy();
  });

  it('a template: its words with the colleague’s name in the preview; sent with the template only', async () => {
    show('/appreciations/mine?give=u-sara');
    await within(dialog()).findByRole('radio', { name: /Sara Khan/ });
    expect((within(dialog()).getByRole('radio', { name: /Sara Khan/ }) as HTMLInputElement).checked).toBe(true); // ?give=<id> chose her
    await within(dialog()).findByRole('option', { name: 'Template: Helping Hand' });
    fireEvent.change(within(dialog()).getByLabelText('Message'), { target: { value: 't1' } });
    expect(within(dialog()).getByLabelText('Preview').textContent).toContain('Thank you, Sara Khan, for always being ready to help.');
    fireEvent.click(sendButton());
    await waitFor(() => expect(api.give).toHaveBeenCalledWith({ recipientId: 'u-sara', templateId: 't1', message: null }));
  });

  it('a limit hit on the server: its plain words, the window stays open', async () => {
    api.give.mockRejectedValue(new Error('You’ve already thanked Sara Khan today. You can thank them again tomorrow.'));
    show('/appreciations/mine?give=u-sara');
    await within(dialog()).findByRole('radio', { name: /Sara Khan/ });
    fireEvent.change(within(dialog()).getByLabelText(/Your message/), { target: { value: 'Thanks' } });
    fireEvent.click(sendButton());
    expect((await within(dialog()).findByRole('alert')).textContent).toBe('You’ve already thanked Sara Khan today. You can thank them again tomorrow.');
  });

  it('at the weekly limit: says when the next one frees up and can’t send', async () => {
    api.giveStatus.mockResolvedValue({ perWeek: 5, leftThisWeek: 0, thankedToday: [], nextFreeDay: '2026-12-22' });
    show('/appreciations/mine?give=u-sara');
    expect(await within(dialog()).findByText(/the most for a week\. You can send another on 22 Dec 2026\./)).toBeTruthy();
    fireEvent.change(within(dialog()).getByLabelText(/Your message/), { target: { value: 'Thanks' } });
    expect(sendButton().disabled).toBe(true);
  });

  it('Cancel closes it (the address loses ?give)', async () => {
    show('/appreciations/mine?give=1');
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByTestId('where').textContent).toBe('/appreciations/mine');
  });

  it('My appreciations marks one from a colleague', async () => {
    api.history.mockResolvedValue([
      { id: 'a1', batchId: 'b', title: 'Thank you', message: 'Thanks!', theme: 'ocean', icon: 'heart', animation: 'confetti', day: '2026-12-15', startsAt: '', endsAt: '', status: 'ACTIVE', acceptedAt: null, acceptNote: null, popupClosedAt: null, sender: { id: 'u-sara', name: 'Sara Khan' }, company: { name: 'Contoso', logoUrl: null }, colleague: true },
    ]);
    show();
    expect(await screen.findByText('From a colleague')).toBeTruthy();
  });
});

describe('the Appreciations history (managers)', () => {
  const row = (over: Partial<ApiManagedAppreciation> = {}): ApiManagedAppreciation => ({
    id: 'a1', batchId: 'b', title: 'Thank you', message: 'Thanks!', theme: 'ocean', icon: 'heart', animation: 'confetti', day: '2026-12-15', startsAt: '', endsAt: '', status: 'ACTIVE', acceptedAt: null,
    acceptNote: null, popupClosedAt: null, sender: { id: 'u-ali', name: 'Ali Noor' }, company: { name: 'Contoso', logoUrl: null }, colleague: true, recipient: { id: 'u-sara', name: 'Sara Khan' }, companyId: 'c1',
    templateId: null, templateName: null, createdAt: '', cancelledAt: null, rawMessage: 'Thanks!', ...over,
  });
  beforeEach(() => {
    api.me.mockResolvedValue({ canManage: true, canGive: true, today: '2026-12-15', serverNow: '2026-12-15T06:00:00.000Z', live: [] });
    api.people.mockResolvedValue([]);
    api.templates.mockResolvedValue([]);
    api.list.mockResolvedValue({ total: 1, page: 1, pageSize: 50, rows: [row()] });
    api.cancel.mockResolvedValue(row({ status: 'CANCELLED' }));
  });

  it('a colleague’s is marked and can be withdrawn on its day; the “Sent by” filter asks for colleagues', async () => {
    show('/admin/appreciations?tab=history');
    const li = (await screen.findByText('Colleague')).closest('li')!;
    fireEvent.click(within(li).getByRole('button', { name: 'Withdraw the appreciation for Sara Khan' }));
    const confirm = await screen.findByRole('alertdialog', { name: 'Withdraw this appreciation?' });
    expect(confirm.textContent).toMatch(/from Ali Noor is removed from Sara Khan’s day/);
    fireEvent.click(within(confirm).getByRole('button', { name: 'Withdraw appreciation' }));
    await waitFor(() => expect(api.cancel).toHaveBeenCalledWith('a1'));
    fireEvent.change(screen.getByLabelText('Sent by'), { target: { value: 'colleague' } });
    await waitFor(() => expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'colleague' })));
  });
});

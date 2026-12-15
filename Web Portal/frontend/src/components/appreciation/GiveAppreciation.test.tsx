import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useAuthStore } from '../../stores/auth-store';
import { MyAppreciationsPage } from '../../pages/MyAppreciationsPage';
import { AppreciationsPage } from '../../pages/AppreciationsPage';
import { giveBlocker, OWN_START } from './GiveAppreciation';

import type { ApiAppreciationTemplate, ApiColleague, ApiManagedAppreciation } from '../../api/appreciations';

// Colleague appreciations (owner, 15 Dec 2026): "Give appreciation" on My appreciations (and ?give=… from the account
// menu). 16 Dec 2026 (owner: "This is not complete"): the Send form's fields (title, message, theme, icon, animation; a
// template fills them, all editable), the real popup as a live preview with "Play preview", up to five colleagues at
// once (picked as chips, each counting toward the week), the reason Send is greyed, and each person's result.
const api = vi.hoisted(() => ({ history: vi.fn(), giveStatus: vi.fn(), colleagues: vi.fn(), giveTemplates: vi.fn(), give: vi.fn(), giveMany: vi.fn(), me: vi.fn(), list: vi.fn(), people: vi.fn(), templates: vi.fn(), cancel: vi.fn() }));
vi.mock('../../api/appreciations', async (orig) => ({ ...(await orig<typeof import('../../api/appreciations')>()), appreciationsApi: () => api }));

const CONTOSO = { name: 'Contoso Ltd', logoUrl: null };
const C = (id: string, name: string, jobTitle: string | null = null): ApiColleague => ({ id, name, avatarUrl: null, jobTitle, company: CONTOSO });
const COLLEAGUES = [
  C('u-avery', 'Avery Northwind', 'Site engineer'),
  C('u-blake', 'Blake Fabrikam'),
  C('u-casey', 'Casey Contoso'),
  C('u-drew', 'Drew Northwind'),
  C('u-emery', 'Emery Fabrikam'),
  C('u-finley', 'Finley Contoso'),
];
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
const sendButton = () => dialog().querySelector<HTMLButtonElement>('[data-give-send]')!;
const box = (name: RegExp) => within(dialog()).getByRole('checkbox', { name }) as HTMLInputElement;
const reason = () => dialog().querySelector('[data-give-reason]')!.textContent;
const preview = () => within(dialog()).getByRole('group', { name: 'Preview of the popup' });

beforeEach(() => {
  for (const f of Object.values(api)) f.mockReset();
  api.history.mockResolvedValue([]);
  api.giveStatus.mockResolvedValue({ perWeek: 5, leftThisWeek: 3, thankedToday: ['u-blake'], nextFreeDay: null });
  api.colleagues.mockResolvedValue(COLLEAGUES);
  api.giveTemplates.mockResolvedValue(TEMPLATES);
  api.giveMany.mockImplementation(async (b: { recipientIds: string[] }) => ({ sent: b.recipientIds.length, leftThisWeek: 3 - b.recipientIds.length, results: b.recipientIds.map((id) => ({ recipientId: id, name: null, ok: true, id: `a-${id}` })) }));
  useAuthStore.setState({ user: { id: 'u-gray', username: 'gray', firstName: 'Gray', lastName: 'Acme', email: 'gray@contoso.test', roles: ['EMPLOYEE'] } as never, isAuthenticated: true });
});
afterEach(() => {
  useAuthStore.setState({ user: null, isAuthenticated: false } as never);
});

describe('giveBlocker (why Send is greyed)', () => {
  it('names the first thing missing, in plain words', () => {
    expect(giveBlocker({ picked: 0, left: 3, content: OWN_START })).toBe('Pick at least one colleague.');
    expect(giveBlocker({ picked: 1, left: 3, content: { ...OWN_START, title: '  ' } })).toBe('Add a title.');
    expect(giveBlocker({ picked: 1, left: 3, content: OWN_START })).toBe('Write a message.');
    expect(giveBlocker({ picked: 3, left: 2, content: { ...OWN_START, message: 'Hi' } })).toBe('You can send 2 more this week. Remove 1.');
    expect(giveBlocker({ picked: 1, left: 0, content: { ...OWN_START, message: 'Hi' } })).toMatch(/used this week/);
    expect(giveBlocker({ picked: 1, left: 3, content: { ...OWN_START, message: 'Hi' } })).toBeNull();
  });
});

describe('Give an appreciation', () => {
  it('opens from My appreciations with the Send form’s fields; says what is left; greys a colleague thanked today', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Give appreciation' }));
    expect(screen.getByTestId('where').textContent).toBe('/appreciations/mine?give=1');
    expect(await within(dialog()).findByText(/You can send 3 more this week/)).toBeTruthy();
    expect(((await within(dialog()).findByRole('checkbox', { name: /Blake Fabrikam/ })) as HTMLInputElement).disabled).toBe(true);
    expect(within(dialog()).getByText('Thanked today')).toBeTruthy();
    for (const label of [/^Title/, /^Message/, 'Animation', 'Start from']) expect(within(dialog()).getByLabelText(label)).toBeTruthy();
    expect(within(dialog()).getByRole('group', { name: 'Icon' })).toBeTruthy();
    expect(within(dialog()).getByRole('group', { name: 'Colour theme' })).toBeTruthy();
    expect((within(dialog()).getByLabelText(/^Title/) as HTMLInputElement).value).toBe('Thank you');
    expect(sendButton().getAttribute('aria-disabled')).toBe('true');
    expect(reason()).toBe('Pick at least one colleague.');
  });

  it('the counter counts the typed text (never the placeholder); the preview is the real popup, live, from the sender', async () => {
    show('/appreciations/mine?give=1');
    fireEvent.click(await within(dialog()).findByRole('checkbox', { name: /Avery Northwind/ }));
    const message = within(dialog()).getByLabelText(/^Message/) as HTMLTextAreaElement;
    expect(message.placeholder).toBe('');
    expect(dialog().querySelector('[data-message-count]')!.textContent).toBe('0 of 1000');
    expect(reason()).toBe('Write a message.');
    fireEvent.change(message, { target: { value: 'Thanks, {name}, for the site visit!' } });
    expect(dialog().querySelector('[data-message-count]')!.textContent).toBe('35 of 1000');
    fireEvent.change(within(dialog()).getByLabelText(/^Title/), { target: { value: 'Site visit hero' } });
    fireEvent.click(within(dialog()).getByRole('radio', { name: 'Rocket' }));
    fireEvent.click(within(dialog()).getByRole('radio', { name: /Violet/ }));
    const p = preview();
    expect(p.textContent).toMatch(/Contoso Ltd.*You’ve been appreciated.*Site visit hero.*Thanks, Avery Northwind, for the site visit!.*From Gray Acme/);
    expect(p.querySelector('[data-popup-band]')!.getAttribute('style')).toMatch(/--ap-/);
    expect(dialog().textContent).toMatch(/As Avery Northwind will see it/);
    expect(sendButton().getAttribute('aria-disabled')).toBeNull();
  });

  it('a template fills title, message and look — all still editable — and is sent with what was changed', async () => {
    show('/appreciations/mine?give=u-avery');
    await waitFor(() => expect(box(/Avery Northwind/).checked).toBe(true)); // ?give=<id> picked her
    await within(dialog()).findByRole('option', { name: 'Template: Helping Hand' });
    fireEvent.change(within(dialog()).getByLabelText('Start from'), { target: { value: 't1' } });
    expect((within(dialog()).getByLabelText(/^Title/) as HTMLInputElement).value).toBe('Helping Hand');
    expect((within(dialog()).getByLabelText('Animation') as HTMLSelectElement).value).toBe('none');
    expect((within(dialog()).getByRole('radio', { name: 'Team' }) as HTMLInputElement).checked).toBe(true);
    expect(preview().textContent).toContain('Thank you, Avery Northwind, for always being ready to help.');
    fireEvent.change(within(dialog()).getByLabelText(/^Title/), { target: { value: 'A real helping hand' } });
    fireEvent.change(within(dialog()).getByLabelText('Animation'), { target: { value: 'shimmer' } });
    fireEvent.click(sendButton());
    await waitFor(() =>
      expect(api.giveMany).toHaveBeenCalledWith({ recipientIds: ['u-avery'], templateId: 't1', title: 'A real helping hand', message: 'Thank you, {name}, for always being ready to help.', theme: 'ocean', icon: 'team', animation: 'shimmer' }),
    );
    await waitFor(() => expect(dialog().querySelector('[data-give-sent]')!.textContent).toMatch(/Sent to Avery Northwind.*You can send 2 more this week\./));
  });

  it('several colleagues: chips with remove; the list stops at what is left this week; each person’s result', async () => {
    api.giveMany.mockResolvedValue({
      sent: 1,
      leftThisWeek: 2,
      results: [
        { recipientId: 'u-avery', name: 'Avery Northwind', ok: true, id: 'a1' },
        { recipientId: 'u-casey', name: 'Casey Contoso', ok: false, error: 'You’ve already thanked Casey Contoso today. You can thank them again tomorrow.', code: 'APPRECIATION_SAME_DAY' },
      ],
    });
    show('/appreciations/mine?give=1');
    for (const n of [/Avery Northwind/, /Casey Contoso/, /Drew Northwind/]) fireEvent.click(await within(dialog()).findByRole('checkbox', { name: n }));
    // Three left this week: the others can't be picked now.
    expect(box(/Emery Fabrikam/).disabled).toBe(true);
    expect(dialog().querySelector('[data-give-picked]')!.textContent).toMatch(/3 of 3 picked · 0 left this week after these/);
    const chips = within(dialog()).getByRole('list', { name: 'Picked colleagues' });
    expect(within(chips).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['Remove Avery Northwind', 'Remove Casey Contoso', 'Remove Drew Northwind']);
    fireEvent.click(within(chips).getByRole('button', { name: 'Remove Drew Northwind' }));
    expect(box(/Drew Northwind/).checked).toBe(false);
    expect(box(/Emery Fabrikam/).disabled).toBe(false);
    fireEvent.change(within(dialog()).getByLabelText(/^Message/), { target: { value: 'Thanks, team!' } });
    expect(sendButton().textContent).toBe('Send to 2 colleagues');
    expect(dialog().textContent).toMatch(/each colleague sees their own name/);
    fireEvent.click(sendButton());
    await waitFor(() => expect(api.giveMany).toHaveBeenCalledWith(expect.objectContaining({ recipientIds: ['u-avery', 'u-casey'], message: 'Thanks, team!', title: 'Thank you' })));
    await waitFor(() => expect(dialog().querySelector('[data-give-sent]')).toBeTruthy());
    const done = dialog().querySelector('[data-give-sent]')!;
    expect(done.textContent).toMatch(/Sent to 1 of 2 colleagues/);
    expect(done.querySelector('[data-give-result="u-avery"]')!.textContent).toMatch(/Avery Northwind: sent\.$/);
    expect(done.querySelector('[data-give-result="u-casey"]')!.textContent).toMatch(/Casey Contoso: not sent\. You’ve already thanked Casey Contoso today/);
  });

  it('the colleague list: every row the same height, the box four rows tall, and it says to scroll', async () => {
    show('/appreciations/mine?give=1');
    await within(dialog()).findByRole('checkbox', { name: /Avery Northwind/ });
    const list = dialog().querySelector('[data-give-colleagues]')!;
    expect(list.className).toContain('max-h-[calc(14rem+2px)]');
    for (const row of list.querySelectorAll('[data-colleague]')) expect(row.className).toMatch(/\bh-14\b/);
    expect(dialog().querySelector('[data-give-list-note]')!.textContent).toBe('6 colleagues — scroll the list to see them all.');
  });

  it('Ctrl+Enter sends (it is a form); Enter in the search box doesn’t', async () => {
    show('/appreciations/mine?give=u-avery');
    await waitFor(() => expect(box(/Avery Northwind/).checked).toBe(true));
    fireEvent.change(within(dialog()).getByLabelText(/^Message/), { target: { value: 'Thanks' } });
    const search = within(dialog()).getByLabelText('Search colleagues');
    expect(fireEvent.keyDown(search, { key: 'Enter' })).toBe(false); // its default (submitting the form) is stopped
    expect(api.giveMany).not.toHaveBeenCalled();
    fireEvent.submit(dialog().querySelector('form')!);
    await waitFor(() => expect(api.giveMany).toHaveBeenCalledTimes(1));
  });

  it('nothing sent: the reasons per person, the window stays open; a server refusal’s plain words', async () => {
    api.giveMany.mockResolvedValueOnce({ sent: 0, leftThisWeek: 3, results: [{ recipientId: 'u-avery', name: 'Avery Northwind', ok: false, error: 'You’ve already thanked Avery Northwind today. You can thank them again tomorrow.', code: 'APPRECIATION_SAME_DAY' }] });
    show('/appreciations/mine?give=u-avery');
    await waitFor(() => expect(box(/Avery Northwind/).checked).toBe(true));
    fireEvent.change(within(dialog()).getByLabelText(/^Message/), { target: { value: 'Thanks' } });
    fireEvent.click(sendButton());
    expect((await within(dialog()).findByRole('alert')).textContent).toMatch(/Nothing was sent\..*Avery Northwind: not sent\. You’ve already thanked/);
    api.giveMany.mockRejectedValueOnce(new Error('You’ve sent 5 appreciations in the last 7 days, the most for a week.'));
    fireEvent.click(sendButton());
    await waitFor(() => expect(within(dialog()).getByRole('alert').textContent).toBe('You’ve sent 5 appreciations in the last 7 days, the most for a week.'));
  });

  it('at the weekly limit: says when the next one frees up; nothing can be picked or sent', async () => {
    api.giveStatus.mockResolvedValue({ perWeek: 5, leftThisWeek: 0, thankedToday: [], nextFreeDay: '2026-12-22' });
    show('/appreciations/mine?give=1');
    expect(await within(dialog()).findByText(/the most for a week\. You can send another on 22 Dec 2026\./)).toBeTruthy();
    await waitFor(() => expect(box(/Avery Northwind/).disabled).toBe(true));
    expect(sendButton().getAttribute('aria-disabled')).toBe('true');
    expect(reason()).toMatch(/used this week/);
  });

  it('Play preview: plays the animation again; off when no animation is chosen', async () => {
    show('/appreciations/mine?give=1');
    const play = (await within(dialog()).findByRole('button', { name: 'Play preview' })) as HTMLButtonElement;
    expect(play.disabled).toBe(false);
    fireEvent.click(play);
    fireEvent.change(within(dialog()).getByLabelText('Animation'), { target: { value: 'none' } });
    expect(play.disabled).toBe(true);
    expect(dialog().textContent).toMatch(/No animation chosen/);
  });

  it('Play preview is off when the device asks for less motion', async () => {
    const real = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: q.includes('reduce'), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as typeof window.matchMedia;
    try {
      show('/appreciations/mine?give=1');
      expect(((await within(dialog()).findByRole('button', { name: 'Play preview' })) as HTMLButtonElement).disabled).toBe(true);
      expect(dialog().textContent).toMatch(/asks for less motion/);
    } finally {
      window.matchMedia = real;
    }
  });

  it('Cancel closes it (the address loses ?give)', async () => {
    show('/appreciations/mine?give=1');
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByTestId('where').textContent).toBe('/appreciations/mine');
  });

  it('My appreciations marks one from a colleague', async () => {
    api.history.mockResolvedValue([
      { id: 'a1', batchId: 'b', title: 'Thank you', message: 'Thanks!', theme: 'ocean', icon: 'heart', animation: 'confetti', day: '2026-12-15', startsAt: '', endsAt: '', status: 'ACTIVE', acceptedAt: null, acceptNote: null, popupClosedAt: null, sender: { id: 'u-avery', name: 'Avery Northwind' }, company: CONTOSO, colleague: true },
    ]);
    show();
    expect(await screen.findByText('From a colleague')).toBeTruthy();
  });
});

describe('the Appreciations history (managers)', () => {
  const row = (over: Partial<ApiManagedAppreciation> = {}): ApiManagedAppreciation => ({
    id: 'a1', batchId: 'b', title: 'Thank you', message: 'Thanks!', theme: 'ocean', icon: 'heart', animation: 'confetti', day: '2026-12-15', startsAt: '', endsAt: '', status: 'ACTIVE', acceptedAt: null,
    acceptNote: null, popupClosedAt: null, sender: { id: 'u-blake', name: 'Blake Fabrikam' }, company: CONTOSO, colleague: true, recipient: { id: 'u-avery', name: 'Avery Northwind' }, companyId: 'c1',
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
    fireEvent.click(within(li).getByRole('button', { name: 'Withdraw the appreciation for Avery Northwind' }));
    const confirm = await screen.findByRole('alertdialog', { name: 'Withdraw this appreciation?' });
    expect(confirm.textContent).toMatch(/from Blake Fabrikam is removed from Avery Northwind’s day/);
    fireEvent.click(within(confirm).getByRole('button', { name: 'Withdraw appreciation' }));
    await waitFor(() => expect(api.cancel).toHaveBeenCalledWith('a1'));
    fireEvent.change(screen.getByLabelText('Sent by'), { target: { value: 'colleague' } });
    await waitFor(() => expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'colleague' })));
  });
});

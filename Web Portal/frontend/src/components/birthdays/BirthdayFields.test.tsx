import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readDraft, writeDraft } from '../../lib/profile-setup';
import { useAuthStore } from '../../stores/auth-store';
import { BirthdayDateFields, MyBirthdaySettings } from './BirthdayFields';
import { recoverTypedBirthday } from './birthday-refresh';

const base = { idPrefix: 'x', onChange: () => {} };

describe('Birthday fields', () => {
  it('go day, month, year, the way a date is read', () => {
    render(<BirthdayDateFields {...base} value={{ day: 20, month: 12, year: '1990' }} />);
    const ids = [...screen.getByRole('group', { name: 'Birthday' }).querySelectorAll('select, input')].map((e) => e.id);
    expect(ids).toEqual(['x-day', 'x-month', 'x-year']);
  });

  it('never use a px breakpoint: with em screens Tailwind makes no CSS for it, and the fields stack full width', () => {
    const { container } = render(<BirthdayDateFields {...base} value={{ day: null, month: null, year: '' }} />);
    expect(container.innerHTML).toContain('min-[22.5em]:grid-cols-');
    expect(container.innerHTML).not.toMatch(/min-\[\d+px\]/);
  });

  it('show what colleagues see, without the year, only when they are told', () => {
    const value = { day: 20, month: 12, year: '1990' };
    const { rerender } = render(<BirthdayDateFields {...base} value={value} shared />);
    expect(screen.getByText('Colleagues see “20 December”. Only you and administrators see the year.')).toBeInTheDocument();
    rerender(<BirthdayDateFields {...base} value={value} />);
    expect(screen.queryByText(/Colleagues see “/)).toBeNull();
  });

  it('drop a day the new month does not have', async () => {
    const onChange = vi.fn();
    render(<BirthdayDateFields {...base} onChange={onChange} value={{ day: 31, month: 1, year: '' }} />);
    await userEvent.selectOptions(screen.getByLabelText('Month'), '4');
    expect(onChange).toHaveBeenCalledWith({ day: null, month: 4, year: '' });
  });
});

describe('My settings → Birthday: what is chosen is never lost', () => {
  interface Saved { month: number | null; day: number | null; year: number | null; shared: boolean }
  let saved: Saved;
  let puts: Partial<Saved>[];
  let options: RequestInit[];
  let refuse: { status: number; message: string } | null;
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  beforeEach(() => {
    localStorage.clear();
    saved = { month: null, day: null, year: null, shared: true };
    puts = [];
    options = [];
    refuse = null;
    useAuthStore.getState().setSession({ user: { id: 'u1', email: 'sara@contoso.test', username: 'sara', roles: ['EMPLOYEE'] }, accessToken: 'at', refreshToken: 'rt' });
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (!String(url).includes('/users/me/birthday')) return json({ data: {} });
      if (init?.method === 'PUT') {
        const body = JSON.parse(String(init.body)) as Partial<Saved>;
        puts.push(body);
        options.push(init);
        if (refuse) return json({ error: { code: 'NO', message: refuse.message } }, refuse.status);
        saved = { ...saved, ...body };
      }
      return json({ data: { ...saved, today: false } });
    }));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    useAuthStore.getState().logout();
  });
  const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const show = async () => {
    const out = render(<QueryClientProvider client={client()}><MyBirthdaySettings /></QueryClientProvider>);
    await screen.findByLabelText('Day');
    return out;
  };
  const choose = async (day: string, month: string, year = '') => {
    await userEvent.selectOptions(screen.getByLabelText('Day'), day);
    await userEvent.selectOptions(screen.getByLabelText('Month'), month);
    if (year) await userEvent.type(screen.getByLabelText('Year (optional)'), year);
  };

  it('saves by itself, once, and says so', async () => {
    await show();
    await choose('14', '3');
    expect(await screen.findByText('Saved', undefined, { timeout: 4000 })).toBeInTheDocument();
    expect(puts).toEqual([{ day: 14, month: 3, year: null }]);
    expect(screen.getByRole('button', { name: 'Remove birthday' })).toBeInTheDocument();
    expect(readDraft('u1', 'birthday')).toBeNull();
  });
  it('leaving the page at once sends it, a half-typed year or not', async () => {
    const page = await show();
    await choose('14', '3', '19');
    expect(puts).toEqual([]);
    page.unmount();
    await waitFor(() => expect(puts).toEqual([{ day: 14, month: 3, year: null }]));
  });
  it('closing the tab sends it too (the browser finishes it: keepalive)', async () => {
    await show();
    await choose('14', '3');
    fireEvent(window, new Event('pagehide'));
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(options[0]!.keepalive).toBe(true);
  });
  it('a half-typed year stays in the box while the date is saved, and the whole year follows', async () => {
    await show();
    await choose('14', '3', '19');
    await waitFor(() => expect(puts).toHaveLength(1), { timeout: 4000 });
    expect(screen.getByLabelText('Year (optional)')).toHaveValue('19');
    await userEvent.type(screen.getByLabelText('Year (optional)'), '90');
    await waitFor(() => expect(saved).toMatchObject({ day: 14, month: 3, year: 1990 }), { timeout: 4000 });
  });
  it('29 February with a year that has none: said at once, and the day and month are still saved', async () => {
    const page = await show();
    await choose('29', '2', '1991');
    expect(screen.getByText('29 February 1991 isn’t a real date.')).toBeInTheDocument();
    page.unmount();
    await waitFor(() => expect(puts).toEqual([{ day: 29, month: 2, year: null }]));
  });
  it('changing a saved one: the date in between is never saved; leaving the fields saves what is there', async () => {
    saved = { month: 3, day: 5, year: null, shared: true };
    await show();
    await userEvent.selectOptions(screen.getByLabelText('Month'), '6');
    await act(() => new Promise((r) => setTimeout(r, 1500)));
    expect(puts).toEqual([]);
    await userEvent.selectOptions(screen.getByLabelText('Day'), '12');
    await waitFor(() => expect(puts).toEqual([{ day: 12, month: 6, year: null }]), { timeout: 4000 });
    await userEvent.selectOptions(screen.getByLabelText('Day'), '13');
    await act(async () => screen.getByLabelText('Day').blur());
    await waitFor(() => expect(puts).toHaveLength(2));
    expect(saved).toMatchObject({ day: 13, month: 6 });
  });
  it('someone else signed in before it was sent: it is never saved as theirs', async () => {
    const page = await show();
    await choose('14', '3');
    useAuthStore.getState().setSession({ user: { id: 'u2', email: 'omar@contoso.test', username: 'omar', roles: ['ADMIN'] }, accessToken: 'at2', refreshToken: 'rt2' });
    page.unmount();
    await act(() => new Promise((r) => setTimeout(r, 100)));
    expect(puts).toEqual([]);
    expect(readDraft('u1', 'birthday')).toMatchObject({ day: 14, month: 3 });
  });
  it('a date kept too long on a device is not saved by itself any more; the server is told “only if there is none”', async () => {
    writeDraft('u1', 'birthday', { day: 9, month: 11, year: '', at: Date.now() - 40 * 86_400_000 });
    expect(await recoverTypedBirthday(client(), 'u1')).toBe(false);
    expect(readDraft('u1', 'birthday')).toBeNull();
    writeDraft('u1', 'birthday', { day: 9, month: 11, year: '', at: Date.now() - 86_400_000 });
    expect(await recoverTypedBirthday(client(), 'u1')).toBe(true);
    expect(puts).toEqual([{ day: 9, month: 11, year: null, onlyIfEmpty: true }]);
  });
  it('Save birthday sends it at once and only once', async () => {
    await show();
    await choose('14', '3', '1990');
    await userEvent.click(screen.getByRole('button', { name: 'Save birthday' }));
    expect(await screen.findByText('Saved')).toBeInTheDocument();
    await act(() => new Promise((r) => setTimeout(r, 1500)));
    expect(puts).toEqual([{ day: 14, month: 3, year: 1990 }]);
  });
  it('Remove birthday right after a change: the change can’t bring it back', async () => {
    saved = { month: 3, day: 14, year: null, shared: true };
    await show();
    await userEvent.selectOptions(screen.getByLabelText('Day'), '15');
    await userEvent.click(screen.getByRole('button', { name: 'Remove birthday' }));
    await act(() => new Promise((r) => setTimeout(r, 1500)));
    expect(puts).toEqual([{ day: null, month: null, year: null }]);
    expect(saved).toMatchObject({ day: null, month: null });
  });
  it('a refused save says why and keeps the date on this device; it is saved the next time', async () => {
    refuse = { status: 400, message: 'Not now.' };
    const page = await show();
    await choose('14', '3');
    expect(await screen.findByText('Not now.', undefined, { timeout: 4000 })).toBeInTheDocument();
    page.unmount();
    expect(readDraft('u1', 'birthday')).toMatchObject({ day: 14, month: 3 });
    expect(await recoverTypedBirthday(client(), 'u1')).toBe(false);
    refuse = null;
    expect(await recoverTypedBirthday(client(), 'u1')).toBe(true);
    expect(saved).toMatchObject({ day: 14, month: 3 });
    expect(readDraft('u1', 'birthday')).toBeNull();
    expect(await recoverTypedBirthday(client(), 'u1')).toBe(false);
  });
});

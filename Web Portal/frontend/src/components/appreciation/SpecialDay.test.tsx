import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { specialDayOf, useSpecialDayStore, SpecialDayChip, SpecialDayRibbon } from './SpecialDay';
import { Avatar } from '../ui/Avatar';
import { useAuthStore } from '../../stores/auth-store';
import type { ApiAppreciation } from '../../api/appreciations';

// 1.27.0 (owner, 2 Dec 2026): someone appreciated gets a full day of special treatment — a gold star on their own
// face, their site celebrates (a ribbon in the appreciation's colours, confetti on the day's first open). Private:
// only they see it.
const a = (over: Partial<ApiAppreciation> = {}): ApiAppreciation => ({
  id: 'a1', batchId: 'b1', title: 'Great teamwork', message: 'Thank you', theme: 'emerald', icon: 'star', animation: 'none', day: '2026-12-02',
  startsAt: '2026-12-02T04:00:00Z', endsAt: '2026-12-02T20:00:00Z', status: 'ACTIVE', acceptedAt: null, acceptNote: null, popupClosedAt: null,
  sender: { id: 'u9', name: 'Omar Ahmed' }, company: { name: 'Contoso', logoUrl: null }, ...over,
});
const NOW = Date.parse('2026-12-02T10:00:00Z');

describe('specialDayOf: is today their special day, and in which colours?', () => {
  it('none without an appreciation today', () => {
    expect(specialDayOf([], NOW)).toBeNull();
  });
  it('the newest of today’s (its theme)', () => {
    const day = specialDayOf([a(), a({ id: 'a2', theme: 'violet', startsAt: '2026-12-02T08:00:00Z' })], NOW);
    expect(day).toMatchObject({ id: 'a2', theme: 'violet', from: 'Omar Ahmed' });
  });
  it('accepted ones count; cancelled, expired or ended ones don’t', () => {
    expect(specialDayOf([a({ status: 'ACCEPTED', acceptedAt: '2026-12-02T05:00:00Z' })], NOW)).not.toBeNull();
    expect(specialDayOf([a({ status: 'CANCELLED' })], NOW)).toBeNull();
    expect(specialDayOf([a({ status: 'EXPIRED' })], NOW)).toBeNull();
    expect(specialDayOf([a({ endsAt: '2026-12-02T09:00:00Z' })], NOW)).toBeNull(); // midnight came
  });
});

describe('the special day on screen', () => {
  beforeEach(() => {
    useAuthStore.setState({ user: { id: 'u1', firstName: 'Sara', lastName: 'Ahmed', username: 'sara', roles: ['EMPLOYEE'] } as never });
  });
  afterEach(() => {
    act(() => useSpecialDayStore.getState().set(null));
    useAuthStore.setState({ user: null } as never);
  });

  it('a gold star on their own face only (not on anyone else’s), and only on the day', () => {
    const { rerender } = render(<><Avatar name="Sara Ahmed" /><Avatar name="Omar Ahmed" /></>);
    expect(document.querySelector('[data-special-star]')).toBeNull();
    act(() => useSpecialDayStore.getState().set(specialDayOf([a()], NOW)));
    rerender(<><Avatar name="Sara Ahmed" /><Avatar name="Omar Ahmed" /></>);
    const stars = document.querySelectorAll('[data-special-star]');
    expect(stars).toHaveLength(1);
    expect(screen.getByLabelText('Sara Ahmed, appreciated today')).toBeInTheDocument();
  });

  it('a face named by id is starred by id (another person with the same name is not)', () => {
    act(() => useSpecialDayStore.getState().set(specialDayOf([a()], NOW)));
    render(<><Avatar name="Sara Ahmed" userId="u1" /><Avatar name="Sara Ahmed" userId="u7" /></>);
    expect(document.querySelectorAll('[data-special-star]')).toHaveLength(1);
  });

  it('the top bar: a ribbon in the appreciation’s colours and a chip to My appreciations', () => {
    act(() => useSpecialDayStore.getState().set(specialDayOf([a()], NOW)));
    render(
      <MemoryRouter>
        <SpecialDayChip />
        <SpecialDayRibbon />
      </MemoryRouter>,
    );
    expect(screen.getByRole('link', { name: /appreciated today/i })).toHaveAttribute('href', '/appreciations/mine');
    const ribbon = document.querySelector('[data-special-ribbon]') as HTMLElement;
    expect(ribbon.style.backgroundImage).toMatch(/linear-gradient/);
    // Drawn over the top bar's edge: it never takes space (nothing on the page moves).
    expect(ribbon.className).toMatch(/absolute/);
  });

  it('nothing at all on an ordinary day', () => {
    render(
      <MemoryRouter>
        <SpecialDayChip />
        <SpecialDayRibbon />
      </MemoryRouter>,
    );
    expect(screen.queryByRole('link', { name: /appreciated today/i })).toBeNull();
    expect(document.querySelector('[data-special-ribbon]')).toBeNull();
  });
});

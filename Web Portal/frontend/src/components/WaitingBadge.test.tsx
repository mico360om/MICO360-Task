import { afterEach, describe, it, expect, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { placeWaitingList, WaitingBadge } from './WaitingBadge';

// Task dependencies (18 Dec 2026): "Waiting on 2" on cards and rows; hover, focus or tap lists them (read then).
// Review (18 Dec): never a button inside a card's own button (nested-interactive) — there the card itself, when focused,
// shows the list, and the card is described by the badge and the list; on its own it is a disclosure button.

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function wrap(ui: React.ReactNode) {
  const fetchMock = vi.fn(async () => json({ data: { tasks: [{ id: 'b1', key: 'RIG-2', title: 'Pour the slab', status: 'In progress', assignees: [] }], hidden: 1 } }));
  vi.stubGlobal('fetch', fetchMock);
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);
  return { fetchMock };
}

function show(count: number, onOpen = vi.fn()) {
  const r = wrap(
    <div onClick={onOpen} onPointerDown={onOpen}>
      <WaitingBadge taskId="t1" count={count} />
    </div>,
  );
  return { ...r, onOpen };
}

describe('WaitingBadge on its own: a disclosure button', () => {
  it('says how many; nothing at 0; nothing is read until it is opened', () => {
    const { fetchMock } = show(2);
    const badge = screen.getByRole('button', { name: 'Waiting on 2 earlier tasks' });
    expect(badge.getAttribute('data-testid')).toBe('waiting-badge');
    expect(badge.textContent).toBe('Waiting on 2');
    expect(badge.getAttribute('aria-expanded')).toBe('false');
    expect(fetchMock).not.toHaveBeenCalled();
    cleanup();
    show(0);
    expect(screen.queryByTestId('waiting-badge')).toBeNull();
  });

  it('a tap lists them (the hidden ones counted), linked to the button, and never opens the row underneath', async () => {
    const { fetchMock, onOpen } = show(2);
    const badge = screen.getByTestId('waiting-badge');
    fireEvent.pointerDown(badge);
    fireEvent.click(badge);
    expect(onOpen).not.toHaveBeenCalled();
    expect(await screen.findByText('Pour the slab')).toBeTruthy();
    const list = screen.getByTestId('waiting-list');
    expect(list.textContent).toContain('1 more earlier task you can’t see isn’t finished either.');
    expect(badge.getAttribute('aria-expanded')).toBe('true');
    expect(badge.getAttribute('aria-controls')).toBe(list.id);
    expect(badge.getAttribute('aria-describedby')).toBe(list.id);
    expect(list.getAttribute('aria-live')).toBe('polite');
    expect(String((fetchMock.mock.calls[0] as unknown as [string])[0])).toContain('/tasks/t1/earlier');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('waiting-list')).toBeNull();
    expect(badge.getAttribute('aria-expanded')).toBe('false');
  });
});

describe('WaitingBadge inside a card that is itself a button', () => {
  function inCard() {
    const onOpen = vi.fn();
    const r = wrap(
      <div role="button" tabIndex={0} aria-label="RIG-1: Hang the gate" aria-describedby="w1 w1-list" data-testid="card" onClick={onOpen}>
        <WaitingBadge taskId="t1" count={1} describedId="w1" />
      </div>,
    );
    return { ...r, onOpen, card: screen.getByTestId('card') };
  }

  it('no button inside the card: the badge is plain text the card is described by', () => {
    const { card } = inCard();
    expect(card.querySelectorAll('button, [role="button"], [tabindex]').length).toBe(0);
    const badge = screen.getByTestId('waiting-badge');
    expect(badge.id).toBe('w1');
    expect(badge.textContent).toContain('Waiting on 1 earlier task');
    // The list's place exists (hidden) so the card's description always points at something real.
    expect(document.getElementById('w1-list')?.hidden).toBe(true);
  });

  it('focusing the card shows the list (announced); leaving it or Escape hides it', async () => {
    const { card, fetchMock } = inCard();
    act(() => card.focus());
    expect(await screen.findByText('Pour the slab')).toBeTruthy();
    const list = screen.getByTestId('waiting-list');
    expect(list.id).toBe('w1-list');
    expect(list.hidden).toBe(false);
    expect(list.getAttribute('role')).toBe('tooltip');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(document.getElementById('w1-list')?.hidden).toBe(true);
    act(() => card.blur());
    act(() => card.focus());
    expect(document.getElementById('w1-list')?.hidden).toBe(false);
    act(() => card.blur());
    expect(document.getElementById('w1-list')?.hidden).toBe(true);
  });

  it('a tap on the badge shows the list without opening the card', async () => {
    const { onOpen } = inCard();
    fireEvent.click(screen.getByTestId('waiting-badge'));
    expect(onOpen).not.toHaveBeenCalled();
    expect(await screen.findByText('Pour the slab')).toBeTruthy();
  });
});

// Release test (18 Dec): the list was cut off near the window's bottom, and on phones the card's tap box covered the badge.
describe('placeWaitingList: below the badge when it fits, else above; always inside the window, scrolling if tall', () => {
  const badge = (top: number, left = 100) => ({ top, bottom: top + 20, left });
  it('room below: just below, the height it needs', () => {
    expect(placeWaitingList(badge(100), 200, 1024, 800)).toEqual({ top: 124, left: 100, maxHeight: 668 });
  });
  it('near the bottom: flipped above (anchored by its bottom edge)', () => {
    expect(placeWaitingList(badge(700), 200, 1024, 800)).toEqual({ bottom: 104, left: 100, maxHeight: 688 });
  });
  it('taller than both: on the roomier side, scrolling inside', () => {
    expect(placeWaitingList(badge(300), 900, 1024, 800)).toEqual({ top: 324, left: 100, maxHeight: 468 });
    expect(placeWaitingList(badge(500), 900, 1024, 800)).toEqual({ bottom: 304, left: 100, maxHeight: 488 });
  });
  it('kept inside the window sideways (a 288px list, 8px from the edges)', () => {
    expect(placeWaitingList(badge(100, 900), 100, 1024, 800).left).toBe(1024 - 288 - 8);
    expect(placeWaitingList(badge(100, -40), 100, 390, 800).left).toBe(8);
    expect(placeWaitingList(badge(100, 50), 100, 280, 800).left).toBe(8);
  });
});

describe('on phones the badge sits above its card’s tap box', () => {
  it('positioned and lifted (relative z-[1]) in a card, a row and on its own', () => {
    wrap(
      <>
        <div role="button" tabIndex={0} aria-describedby="wb1 wb1-list">
          <WaitingBadge taskId="t1" count={2} describedId="wb1" />
        </div>
        <WaitingBadge taskId="t2" count={1} />
      </>,
    );
    for (const b of screen.getAllByTestId('waiting-badge')) expect(b.className).toMatch(/(^| )relative( |$).*z-\[1\]|z-\[1\].*(^| )relative( |$)/);
  });
});

describe('the open list follows the page', () => {
  it('scrolling or resizing places it again; scrolling inside the list doesn’t close it', async () => {
    wrap(<WaitingBadge taskId="t1" count={2} />);
    const b = screen.getByTestId('waiting-badge');
    let top = 100;
    b.getBoundingClientRect = () => ({ top, bottom: top + 20, left: 50, right: 150, width: 100, height: 20, x: 50, y: top, toJSON: () => ({}) }) as DOMRect;
    fireEvent.click(b);
    const list = await screen.findByTestId('waiting-list');
    expect(list.style.top).toBe('124px');
    top = 40;
    await act(async () => {
      window.dispatchEvent(new Event('scroll'));
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(screen.getByTestId('waiting-list').style.top).toBe('64px');
    await act(async () => {
      list.dispatchEvent(new Event('scroll'));
      window.dispatchEvent(new Event('resize'));
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(screen.getByTestId('waiting-list')).toBeVisible();
  });
});

import { afterEach, describe, it, expect, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { WaitingBadge } from './WaitingBadge';

// Task dependencies (18 Dec 2026): "Waiting on 2" on cards and rows; hover, focus or tap lists them (read then).

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function show(count: number, onOpen = vi.fn()) {
  const fetchMock = vi.fn(async () => json({ data: { tasks: [{ id: 'b1', key: 'RIG-2', title: 'Pour the slab', status: 'In progress', assignees: [] }], hidden: 1 } }));
  vi.stubGlobal('fetch', fetchMock);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <div onClick={onOpen} onPointerDown={onOpen}>
        <WaitingBadge taskId="t1" count={count} />
      </div>
    </QueryClientProvider>,
  );
  return { fetchMock, onOpen };
}

describe('WaitingBadge', () => {
  it('says how many; nothing at 0; nothing is read until it is opened', () => {
    const { fetchMock } = show(2);
    expect(screen.getByTestId('waiting-badge').textContent).toBe('Waiting on 2');
    expect(screen.getByTestId('waiting-badge').getAttribute('aria-label')).toBe('Waiting on 2 earlier tasks');
    expect(fetchMock).not.toHaveBeenCalled();
    cleanup();
    show(0);
    expect(screen.queryByTestId('waiting-badge')).toBeNull();
  });

  it('a tap lists them (the hidden ones counted) and never opens the card underneath', async () => {
    const { fetchMock, onOpen } = show(2);
    const badge = screen.getByTestId('waiting-badge');
    fireEvent.pointerDown(badge);
    fireEvent.click(badge);
    expect(onOpen).not.toHaveBeenCalled();
    expect(await screen.findByText('Pour the slab')).toBeTruthy();
    expect(screen.getByTestId('waiting-list').textContent).toContain('1 more earlier task you can’t see isn’t finished either.');
    expect(String((fetchMock.mock.calls[0] as unknown as [string])[0])).toContain('/tasks/t1/earlier');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('waiting-list')).toBeNull();
  });
});

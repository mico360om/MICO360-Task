import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { useAuthStore } from '../../stores/auth-store';
import { STAR_IDS_KEY } from '../../api/starred';
import { StarsProvider } from './StarsProvider';
import { StarButton, StarredEdge } from './StarButton';
import { StarredEmpty, StarredFilterButton, useStarredFilter } from './StarredFilter';

// Starred items (21 Dec 2026): one read of the ids, a press shown at once and put back if it fails, live changes
// from the person's other pages, and the "Starred" filter kept in the address.
const live = vi.hoisted(() => ({ handlers: new Map<string, (p?: unknown) => void>(), connect: undefined as undefined | ((s: unknown, again: boolean) => void) }));
vi.mock('../../lib/authedSocket', () => ({
  openAuthedSocket: (o: { onConnect?: (s: unknown, again: boolean) => void }) => {
    live.connect = o.onConnect;
    return { socket: { on: (e: string, h: (p?: unknown) => void) => live.handlers.set(e, h) }, close: () => live.handlers.clear() };
  },
}));

const impersonating = vi.hoisted(() => ({ on: false }));
vi.mock('../../lib/impersonation', async (orig) => ({ ...(await orig<object>()), useImpersonation: () => (impersonating.on ? { user: {} } : null) }));

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
let calls: string[];
let saved: { projects: string[]; tasks: string[] };
let answer: (method: string, url: string) => Promise<Response> | Response | null;
let qc: QueryClient;

beforeEach(() => {
  calls = [];
  impersonating.on = false;
  saved = { projects: ['p1'], tasks: ['t1'] };
  answer = () => null;
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input).replace(/^.*\/api\/v1/, '');
    const method = init?.method ?? 'GET';
    calls.push(`${method} ${url}`);
    const own = await answer(method, url);
    if (own) return own;
    if (url === '/starred/ids') return json({ data: saved });
    return json({ data: { starred: method === 'PUT' } });
  }));
  useAuthStore.getState().setSession({ user: { id: 'u1', email: 'a@b.c', username: 'ada', roles: [] }, accessToken: 'at', refreshToken: 'rt' });
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(() => {
  vi.unstubAllGlobals();
  window.localStorage.clear();
  window.sessionStorage.clear();
});

const show = (ui: React.ReactNode, at = '/') =>
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[at]}>
        <StarsProvider>{ui}</StarsProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
const star = (name: string) => screen.findByRole('button', { name });

describe('the star button', () => {
  it('reads the ids once for every star on the page and names the item', async () => {
    show(<>{['t1', 't2', 't3'].map((id) => <StarButton key={id} kind="task" id={id} name={`ACM-${id}: Pump check`} />)}</>);
    expect(await star('Starred: ACM-t1: Pump check')).toHaveAttribute('aria-pressed', 'true');
    expect(await star('Star ACM-t2: Pump check')).toHaveAttribute('aria-pressed', 'false');
    expect(calls.filter((c) => c.includes('/starred'))).toEqual(['GET /starred/ids']);
  });

  it('shows a press at once, saves it, and marks the card with the gold edge', async () => {
    let release!: (r: Response) => void;
    answer = (m) => (m === 'PUT' ? new Promise<Response>((r) => (release = r)) : null);
    show(<div><StarButton kind="project" id="p2" name="Fabrikam site" /><StarredEdge kind="project" id="p2" /></div>);
    const button = await star('Star Fabrikam site');
    await waitFor(() => expect(button).not.toHaveAttribute('aria-disabled'));
    await userEvent.click(button);
    expect(await star('Starred: Fabrikam site')).toHaveAttribute('aria-pressed', 'true');
    expect(document.querySelector('[data-starred-edge]')).not.toBeNull();
    expect(calls).toContain('PUT /starred/projects/p2');
    await act(async () => release(json({ data: { starred: true } })));
    expect(qc.getQueryData(STAR_IDS_KEY)).toEqual({ projects: ['p2', 'p1'], tasks: ['t1'] });
  });

  it('goes back, with the server’s plain reason, when it can’t be saved', async () => {
    answer = (m) => (m === 'PUT' ? json({ error: { code: 'STAR_LIMIT', message: 'You have 1,000 starred tasks, the most you can keep.' } }, 409) : null);
    show(<StarButton kind="task" id="t2" name="Pump" />);
    const button = await star('Star Pump');
    await waitFor(() => expect(button).not.toHaveAttribute('aria-disabled'));
    await userEvent.click(button);
    expect(await screen.findByRole('alert')).toHaveTextContent('You have 1,000 starred tasks');
    expect(button).toHaveAttribute('aria-pressed', 'false');
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('quick presses end where the last one said, one request at a time', async () => {
    const gates: Array<(r: Response) => void> = [];
    answer = (m) => (m === 'GET' ? null : new Promise<Response>((r) => gates.push(r)));
    show(<StarButton kind="task" id="t2" name="Pump" />);
    const button = await star('Star Pump');
    await waitFor(() => expect(button).not.toHaveAttribute('aria-disabled'));
    await userEvent.click(button);
    await userEvent.click(button);
    expect(calls.filter((c) => !c.startsWith('GET'))).toEqual(['PUT /starred/tasks/t2']);
    await act(async () => gates[0]!(json({ data: { starred: true } })));
    await waitFor(() => expect(calls.at(-1)).toBe('DELETE /starred/tasks/t2'));
    await act(async () => gates[1]!(json({ data: { starred: false } })));
    await waitFor(() => expect(qc.getQueryData(STAR_IDS_KEY)).toEqual({ projects: ['p1'], tasks: ['t1'] }));
    expect(button).toHaveAttribute('aria-pressed', 'false');
  });

  it('never opens the card it sits on, by mouse or keyboard', async () => {
    const open = vi.fn();
    show(<div onClick={open} onKeyDown={open}><StarButton kind="task" id="t1" name="Pump" /></div>);
    const button = await star('Starred: Pump');
    await userEvent.click(button);
    button.focus();
    await userEvent.keyboard('{Enter}');
    await userEvent.keyboard(' ');
    expect(open).not.toHaveBeenCalled();
  });

  it.each(['signed in as someone else', 'an archived item'])('is seen, not changed: %s', async (when) => {
    if (when.startsWith('signed')) impersonating.on = true;
    show(<StarButton kind="task" id="t1" name="Pump" locked={when === 'an archived item'} />);
    const button = await star('Starred: Pump');
    expect(button).toHaveAttribute('title', when.startsWith('signed') ? 'Stars can’t be changed while signed in as someone else.' : 'Archived: its star can’t be changed.');
    expect(button).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(button);
    expect(calls.filter((c) => !c.startsWith('GET'))).toEqual([]);
    expect(button).toHaveAttribute('aria-pressed', 'true');
  });

  it('shows nothing where there are no stars (the client portal)', () => {
    render(<StarButton kind="task" id="t1" name="Pump" />);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('follows a star changed on the person’s other page, and reads again after a lost connection', async () => {
    show(<StarButton kind="task" id="t2" name="Pump" />);
    await star('Star Pump');
    saved = { projects: ['p1'], tasks: ['t1', 't2'] };
    act(() => live.handlers.get('stars:changed')!({ kind: 'task', id: 't2', starred: true }));
    expect(await star('Starred: Pump')).toBeInTheDocument();
    const reads = calls.length;
    act(() => live.connect!(null, true));
    await waitFor(() => expect(calls.length).toBeGreaterThan(reads));
  });
});

describe('the Starred filter', () => {
  const Where = () => <output data-testid="where">{useLocation().search}</output>;
  function List() {
    const f = useStarredFilter('task');
    const rows = ['t1', 't2'].filter((id) => f.passes(id));
    return <><StarredFilterButton filter={f} />{rows.length ? rows.map((r) => <p key={r}>{r}</p>) : <StarredEmpty kind="task" filter={f} />}{rows.map((r) => <StarButton key={r} kind="task" id={r} name={r} />)}<Where /></>;
  }

  it('is kept in the address beside what is there, and shows only starred ones', async () => {
    show(<List />, '/my-tasks?view=x');
    await star('Starred: t1');
    await userEvent.click(screen.getByRole('button', { name: 'Only starred' }));
    expect(screen.getByTestId('where')).toHaveTextContent('?view=x&starred=1');
    expect(screen.queryByText('t2')).toBeNull();
    expect(screen.getByText('t1')).toBeInTheDocument();
  });

  it('says so when none is starred, with a button to show everything, and the keyboard is not lost', async () => {
    show(<List />, '/?starred=1');
    const button = await star('Starred: t1');
    button.focus();
    await userEvent.keyboard('{Enter}');
    expect(await screen.findByText('No starred tasks here')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Show all tasks' })).toHaveFocus());
    await userEvent.click(screen.getByRole('button', { name: 'Show all tasks' }));
    expect(screen.getByText('t2')).toBeInTheDocument();
    expect(screen.getByTestId('where')).toHaveTextContent('');
  });

  it('says it is still reading, or that it couldn’t, never "none"', async () => {
    answer = (_m, url) => (url === '/starred/ids' ? json({ error: { code: 'X', message: 'down' } }, 500) : null);
    show(<List />, '/?starred=1');
    expect(screen.getByText('Loading your stars…')).toBeInTheDocument();
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load your stars.');
    expect(screen.queryByText('No starred tasks here')).toBeNull();
  });
});

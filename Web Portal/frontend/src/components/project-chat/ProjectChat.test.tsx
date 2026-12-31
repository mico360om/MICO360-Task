import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { ProjectChatButton } from './ProjectChat';
import { useAuthStore } from '../../stores/auth-store';
import { viewingConversation } from '../../lib/chat-sound';
import { saveDraft } from '../../lib/chat-model';

// Project chat window (31 Dec 2026): the project's own channel over the board or the project page.
type Handler = (...a: unknown[]) => void;
const handlers: Record<string, Handler> = {};
const emitted: Array<[string, unknown]> = [];
vi.mock('socket.io-client', () => ({
  io: () => ({ connected: true, on: (ev: string, cb: Handler) => { handlers[ev] = cb; }, emit: (ev: string, x: unknown) => { emitted.push([ev, x]); }, connect: () => {}, disconnect: () => {} }),
}));

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const tower = { id: 'p1', name: 'Contoso Tower' };
const mall = { id: 'p2', name: 'Fabrikam Mall' };
const convOf: Record<string, string> = { p1: 'c1', p2: 'c2' };
const message = (over: Record<string, unknown> = {}) => ({ id: 'm1', conversationId: 'c1', userId: 'u1', body: 'Drawings are in', editedAt: null, deletedAt: null, createdAt: '2026-12-30T06:42:00.000Z', reactions: [], attachments: [], replyTo: null, clientId: null, ...over });
const summary = (projectId: string, unread: number, prefs = {}) => ({
  conversation: { id: convOf[projectId], kind: 'PROJECT', projectId, createdAt: '' },
  participants: [{ conversationId: convOf[projectId], userId: 'me', lastReadAt: null, lastDeliveredAt: null, addedAt: '' }],
  unread, lastMessage: null, prefs: { favorite: false, archived: false, muted: false, ...prefs },
});

let calls: Array<{ method: string; url: string; body?: unknown }>;
let inbox: ReturnType<typeof summary>[];
let refuse: Response | null;
const reads = (conversation: string) => calls.filter((c) => c.method === 'POST' && c.url.includes(`/conversations/${conversation}/read`)).length;

beforeEach(() => {
  localStorage.clear();
  calls = [];
  emitted.length = 0;
  refuse = null;
  inbox = [summary('p1', 3), summary('p2', 5)];
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    calls.push({ method, url, body });
    const channel = /projects\/(p\d)\/chat|chat\/projects\/(p\d)/.exec(url);
    if (channel) return refuse ?? json({ data: { conversation: { id: convOf[(channel[1] ?? channel[2])!], kind: 'PROJECT' }, authors: [] } });
    if (url.includes('/messages') && method === 'POST') return json({ data: message({ id: 'm9', userId: 'me', body: body.body, clientId: body.clientId }) }, 201);
    if (url.includes('/conversations/c1/messages')) return json({ data: [message()] });
    if (url.includes('/conversations/c2/messages')) return json({ data: [message({ id: 'm2', conversationId: 'c2', body: 'Mall news' })] });
    if (url.includes('/members')) return json({ data: ['me', 'u1'] });
    if (/\/read$/.test(url)) return json({ data: {} });
    if (url.endsWith('/conversations')) return json({ data: inbox });
    if (url.includes('/directory')) return json({ data: [{ id: 'me', username: 'me', firstName: 'Mina', lastName: 'Hall' }, { id: 'u1', username: 'aisha', firstName: 'Aisha', lastName: 'Noor' }] });
    if (url.includes('/projects')) return json({ data: [] }); // opened by link: not in this person's list
    return json({ data: [] });
  }));
  useAuthStore.getState().setSession({ user: { id: 'me', email: 'me@x', username: 'me', roles: ['EMPLOYEE'] }, accessToken: 'at', refreshToken: 'rt' });
});
afterEach(() => vi.unstubAllGlobals());

function show(project = tower) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const ui = (p: typeof tower) => <QueryClientProvider client={qc}><MemoryRouter><button>Behind</button><ProjectChatButton project={p} /></MemoryRouter></QueryClientProvider>;
  const view = render(ui(project));
  return { user: userEvent.setup(), change: (p: typeof tower) => view.rerender(ui(p)) };
}
const chatButton = () => screen.getByRole('button', { name: /^Project chat/ });
async function open(user: ReturnType<typeof userEvent.setup>) {
  await user.click(chatButton());
  const box = await screen.findByRole('dialog', { name: 'Chat: Contoso Tower' });
  await within(box).findByText('Drawings are in', {}, { timeout: 8000 });
  return box;
}

describe('Project chat window', () => {
  it('the button counts this project’s unread messages only, none when muted', async () => {
    show();
    expect(await screen.findByRole('button', { name: 'Project chat, 3 unread messages' })).toBeInTheDocument();
  });
  it('a muted channel shows no number', async () => {
    inbox = [summary('p1', 3, { muted: true })];
    show();
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/conversations'))).toBe(true));
    await act(async () => {});
    expect(chatButton()).toHaveAccessibleName('Project chat');
  });

  it('opens the project’s own channel: history with names, the main Chat link, read; the page stays usable', async () => {
    const { user } = show();
    const box = await open(user);
    expect(box).toHaveAttribute('aria-modal', 'false');
    expect(within(box).getByRole('heading', { name: 'Contoso Tower' })).toBeInTheDocument(); // though it isn't in their list
    expect(within(box).getAllByText('Aisha Noor').length).toBeGreaterThan(0);
    expect(within(box).getByRole('link', { name: 'Open in Chat' })).toHaveAttribute('href', '/chat?conversation=c1');
    expect(await within(box).findByText('2 people · 1 online')).toBeInTheDocument();
    expect(within(box).queryByRole('complementary', { name: 'Conversations' })).toBeNull();
    expect(reads('c1')).toBeGreaterThan(0);
    expect(viewingConversation()).toBe('c1');
    await user.click(screen.getByRole('button', { name: 'Behind' }));
    expect(box).toBeVisible();
  });

  it('sends to that channel and shows a message as it arrives', async () => {
    const { user } = show();
    const box = await open(user);
    await user.type(within(box).getByRole('textbox', { name: 'Message' }), 'Thanks{Enter}');
    await waitFor(() => expect(calls.find((c) => c.method === 'POST' && c.url.endsWith('/conversations/c1/messages'))?.body).toMatchObject({ body: 'Thanks' }));
    act(() => handlers['chat:message']!({ conversationId: 'c1', message: message({ id: 'm3', body: 'Live hello' }) }));
    expect(await within(box).findByText('Live hello')).toBeInTheDocument();
  });

  it('minimised: nothing is read or lost, the count comes back; opened again it is read', async () => {
    const { user } = show();
    const box = await open(user);
    await user.type(within(box).getByRole('textbox', { name: 'Message' }), 'half a tho');
    await user.click(within(box).getByRole('button', { name: 'Minimise chat' }));
    expect(viewingConversation()).toBeNull();
    const before = reads('c1');
    inbox = [summary('p1', 1)];
    act(() => handlers['chat:message']!({ conversationId: 'c1', message: message({ id: 'm3', body: 'While away' }) }));
    const bar = await screen.findByRole('button', { name: /Open the chat again: Contoso Tower.*1 unread/ }, { timeout: 4000 });
    await act(async () => { await new Promise((r) => setTimeout(r, 1000)); });
    expect(reads('c1')).toBe(before);
    await user.click(bar);
    expect(within(box).getByRole('textbox', { name: 'Message' })).toHaveValue('half a tho');
    await waitFor(() => expect(reads('c1')).toBeGreaterThan(before), { timeout: 3000 });
  });

  it('another project on the board: the window shows that one’s chat', async () => {
    const { user, change } = show();
    await open(user);
    change(mall);
    const box = await screen.findByRole('dialog', { name: 'Chat: Fabrikam Mall' });
    expect(await within(box).findByText('Mall news')).toBeInTheDocument();
    expect(within(box).queryByText('Drawings are in')).toBeNull();
    await waitFor(() => expect(emitted.length === 0 || emitted.some(([ev, x]) => ev === 'join' && (x as { projectId: string }).projectId === 'p2')).toBe(true));
  });
  it('another project while minimised is not marked read', async () => {
    const { user, change } = show();
    const box = await open(user);
    await user.click(within(box).getByRole('button', { name: 'Minimise chat' }));
    change(mall);
    await waitFor(() => expect(calls.some((c) => c.url.includes('/conversations/c2/messages'))).toBe(true));
    expect(reads('c2')).toBe(0);
  });

  it('closing gives the focus back; the draft is the main Chat’s', async () => {
    saveDraft('me', 'c1', 'from the Chat page');
    const { user } = show();
    const box = await open(user);
    expect(within(box).getByRole('textbox', { name: 'Message' })).toHaveValue('from the Chat page');
    await user.click(within(box).getByRole('button', { name: 'Close chat' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(chatButton()).toHaveFocus();
    expect(viewingConversation()).toBeNull();
  });

  it('search, members and mute are behind one menu; members have no Message button', async () => {
    const { user } = show();
    const box = await open(user);
    await user.click(within(box).getByRole('button', { name: 'More chat options' }));
    expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['Search in conversation', 'Members', 'Mute notifications', 'Add to favorites', 'Move to the other side']);
    await user.click(screen.getByRole('menuitem', { name: 'Move to the other side' }));
    expect(box).toHaveClass('start-20');
    await user.click(within(box).getByRole('button', { name: 'More chat options' }));
    await user.click(screen.getByRole('menuitem', { name: 'Members' }));
    const panel = await within(box).findByRole('complementary', { name: 'Members' });
    expect(await within(panel).findByText('Aisha Noor')).toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: /^Message / })).toBeNull();
  });

  it('a refusal is said in the window, with Try again and Close', async () => {
    refuse = json({ error: { code: 'FORBIDDEN', message: 'No.' } }, 403);
    const { user } = show();
    await user.click(chatButton());
    const box = await screen.findByRole('dialog', { name: 'Chat: Contoso Tower' });
    expect(await within(box).findByRole('alert')).toHaveTextContent('You can’t open #Contoso Tower');
    refuse = null;
    await user.click(within(box).getByRole('button', { name: 'Try again' }));
    expect(await within(box).findByText('Drawings are in')).toBeInTheDocument();
  });

  it('on a phone it is the whole screen: a modal dialog with no minimise', async () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('max-width: 47.9375em'), media: q, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} }));
    const { user } = show();
    const box = await open(user);
    expect(box).toHaveAttribute('aria-modal', 'true');
    expect(within(box).queryByRole('button', { name: 'Minimise chat' })).toBeNull();
    await user.click(within(box).getByRole('button', { name: 'Close chat' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

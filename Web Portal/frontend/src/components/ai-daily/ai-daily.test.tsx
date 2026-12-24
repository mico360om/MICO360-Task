import { describe, it, expect, vi, beforeEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import type { BriefAnswer, InboxProposal } from '../../api/ai-daily';

const api = vi.hoisted(() => ({
  status: vi.fn(),
  brief: vi.fn(),
  briefSentence: vi.fn(),
  proposeText: vi.fn(),
  proposePhoto: vi.fn(),
  create: vi.fn(),
  catchUp: vi.fn(),
  reply: vi.fn(),
}));
vi.mock('../../api/ai-daily', async (orig) => ({ ...(await orig<typeof import('../../api/ai-daily')>()), aiDailyApi: () => api }));
vi.mock('socket.io-client', () => ({ io: () => ({ on: vi.fn(), off: vi.fn(), emit: vi.fn(), connect: vi.fn(), disconnect: vi.fn(), io: { on: vi.fn() } }) }));

import { twoColumns, YourDayWidget } from './YourDayWidget';
import { InboxToTasksSheet } from './InboxToTasksSheet';
import { CatchUpPanel } from './CatchUpPanel';

function wrap(ui: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

const facts = (o: Partial<BriefAnswer['facts']> = {}): BriefAnswer['facts'] => ({
  day: '2026-12-16',
  overdue: [{ id: 't1', key: 'ACME-4', title: 'Send the drawings', project: 'ACME', due: '2026-12-14', late: 2 }],
  dueToday: [],
  blocked: [],
  meetings: [{ id: 'm1', title: 'Site walk', time: '09:30', location: 'Contoso Tower', prep: 'Bring the crane plan (ACME-4).' }],
  changes: { total: 1, items: [{ taskId: 't2', key: 'ACME-5', title: 'Pour slab', who: 'Sara', what: 'moved it to Done', at: '2026-12-15 18:10' }] },
  since: '2026-12-15T13:00:00.000Z',
  ...o,
});

beforeEach(() => vi.clearAllMocks());

describe('Your day (Morning brief)', () => {
  it('shows the facts at once and the AI sentence when written', async () => {
    api.brief.mockResolvedValue({ facts: facts(), sentence: 'One task is late: ACME-4.', state: 'ready', madeAt: 'x', note: null, canRefresh: true });
    const open = vi.fn();
    wrap(<YourDayWidget onOpenTask={open} size="wide" />);
    expect(await screen.findByText('Send the drawings')).toBeInTheDocument();
    expect(screen.getByTestId('your-day-sentence')).toHaveTextContent('One task is late: ACME-4.');
    expect(screen.getByText(/Bring the crane plan/)).toBeInTheDocument();
    expect(screen.getByText(/Since yesterday evening \(1\)/)).toBeInTheDocument();
    await userEvent.click(screen.getByText('Send the drawings'));
    expect(open).toHaveBeenCalledWith('t1');
  });

  it('says the AI is writing, and never hides the facts when it failed', async () => {
    api.brief.mockResolvedValue({ facts: facts(), sentence: null, state: 'failed', madeAt: null, note: 'AI took too long — here are the facts.', canRefresh: true });
    wrap(<YourDayWidget onOpenTask={() => {}} size="small" />);
    expect(await screen.findByText('AI took too long — here are the facts.')).toBeInTheDocument();
    expect(screen.getByText('Send the drawings')).toBeInTheDocument();
    expect(screen.queryByTestId('your-day-sentence')).toBeNull();
  });

  it('says how many days late each late task is, and puts the project beside its title (24 Dec 2026)', async () => {
    api.brief.mockResolvedValue({
      facts: facts({ overdue: [{ id: 't1', key: 'ACME-4', title: 'Send the drawings', project: 'Contoso Tower', due: '2026-12-13', late: 3 }, { id: 't9', key: 'ACME-9', title: 'Order the valves', project: null, due: '2026-12-15', late: 1 }], dueToday: [], blocked: [] }),
      sentence: null, state: 'ready', madeAt: 'x', note: null, canRefresh: false,
    });
    wrap(<YourDayWidget onOpenTask={() => {}} size="wide" />);
    const row = (await screen.findByText('Send the drawings')).closest('li')!;
    expect(row).toHaveTextContent('3 days late');
    expect(row).toHaveTextContent('Contoso Tower');
    expect(screen.getByText('Order the valves').closest('li')).toHaveTextContent('1 day late');
    // Every row of a group has the same columns, so the titles line up.
    expect(row.className).toBe(screen.getByText('Order the valves').closest('li')!.className);
  });

  it('cuts the groups once into two columns of about the same height, never changing their order', () => {
    const g = (id: string, lines: number) => ({ id, lines });
    const ids = ([a, b]: [{ id: string }[], { id: string }[]]) => [a.map((x) => x.id).join(), b.map((x) => x.id).join()];
    expect(ids(twoColumns([g('late', 9), g('today', 2), g('blocked', 2), g('meetings', 3)]))).toEqual(['late', 'today,blocked,meetings']);
    expect(ids(twoColumns([g('late', 2), g('today', 2), g('meetings', 6)]))).toEqual(['late,today', 'meetings']);
    expect(ids(twoColumns([g('late', 4)]))).toEqual(['late', '']);
  });

  it('its task and meeting rows are at least 24px tall to tap (speed and ease of use, Dec 2026)', async () => {
    api.brief.mockResolvedValue({ facts: facts(), sentence: null, state: 'ready', madeAt: 'x', note: null, canRefresh: true });
    wrap(<YourDayWidget onOpenTask={() => {}} size="wide" />);
    expect((await screen.findByText('Send the drawings')).className).toContain('min-h-6');
    expect(screen.getByText('Site walk').closest('a')!.className).toContain('min-h-6');
  });

  it('layout jumps (Dec 2026): while loading, the list area keeps last time’s height (the folded height the first time)', async () => {
    localStorage.removeItem('mico360.yourDay.bodyHeight');
    api.brief.mockReturnValue(new Promise(() => {}));
    const { unmount } = wrap(<YourDayWidget onOpenTask={() => {}} size="wide" />);
    expect(screen.getByTestId('your-day-body')).toHaveStyle({ minHeight: '396px' });
    unmount();
    localStorage.setItem('mico360.yourDay.bodyHeight', '210');
    wrap(<YourDayWidget onOpenTask={() => {}} size="wide" />);
    expect(screen.getByTestId('your-day-body')).toHaveStyle({ minHeight: '210px' });
    localStorage.removeItem('mico360.yourDay.bodyHeight');
  });

  it('layout jumps (Dec 2026): a shorter day than the kept height keeps the room for this visit (the widgets below don’t move up)', async () => {
    localStorage.removeItem('mico360.yourDay.bodyHeight');
    let answer: (v: BriefAnswer) => void = () => {};
    api.brief.mockReturnValue(new Promise<BriefAnswer>((r) => (answer = r)));
    wrap(<YourDayWidget onOpenTask={() => {}} size="wide" />);
    answer({ facts: facts({ overdue: [], meetings: [], changes: { total: 0, items: [] } }), sentence: null, state: 'empty', madeAt: 'x', note: null, canRefresh: false });
    expect(await screen.findByText('Nothing due, nothing blocked and no meetings today.')).toBeInTheDocument();
    expect(screen.getByTestId('your-day-body')).toHaveStyle({ minHeight: '396px' });
  });

  it('layout jumps (Dec 2026): a long day is folded, “Show all” opens it', async () => {
    api.brief.mockResolvedValue({ facts: facts(), sentence: null, state: 'ready', madeAt: 'x', note: null, canRefresh: true });
    const tall = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(900);
    try {
      wrap(<YourDayWidget onOpenTask={() => {}} size="wide" />);
      const more = await screen.findByRole('button', { name: 'Show all' });
      expect(screen.getByTestId('your-day-list')).toHaveStyle({ maxHeight: '352px' });
      await userEvent.click(more);
      expect(screen.getByRole('button', { name: 'Show fewer' })).toHaveAttribute('aria-expanded', 'true');
      expect(screen.getByTestId('your-day-list').style.maxHeight).toBe('');
    } finally {
      tall.mockRestore();
    }
  });

  it('an empty day says so', async () => {
    api.brief.mockResolvedValue({ facts: facts({ overdue: [], meetings: [], changes: { total: 0, items: [] } }), sentence: null, state: 'empty', madeAt: null, note: null, canRefresh: false });
    wrap(<YourDayWidget onOpenTask={() => {}} size="small" />);
    expect(await screen.findByText(/Nothing due, nothing blocked/)).toBeInTheDocument();
    expect(screen.queryByText('Write again')).toBeNull();
  });
});

const proposal = (o: Partial<InboxProposal> = {}): InboxProposal => ({
  source: 'ai',
  text: 'x',
  note: null,
  tasks: [
    { title: 'Send the drawings', description: null, projectId: 'p1', assigneeIds: ['u2'], dueDate: '2026-12-18', priority: 'HIGH', fields: {}, warnings: [] },
    { title: 'Book the crane', description: null, projectId: null, assigneeIds: [], dueDate: null, priority: null, fields: {}, warnings: ['Check the numbers: 40 isn’t in the message.'] },
  ],
  projects: [{ id: 'p1', code: 'ACME', number: null, name: 'Contoso Tower' }, { id: 'p2', code: 'FAB', number: null, name: 'Fabrikam Depot' }],
  people: [{ id: 'u2', name: 'Sara', projectIds: ['p1'] }, { id: 'u3', name: 'Omar', projectIds: ['p2'] }],
  fields: [],
  ...o,
});

describe('Inbox to tasks', () => {
  it('reads a pasted message, lets me tick and fix rows, and creates only the ticked ones', async () => {
    api.proposeText.mockResolvedValue(proposal());
    api.create.mockResolvedValue({ created: [{ id: 't9', key: 'ACME-9', title: 'Send the drawings', projectId: 'p1' }], failed: [] });
    const onClose = vi.fn();
    wrap(<InboxToTasksSheet onClose={onClose} photosOn={false} />);
    await userEvent.type(screen.getByLabelText('Message'), 'Sara send the drawings');
    await userEvent.keyboard('{Control>}{Enter}{/Control}');
    expect(api.proposeText).toHaveBeenCalledWith('Sara send the drawings', null);
    expect(await screen.findAllByTestId('inbox-row')).toHaveLength(2);
    expect(screen.getByText(/40 isn’t in the message/)).toBeInTheDocument();
    // Row 2 has no project: Create waits.
    expect(screen.getByRole('button', { name: 'Create 2 tasks' })).toBeDisabled();
    await userEvent.click(screen.getByLabelText('Create task 2'));
    expect(screen.getByRole('button', { name: 'Sara' })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(screen.getByRole('button', { name: 'Create 1 task' }));
    expect(api.create).toHaveBeenCalledWith('text', [{ title: 'Send the drawings', description: null, projectId: 'p1', assigneeIds: ['u2'], dueDate: '2026-12-18', priority: 'HIGH' }]);
    expect(await screen.findByText('1 task created.')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('a project change clears people who are not on it', async () => {
    api.proposeText.mockResolvedValue(proposal());
    wrap(<InboxToTasksSheet onClose={() => {}} photosOn />);
    expect(screen.getByRole('button', { name: 'Add a photo' })).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Message'), 'x');
    await userEvent.click(screen.getByRole('button', { name: 'Find tasks' }));
    const row = (await screen.findAllByTestId('inbox-row'))[0]!;
    await userEvent.selectOptions(within(row).getByLabelText('Project of task 1'), 'p2');
    expect(within(row).getByRole('button', { name: 'Omar' })).toHaveAttribute('aria-pressed', 'false');
    expect(within(row).queryByRole('button', { name: 'Sara' })).toBeNull();
  });

  it('shows the plain fallback note', async () => {
    api.proposeText.mockResolvedValue(proposal({ source: 'plain', note: 'AI took too long — each line became a task instead. Check them before creating.' }));
    wrap(<InboxToTasksSheet onClose={() => {}} photosOn={false} />);
    await userEvent.type(screen.getByLabelText('Message'), 'x');
    await userEvent.click(screen.getByRole('button', { name: 'Find tasks' }));
    expect(await screen.findByText(/each line became a task/)).toBeInTheDocument();
  });
});

describe('Catch me up', () => {
  it('asks only on the click and shows where we are, next and risks', async () => {
    api.catchUp.mockResolvedValue({ where: 'Drawings are with Sara.', next: ['Sara sends them'], risks: ['Due Thursday'], source: 'ai', note: null });
    wrap(<CatchUpPanel taskId="t1" />);
    expect(api.catchUp).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Catch me up' }));
    expect(await screen.findByText('Drawings are with Sara.')).toBeInTheDocument();
    expect(screen.getByText('Sara sends them')).toBeInTheDocument();
    expect(screen.getByText('Due Thursday')).toBeInTheDocument();
    expect(screen.getByText(/written by AI/)).toBeInTheDocument();
  });

  it('shows a plain error', async () => {
    api.catchUp.mockRejectedValue(new Error('Catch me up is switched off in AI Management.'));
    wrap(<CatchUpPanel taskId="t1" />);
    await userEvent.click(screen.getByRole('button', { name: 'Catch me up' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('switched off'));
  });
});

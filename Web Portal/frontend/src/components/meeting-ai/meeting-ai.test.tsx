import { describe, it, expect, vi, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ActionSuggestions } from './ActionSuggestions';
import { PrepBriefCard } from './PrepBriefCard';
import { ScheduleFinder } from './ScheduleFinder';
import { MeetingAiSettings } from './MeetingAiSettings';

// AI for meetings (16 Dec 2026): suggestions are only made on a click; the prep brief shows facts first; a found
// time fills the form; System Settings switches each feature.
const wrap = (ui: React.ReactNode) => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
type Call = { url: string; method: string; body: unknown };
function stub(handler: (c: Call) => Response) {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const c = { url: String(url), method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(c);
    return handler(c);
  }));
  return calls;
}
afterEach(() => vi.unstubAllGlobals());

const suggestion = { key: 'k1', text: 'Send the drawings', ownerId: 'u-omar', ownerName: 'Omar Haddad', due: '2026-12-17', noteId: 'n1', source: 'rules' as const };

describe('ActionSuggestions', () => {
  it('shows suggestions only when asked and creates one on a click', async () => {
    const calls = stub((c) => {
      if (c.url.endsWith('/action-suggestions')) return json({ data: { rules: [suggestion], ai: { job: null, items: [] }, people: [], canMakeTasks: true } });
      if (c.url.endsWith('/action-suggestions/ai')) return json({ data: { job: null, items: [] } });
      if (c.url.endsWith('/action-suggestions/create')) return json({ data: { actionItem: { id: 'a1' }, task: { id: 't1', key: 'TWR-7' } } }, 201);
      return json({ data: null });
    });
    wrap(<ActionSuggestions meetingId="m1" notesCount={2} aiOn />);
    expect(calls).toHaveLength(0);
    await userEvent.click(screen.getByRole('button', { name: 'Suggest action items from notes' }));
    expect(await screen.findByText('Send the drawings')).toBeInTheDocument();
    expect(screen.getByText(/Omar Haddad/)).toBeInTheDocument();
    expect(calls.some((c) => c.url.endsWith('/create'))).toBe(false);
    await userEvent.click(screen.getByRole('button', { name: 'Create: Send the drawings' }));
    expect(await screen.findByText('Added, with task TWR-7.')).toBeInTheDocument();
    expect(calls.find((c) => c.url.endsWith('/create'))?.body).toEqual({ text: 'Send the drawings', ownerId: 'u-omar', due: '2026-12-17', noteId: 'n1', makeTask: true });
  });

  it('needs notes first, and Dismiss hides a suggestion', async () => {
    stub((c) => (c.url.endsWith('/action-suggestions') ? json({ data: { rules: [suggestion], ai: { job: null, items: [] }, people: [], canMakeTasks: false } }) : json({ data: { job: null, items: [] } })));
    const { rerender } = wrap(<ActionSuggestions meetingId="m1" notesCount={0} aiOn={false} />);
    expect(screen.getByRole('button', { name: 'Suggest action items from notes' })).toBeDisabled();
    rerender(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ActionSuggestions meetingId="m1" notesCount={1} aiOn={false} />
      </QueryClientProvider>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Suggest action items from notes' }));
    await screen.findByText('Send the drawings');
    expect(screen.queryByRole('button', { name: 'Ask the AI' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss: Send the drawings' }));
    expect(screen.queryByText('Send the drawings')).not.toBeInTheDocument();
  });
});

describe('PrepBriefCard', () => {
  const brief = (over: Record<string, unknown> = {}) => ({
    meetingId: 'm1', title: 'Site sync', startAt: '2026-12-17T06:00:00.000Z', locale: 'en', summary: null, empty: false, ai: null,
    text: 'From the last meeting, “Site sync” (2026-12-10): 1 open action item.',
    facts: {
      meeting: { id: 'm1', title: 'Site sync', startAt: '', day: '2026-12-17' }, previous: { id: 'm0', title: 'Site sync', day: '2026-12-10' },
      openActions: [{ id: 'a1', text: 'Send the drawings', owner: 'Omar Haddad', due: '2026-12-14', overdue: true }], moreActions: 0,
      decisions: ['Use the north gate'], project: { id: 'p1', name: 'Tower A' }, overdueTasks: [], moreTasks: 0,
    },
    ...over,
  });

  it('opens with the facts and asks the AI for a summary on a click', async () => {
    let summarized = false;
    const calls = stub((c) => {
      if (c.method === 'POST') { summarized = true; return json({ data: { id: 'j1', status: 'QUEUED', error: null, finishedAt: null } }, 202); }
      return json({ data: brief(summarized ? { summary: 'One item is late.' } : {}) });
    });
    wrap(<PrepBriefCard meetingId="m1" aiOn />);
    await userEvent.click(screen.getByRole('button', { name: 'Prep brief' }));
    const facts = await screen.findByTestId('prep-brief-facts');
    expect(within(facts).getByText(/Send the drawings — Omar Haddad · 2026-12-14 \(overdue\)/)).toBeInTheDocument();
    expect(within(facts).getByText('Use the north gate')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Summarize with AI' }));
    expect(await screen.findByText('One item is late.')).toBeInTheDocument();
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  });

  it('shows an Arabic brief right to left', async () => {
    stub(() => json({ data: brief({ locale: 'ar', text: 'من الاجتماع السابق', summary: 'ملخص' }) }));
    wrap(<PrepBriefCard meetingId="m1" aiOn />);
    await userEvent.click(screen.getByRole('button', { name: 'Prep brief' }));
    expect((await screen.findByTestId('prep-brief-facts')).getAttribute('dir')).toBe('rtl');
    expect(screen.getByText('ملخص الذكاء الاصطناعي')).toBeInTheDocument();
  });
});

describe('ScheduleFinder', () => {
  it('finds times and one click fills the form', async () => {
    const calls = stub(() =>
      json({
        data: {
          parsedBy: 'rules', minutes: 60, people: [{ id: 'u-omar', name: 'Omar Haddad' }], unmatched: ['Zed'], roomsOn: true, roomWanted: true, note: null,
          options: [{ startAt: '2026-12-21T05:00:00.000Z', endAt: '2026-12-21T06:00:00.000Z', room: { id: 'r1', label: 'Board room · HQ', capacity: 8, equipment: ['screen'], needsApproval: false } }],
        },
      }),
    );
    const onPick = vi.fn();
    wrap(<ScheduleFinder peopleIds={['me']} minutes={60} projectId="p1" roomsOn onPick={onPick} />);
    await userEvent.type(screen.getByRole('textbox', { name: 'Find a time' }), 'next week with Omar and Zed, a room with a screen');
    await userEvent.click(screen.getByRole('button', { name: 'Find 3 times' }));
    const option = await screen.findByRole('button', { name: /Board room · HQ/ });
    expect(screen.getByText(/Not found:/)).toHaveTextContent('Zed');
    expect(calls.find((c) => c.url.endsWith('/schedule-suggest'))?.body).toEqual({ text: 'next week with Omar and Zed, a room with a screen', peopleIds: ['me'], minutes: 60, projectId: 'p1' });
    await userEvent.click(option);
    expect(onPick).toHaveBeenCalledWith({ startAt: '2026-12-21T05:00:00.000Z', endAt: '2026-12-21T06:00:00.000Z', roomId: 'r1', people: [{ id: 'u-omar', name: 'Omar Haddad' }] });
    expect(option).toHaveAttribute('aria-pressed', 'true');
  });
});

describe('MeetingAiSettings', () => {
  it('switches a feature off and a company’s prep brief', async () => {
    const calls = stub((c) => {
      if (c.url.endsWith('/companies')) return json({ data: [{ id: 'c1', name: 'Contoso' }, { id: 'c2', name: 'Fabrikam' }] });
      if (c.method === 'PUT' || c.method === 'PATCH' || c.method === 'POST') return json({ data: {} });
      return json({ data: [] });
    });
    wrap(<MeetingAiSettings />);
    const toggle = await screen.findByRole('switch', { name: 'Smart scheduling' });
    await userEvent.click(toggle);
    await waitFor(() => expect(calls.some((c) => c.method !== 'GET')).toBe(true));
    expect(calls.find((c) => c.method !== 'GET')?.body).toEqual(expect.objectContaining({ value: { actionItems: true, prepBrief: true, smartScheduling: false, prepBriefOffCompanies: [] } }));
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Fabrikam' }));
    await waitFor(() => expect(calls.filter((c) => c.method !== 'GET')).toHaveLength(2));
    expect(calls.filter((c) => c.method !== 'GET')[1]!.body).toEqual(expect.objectContaining({ value: expect.objectContaining({ prepBriefOffCompanies: ['c2'] }) }));
  });
});

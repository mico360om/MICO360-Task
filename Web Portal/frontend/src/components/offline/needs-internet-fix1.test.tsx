import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';

// Offline app, fix round 1 (review of Task 15): the actions the review found unmarked say "Needs internet" in the
// installed app offline; Edit categories queues instead (M-7); the carried status wrapper only offline (M-6).
const env = vi.hoisted(() => ({ mode: 'tab' as 'installed' | 'tab' }));
vi.mock('../../lib/offline/mode', () => ({ offlineMode: () => env.mode, useOfflineMode: () => env.mode }));

import { MoreActionsMenu } from '../task-drawer/menus';
import { AgendaSection, AgendaAddForm } from '../meeting/AgendaSection';
import { BlockDialog } from '../calendar/scheduling-dialogs';
import { CarriedItems } from '../meeting/series/CarriedItems';
import { CategoriesBox } from '../task-drawer/categories';
import type { CalBlock } from '../../api/calendar';
// AI is set up in these tests (the AI buttons are hidden otherwise).
vi.mock('../ai-daily/useAiDailyStatus', () => ({ useAiDailyStatus: () => ({ morningBrief: false, inboxToTasks: false, smartReply: false, catchUp: false, photos: false, aiReady: true }) }));

const ok = (data: unknown) => new Response(JSON.stringify({ data }), { status: 200, headers: { 'content-type': 'application/json' } });

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => ok([])));
});
afterEach(() => {
  env.mode = 'tab';
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const installedOffline = () => {
  env.mode = 'installed';
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
};
const expectNeedsInternet = (el: HTMLElement) => {
  expect(el).toHaveAttribute('aria-disabled', 'true');
  expect(el).toHaveAttribute('title', 'Needs internet');
};
const withQuery = (ui: React.ReactNode) =>
  render(
    <MemoryRouter>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>
    </MemoryRouter>,
  );

describe('fix round 1: more Needs internet marks', () => {
  it('I-1: Duplicate in the task panel’s menu needs internet (its form reads the copy from the server)', async () => {
    installedOffline();
    const onDuplicate = vi.fn();
    render(<MoreActionsMenu onDuplicate={onDuplicate} />);
    await userEvent.click(screen.getByRole('button', { name: 'More actions' }));
    const item = within(screen.getByRole('menu')).getByRole('menuitem', { name: /Duplicate/ });
    expect(item).toHaveAttribute('aria-disabled', 'true');
    expect(item).toHaveTextContent('Needs internet');
    await userEvent.click(item);
    expect(onDuplicate).not.toHaveBeenCalled();
  });

  it('I-2: the meeting page’s Draft agenda, and (I-3) adding an agenda item', async () => {
    installedOffline();
    withQuery(
      <>
        <AgendaSection meetingId="m1" startAt="2026-10-26T06:00:00.000Z" endAt="2026-10-26T07:00:00.000Z" directory={[]} canEdit pollMs={false} draftFrom={{ title: 'Weekly site meeting', description: null, projectId: null, peopleIds: [] }} />
        <AgendaAddForm meetingId="m1" directory={[]} />
      </>,
    );
    expectNeedsInternet(await screen.findByRole('button', { name: 'Draft agenda' }));
    const add = screen.getAllByRole('button', { name: /^Add/ }).find((b) => b.getAttribute('type') === 'submit')!;
    expectNeedsInternet(add);
  });

  it('I-3: the Calendar’s planned time — Save and Remove need internet', () => {
    installedOffline();
    const block = { id: 'b1', taskId: 't1', taskKey: 'ACME-1', taskTitle: 'Pump check', projectId: 'p1', userId: 'u1', userName: 'Ada', plannedById: 'u1', plannedByName: 'Ada', startAt: '2026-12-11T05:00:00.000Z', endAt: '2026-12-11T06:00:00.000Z', mine: true, canChange: true } as CalBlock;
    const onRemove = vi.fn();
    render(<BlockDialog block={block} timeZone="UTC" onClose={vi.fn()} onMove={vi.fn()} onRemove={onRemove} onOpenTask={vi.fn()} />);
    expectNeedsInternet(screen.getByRole('button', { name: 'Save' }));
    expectNeedsInternet(screen.getByRole('button', { name: 'Remove' }));
  });

  it('M-6: the carried status has no extra wrapper online; offline it says Needs internet', () => {
    const item = { id: 'a1', description: 'Order seals', status: 'OPEN', dueDate: null, overdue: false, assigneeName: null, taskId: null, taskKey: null, meeting: { id: 'm0', title: 'Last week', startAt: '2026-12-04T06:00:00.000Z' } };
    const { unmount } = render(
      <MemoryRouter>
        <CarriedItems items={[item] as never} timeZone="UTC" onStatus={vi.fn()} />
      </MemoryRouter>,
    );
    expect(document.querySelector('[data-carried-offline]')).toBeNull();
    unmount();
    installedOffline();
    render(
      <MemoryRouter>
        <CarriedItems items={[item] as never} timeZone="UTC" onStatus={vi.fn()} />
      </MemoryRouter>,
    );
    expect(document.querySelector('[data-carried-offline]')).toHaveAttribute('title', 'Needs internet');
  });

  it('M-7: Edit categories stays available offline (the change is queued, as in the form)', () => {
    installedOffline();
    render(<CategoriesBox categories={[]} choices={[{ id: 'c1', name: 'Safety', color: '#8B1E1E' }] as never} requireCategory={false} onSave={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Edit categories' })).not.toHaveAttribute('aria-disabled');
  });
});

import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

const get = vi.fn();
const post = vi.fn();
vi.mock('../../api/client', () => ({ apiClient: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), postBlob: vi.fn() } }));

import ProjectAiCards from './ProjectAiCards';
import TeamUpdateCard from './TeamUpdateCard';

const wrap = (ui: ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);
const report = { headline: 'Northwind is on track: 40% done.', progress: '4 of 10 tasks done.', risks: [], late: [], nextSteps: ['NW-3 Fit doors — due 20 Jan'] };

beforeEach(() => {
  get.mockReset();
  post.mockReset();
});

describe('AI for projects on the Overview', () => {
  it('until the server says what the person may use, the older summary card shows', async () => {
    get.mockRejectedValue(new Error('offline'));
    wrap(<ProjectAiCards projectId="p1" projectName="Northwind" onOpenTask={() => {}} fallback={<p>Older summary</p>} />);
    expect(await screen.findByText('Older summary')).toBeTruthy();
  });

  it('a team member gets the Team update only', async () => {
    get.mockResolvedValue({ data: { status: true, warnings: false, workload: false, plan: false, ai: true } });
    wrap(<ProjectAiCards projectId="p1" projectName="Northwind" onOpenTask={() => {}} fallback={<p>Older summary</p>} />);
    expect(await screen.findByRole('heading', { name: 'Team update' })).toBeTruthy();
    expect(screen.queryByText('Early warnings')).toBeNull();
    expect(screen.queryByText('Plan with AI')).toBeNull();
  });

  it('Generate update: the plain version at once; with AI off the page says so', async () => {
    post.mockResolvedValue({ data: { report, text: 'Team update', lang: 'en', aiParts: 0, ai: 'off', jobId: null } });
    wrap(<TeamUpdateCard projectId="p1" />);
    expect(screen.getByText('For the team — not for clients')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: /Generate update/ }));
    expect(await screen.findByText(report.headline)).toBeTruthy();
    expect(screen.getByText(/AI is not set up/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Download PDF' })).toBeTruthy();
    expect(post).toHaveBeenCalledWith('/projects/p1/ai/status', {});
  });

  it('the AI’s wording replaces the plain one when its job is done', async () => {
    post.mockResolvedValue({ data: { report, text: 'plain', lang: 'en', aiParts: 0, ai: 'queued', jobId: 'j1' } });
    get.mockResolvedValue({ data: { id: 'j1', status: 'DONE', error: null, report: { ...report, headline: 'Northwind: 40% done, nothing late.' }, text: 'ai', aiParts: 3 } });
    wrap(<TeamUpdateCard projectId="p1" />);
    await userEvent.click(screen.getByRole('button', { name: /Generate update/ }));
    await waitFor(() => expect(screen.getByText('Northwind: 40% done, nothing late.')).toBeTruthy());
    expect(screen.getByText(/every number was checked/)).toBeTruthy();
  });
});

describe('Workload suggestions, a long “no room” list (speed, Dec 2026)', () => {
  it('names the first ten tasks nobody has room for, then “Show all” reads the rest', async () => {
    const { default: WorkloadCard } = await import('./WorkloadCard');
    const row = (i: number) => ({ taskId: `t${i}`, key: `ACME-${i}`, title: `Task ${i}`, from: 'Sam' });
    get.mockImplementation(async (url: string) => {
      const all = Array.from({ length: 25 }, (_, i) => row(i + 1));
      const first = /first=(\d+)/.exec(url);
      return { data: { overloaded: [], suggestions: [], noRoom: first ? all.slice(0, Number(first[1])) : all, noRoomTotal: 25, team: [], windowDays: 10 } };
    });
    wrap(<WorkloadCard projectId="p1" />);
    expect(await screen.findByText(/No one on the team has room for ACME-1, .*ACME-10 and 15 more\./)).toBeTruthy();
    expect(get).toHaveBeenCalledWith('/projects/p1/ai/workload?first=10');
    await userEvent.click(screen.getByRole('button', { name: 'Show all 25' }));
    expect(await screen.findByText(/ACME-25\./)).toBeTruthy();
  });
});

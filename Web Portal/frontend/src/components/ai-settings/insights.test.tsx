import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { AiConfig } from '../../api/ai';
import UsageSection from './UsageSection';
import FeedbackSection from './FeedbackSection';
import QualitySection from './QualitySection';
import { DefaultsSection } from './DefaultsSection';
import { aiApi } from '../../api/ai';
import { apiClient } from '../../api/client';

const model = (id: string, over = {}) => ({ id, providerId: 'p', modelKey: `${id}-key`, displayName: `Model ${id}`, capabilities: ['chat' as const], parameters: {}, concurrencyLimit: 4, enabled: true, available: true, createdAt: '', updatedAt: '', ...over });
const config = {
  providers: [{ id: 'p', name: 'Contoso AI', kind: 'custom', preset: 'custom', apiBaseUrl: 'https://ai.contoso.test/v1', enabled: true, createdAt: '', updatedAt: '', hasApiKey: true, apiKeyHint: null, lastSyncedAt: null, lastSyncError: null }],
  models: [model('a'), model('b'), model('c'), model('d'), model('off', { enabled: false })],
  defaults: { chat: 'a' }, automatic: { chat: 'a' }, jobs: { writing: 'b' },
} as unknown as AiConfig;

let replies: Record<string, unknown>;
let calls: Array<{ call: string; body?: unknown }>;
beforeEach(() => {
  replies = {};
  calls = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input).replace(/^.*\/api\/v1/, '');
    const call = `${init?.method ?? 'GET'} ${url}`;
    calls.push({ call, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return new Response(JSON.stringify({ data: replies[call] ?? replies[call.split('?')[0]!] ?? {} }), { status: 200, headers: { 'content-type': 'application/json' } });
  }));
});
afterEach(() => vi.unstubAllGlobals());
const show = (el: React.ReactElement) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{el}</QueryClientProvider>);

describe('AI Management: usage, feedback, quality check and a model for each job', () => {
  it('usage: totals, by feature and by model; another period is asked for', async () => {
    replies['GET /ai/usage'] = { from: '', to: '', rows: [{ feature: 'smart reply', model: 'a-key', calls: 8, failures: 2, slow: 1, averageMs: 2500 }] };
    show(<UsageSection config={config} />);
    const row = (await screen.findAllByRole('row')).find((r) => within(r).queryByText('Smart reply') && within(r).queryByText('8'))!;
    expect(row).toHaveTextContent('Model a');
    expect(row).toHaveTextContent('2 (25%)');
    expect(row).toHaveTextContent('2.5 s');
    fireEvent.click(screen.getByRole('button', { name: '7 days' }));
    await waitFor(() => expect(calls.map((c) => c.call)).toContain('GET /ai/usage?days=7'));
  });
  it('usage and feedback say so when there is nothing yet', async () => {
    replies['GET /ai/usage'] = { rows: [] };
    replies['GET /ai/feedback'] = { totals: [], reasons: [], rows: [] };
    show(<><UsageSection config={config} /><FeedbackSection config={config} /></>);
    expect(await screen.findByText('No AI requests in this period')).toBeInTheDocument();
    expect(await screen.findByText('No ratings in this period')).toBeInTheDocument();
  });
  it('feedback: how many were helpful, why not, and shared words only behind a click', async () => {
    replies['GET /ai/feedback'] = {
      totals: [{ feature: 'MICO AI', model: 'a-key', helpful: true, count: 3 }, { feature: 'MICO AI', model: 'a-key', helpful: false, count: 1 }],
      reasons: [{ reason: 'WRONG', count: 1 }],
      rows: [{ id: 'f1', feature: 'MICO AI', helpful: false, reason: 'WRONG', note: 'Two days off', model: 'a-key', shared: true, question: 'When?', answer: 'Then.', createdAt: '2026-12-24T08:00:00Z' }],
    };
    show(<FeedbackSection config={config} />);
    expect(await screen.findByText('Two days off')).toBeInTheDocument();
    expect(screen.getAllByText('75%')).toHaveLength(2);
    expect(screen.getByText('When?').closest('details')).not.toHaveAttribute('open');
  });
  it('quality check: the Chat model is ticked, three at most, and the result is compared question by question', async () => {
    const run = {
      id: 'r1', status: 'DONE', total: 4, done: 4, error: null, createdAt: '2026-12-24T08:00:00Z', finishedAt: null,
      models: [{ id: 'a', name: 'Model a', answered: 2, right: 1, wrong: 1, slow: 0, failed: 0, averageMs: 1000 }, { id: 'b', name: 'Model b', answered: 2, right: 2, wrong: 0, slow: 0, failed: 0, averageMs: 3000 }],
      questions: [{ id: 'q1', lang: 'en', kind: 'chat', text: 'Which tasks are overdue?' }, { id: 'q2', lang: 'ar', kind: 'chat', text: 'ما المهام المتأخرة؟' }],
      results: [
        { model: 'a', question: 'q1', mark: 'wrong', ms: 1000, answer: 'CWH-1', why: 'Missing: NOM-4.' }, { model: 'b', question: 'q1', mark: 'right', ms: 3000, answer: 'All', why: null },
        { model: 'a', question: 'q2', mark: 'right', ms: 1000, answer: 'x', why: null }, { model: 'b', question: 'q2', mark: 'right', ms: 3000, answer: 'x', why: null },
      ],
    };
    replies['GET /ai/quality/runs'] = { runs: [], questions: 30 };
    replies['POST /ai/quality/runs'] = run;
    replies['GET /ai/quality/runs/r1'] = run;
    show(<QualitySection config={config} />);
    expect(await screen.findByText('No quality check yet')).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: 'Model off' })).toBeNull();
    expect(screen.getByRole('checkbox', { name: 'Model a' })).toBeChecked();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Model b' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Model c' }));
    expect(screen.getByRole('checkbox', { name: 'Model d' })).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Model c' }));
    fireEvent.click(screen.getByRole('button', { name: 'Run the quality check' }));
    expect(await screen.findByText('Which tasks are overdue?')).toBeInTheDocument();
    expect(calls.find((c) => c.call === 'POST /ai/quality/runs')!.body).toEqual({ models: ['a', 'b'] });
    expect(screen.getByText('Missing: NOM-4.')).toBeInTheDocument();
    expect(screen.queryByText('ما المهام المتأخرة؟')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    expect(screen.getByText('ما المهام المتأخرة؟')).toBeInTheDocument();
  });
  it('a model for each job: the Chat model unless one is chosen', async () => {
    const apply = vi.fn();
    replies['PUT /ai/jobs/quick'] = config;
    show(<DefaultsSection config={config} apply={apply} api={aiApi(apiClient)} />);
    expect(screen.getByLabelText('Minutes and reports')).toHaveValue('b');
    expect(screen.getByLabelText('Short, quick answers')).toHaveValue('');
    fireEvent.change(screen.getByLabelText('Short, quick answers'), { target: { value: 'c' } });
    await waitFor(() => expect(apply).toHaveBeenCalled());
    expect(calls).toContainEqual({ call: 'PUT /ai/jobs/quick', body: { modelId: 'c' } });
  });
});

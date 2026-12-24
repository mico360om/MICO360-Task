import { describe, it, expect } from 'vitest';
import type { AiConfig, AiModel, RedactedProvider } from '../../api/ai';
import { AI_TABS, aiProblems, featureCounts, providerState, tabHash, tabOfHash } from './overview';
import { linesOf } from './UsageSection';
import { whyText } from './QualitySection';

const provider = (over: Partial<RedactedProvider> = {}): RedactedProvider => ({
  id: 'p1', name: 'Contoso AI', kind: 'custom', preset: 'custom', apiBaseUrl: 'https://ai.contoso.test/v1', enabled: true,
  createdAt: '', updatedAt: '', hasApiKey: true, apiKeyHint: '…1234', lastSyncedAt: '2026-12-21T05:00:00Z', lastSyncError: null, ...over,
});
const model = (over: Partial<AiModel> = {}): AiModel => ({
  id: 'm1', providerId: 'p1', modelKey: 'c-large', displayName: 'Contoso Large', capabilities: ['chat'], parameters: {}, concurrencyLimit: 4,
  enabled: true, available: true, createdAt: '', updatedAt: '', ...over,
});
const config = (over: Partial<AiConfig> = {}): AiConfig => ({
  providers: [provider()], models: [model()], defaults: {}, automatic: { chat: 'm1' }, ...over,
});

describe('providerState', () => {
  it('is worked out from what the config says', () => {
    expect(providerState(provider())).toBe('ok');
    expect(providerState(provider({ enabled: false, lastSyncError: 'x' }))).toBe('off');
    expect(providerState(provider({ lastSyncError: 'Could not reach it.' }))).toBe('problem');
    expect(providerState(provider({ preset: 'openai', hasApiKey: false }))).toBe('problem');
    expect(providerState(provider({ preset: 'ollama', hasApiKey: false }))).toBe('ok');
    expect(providerState(provider({ lastSyncedAt: null }))).toBe('new');
  });
});

describe('aiProblems', () => {
  it('nothing to do: nothing said', () => expect(aiProblems(config())).toEqual([]));
  it('no provider: only that, whatever else is missing', () => {
    expect(aiProblems(config({ providers: [], models: [], automatic: {} })).map((p) => p.id)).toEqual(['no-provider']);
  });
  it('every provider switched off: only that', () => {
    expect(aiProblems(config({ providers: [provider({ enabled: false })], automatic: { chat: null } })).map((p) => p.id)).toEqual(['all-off']);
  });
  it('no chat model ready', () => {
    const [p] = aiProblems(config({ models: [model({ enabled: false })], automatic: { chat: null } }));
    expect(p).toMatchObject({ id: 'no-chat', tab: 'models' });
  });
  it('a failing provider, by name, with the way to its card', () => {
    const [p] = aiProblems(config({ providers: [provider({ lastSyncError: 'Timed out' })] }));
    expect(p).toMatchObject({ id: 'provider-p1', tab: 'providers', anchor: 'ai-provider-p1' });
    expect(p!.text).toContain('Contoso AI');
  });
  it('a switched-off provider that failed is not a problem while another works', () => {
    expect(aiProblems(config({ providers: [provider(), provider({ id: 'p2', enabled: false, lastSyncError: 'x' })] }))).toEqual([]);
  });
  it('a chosen default that can’t be used', () => {
    const c = config({ models: [model(), model({ id: 'm2', displayName: 'Contoso Old', available: false })], defaults: { chat: 'm2' } });
    expect(aiProblems(c)).toEqual([expect.objectContaining({ id: 'default-chat', tab: 'defaults', text: expect.stringContaining('Contoso Old') })]);
  });
});

describe('tabOfHash', () => {
  it('every anchor, old and new, lands on its part', () => {
    expect(tabOfHash('')).toBe('providers');
    expect(tabOfHash('#ai-features')).toBe('features');
    expect(tabOfHash('#ai-features-projects-h')).toBe('features');
    expect(tabOfHash('#ai-models-h')).toBe('models');
    expect(tabOfHash('#ai-default-chat')).toBe('defaults');
    expect(tabOfHash('#ai-provider-p1')).toBe('providers');
    expect(tabOfHash('#something-else')).toBe('providers');
  });
});

describe('featureCounts', () => {
  it('counts the switches as saved, else as they are by default, the three for meetings included', () => {
    expect(featureCounts([])).toMatchObject({ on: 13, total: 15 });
    const some = featureCounts([
      { key: 'aiFeatures.smartReply', value: false },
      { key: 'rooms.insightsEmail', value: true },
      { key: 'meetings.ai', value: { actionItems: false } },
    ] as never);
    expect(some.on).toBe(12);
    expect(some.groups).toMatchObject({ daily: { on: 3, total: 4 }, rooms: { on: 1, total: 1 }, meetings: { on: 2, total: 3 } });
  });
});

describe('the new parts', () => {
  it('every part opens from its own address', () => {
    for (const x of AI_TABS) expect(tabOfHash(tabHash(x))).toBe(x);
    expect(tabOfHash('#ai-default-job-quick')).toBe('defaults');
  });
  it('usage is added up by feature and by model, the average weighted by requests', () => {
    const rows = [
      { feature: 'smart reply', model: 'c-large', calls: 3, failures: 1, slow: 0, averageMs: 1000 },
      { feature: 'smart reply', model: 'other', calls: 1, failures: 0, slow: 1, averageMs: 5000 },
      { feature: 'Final MOM', model: 'c-large', calls: 9, failures: 0, slow: 0, averageMs: 100 },
    ];
    expect(linesOf(rows, 'feature', config())).toMatchObject([{ name: 'Final minutes', calls: 9 }, { name: 'Smart reply', calls: 4, failures: 1, slow: 1, averageMs: 2000, sub: 'Contoso Large · other' }]);
    expect(linesOf(rows, 'model', config())).toMatchObject([{ name: 'Contoso Large', calls: 12 }, { name: 'other', calls: 1 }]);
  });
  it('why an answer is wrong keeps its words', () => {
    for (const w of ['Missing: NOM-4, CWH-1.', 'It should not have: CWH-2.', 'The due date should be 2026-03-20, not empty.', 'It answered in the wrong language.']) expect(whyText(w)).toBe(w);
    expect(whyText('The priority should be High, not LOW.')).toBe('The priority should be High, not Low.');
  });
});

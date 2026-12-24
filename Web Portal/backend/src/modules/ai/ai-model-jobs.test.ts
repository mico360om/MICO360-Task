import { describe, it, expect } from 'vitest';
import { emptyConfig, removeModel, removeProvider, updateModel, type AiConfig } from './ai-config';
import { FEATURE_JOBS, modelForFeature, setJobModel } from './ai-model-jobs';
import { createAiFeatureService } from './ai-feature-service';
import { createMemoryAiConfigRepository } from './ai-config-repository';

const model = (id: string, extra = {}) => ({ id, providerId: 'p', modelKey: `${id}-key`, displayName: id, capabilities: ['chat' as const], parameters: {}, concurrencyLimit: 4, enabled: true, available: true, createdAt: '', updatedAt: '', ...extra });
const config = (): AiConfig => ({
  ...emptyConfig(),
  providers: [{ id: 'p', name: 'P', kind: 'openai', apiBaseUrl: 'https://api.openai.com/v1', apiKey: 'k', enabled: true, createdAt: '', updatedAt: '' }],
  models: [model('main'), model('fast'), model('strong'), model('eyes', { capabilities: ['vision'] })],
  defaults: { chat: 'main' },
});

describe('a model for each job', () => {
  it('uses the Chat model until one is chosen, then that model for the job’s features only', () => {
    let c = config();
    for (const f of Object.keys(FEATURE_JOBS)) expect(modelForFeature(c, f)?.id).toBe('main');
    c = setJobModel(setJobModel(c, 'quick', 'fast'), 'writing', 'strong');
    expect(modelForFeature(c, 'smart reply')?.id).toBe('fast');
    expect(modelForFeature(c, 'Final MOM')?.id).toBe('strong');
    expect(modelForFeature(c, 'MICO AI')?.id).toBe('main');
    expect(modelForFeature(c, 'Read files')?.id).toBe('main');
    expect(modelForFeature(c, 'something new')?.id).toBe('main');
    expect(modelForFeature(setJobModel(c, 'quick', null), 'smart reply')?.id).toBe('main');
  });

  it('goes back to the Chat model when the job’s model is off, gone or not available', () => {
    const c = setJobModel(config(), 'quick', 'fast');
    expect(updateModel(c, 'fast', { enabled: false }, '').jobs?.quick).toBeNull();
    expect(removeModel(c, 'fast').jobs?.quick).toBeNull();
    expect(removeProvider(c, 'p').jobs?.quick).toBeNull();
    const away = { ...c, models: c.models.map((m) => (m.id === 'fast' ? { ...m, available: false } : m)) };
    expect(modelForFeature(away, 'Translate')?.id).toBe('main');
    expect(away.jobs?.quick).toBe('fast'); // still chosen for when it is back
  });

  it('refuses a model that can’t chat, is off or doesn’t exist', () => {
    expect(() => setJobModel(config(), 'quick', 'eyes')).toThrow('does not support chat');
    expect(() => setJobModel(updateModel(config(), 'fast', { enabled: false }, ''), 'quick', 'fast')).toThrow('Switch that model on');
    expect(() => setJobModel(config(), 'quick', 'nope')).toThrow('not found');
  });

  it('calls the job’s model and counts each call by feature and model, failures too, and never fails because of counting', async () => {
    const asked: string[] = [];
    const counted: unknown[] = [];
    let status = 200;
    const svc = createAiFeatureService({
      repo: createMemoryAiConfigRepository(setJobModel(config(), 'quick', 'fast')),
      fetchImpl: (async (_u: string, init?: RequestInit) => {
        asked.push((JSON.parse(String(init!.body)) as { model: string }).model);
        return new Response(status === 200 ? JSON.stringify({ choices: [{ message: { content: '{"priority":"HIGH","reason":"r"}' } }] }) : '{}', { status });
      }) as unknown as typeof fetch,
      featureUsage: {
        record: async (f) => {
          counted.push({ ...f, ms: typeof f.ms });
          throw new Error('the database is away');
        },
      },
    });
    await svc.suggestPriority({ title: 'x' });
    expect(asked).toEqual(['fast-key']);
    status = 400;
    await expect(svc.suggestPriority({ title: 'x' })).rejects.toThrow();
    expect(counted).toEqual([
      { feature: 'suggest priority', model: 'fast-key', ms: 'number', ok: true },
      { feature: 'suggest priority', model: 'fast-key', ms: 'number', ok: false },
    ]);
    await expect(svc.modelName('Final MOM')).resolves.toBe('main-key');
  });
});

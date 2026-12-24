import { randomUUID } from 'node:crypto';
import { NotFoundError, ValidationError } from '../../lib/http-errors';
import type { AuditService } from '../audit/audit-service';
import type { AiConfigRepository } from './ai-config-repository';
import { fetchProviderModels, ProviderHttpError } from './ai-provider-sync';
import { complete, COMPLETION_TIMEOUT_MS, ProviderRefusedError, type ProviderCallInfo } from './ai-completion';
import { createSafeFetch, isMico360Provider } from './ai-network';
import { keyStatus, platformFleet, platformVersion } from './mico360-native';
import type { RemoteModel } from './ai-model-catalog';
import * as ops from './ai-config';
import { setJobModel, type ModelJob } from './ai-model-jobs';
import type {
  AiCapability,
  AiConfig,
  AiProvider,
  Meta,
  ModelInput,
  ModelPatch,
  ProviderInput,
  ProviderPatch,
  RedactedConfig,
} from './ai-config';

export interface AiActor {
  userId?: string | null;
  ip?: string | null;
}

export interface AiConfigServiceDeps {
  repo: AiConfigRepository;
  audit: AuditService;
  genId?: () => string;
  now?: () => string;
  fetchImpl?: typeof fetch;
  /** Allow provider URLs on private / internal hosts (e.g. a local Ollama). Default false. */
  allowPrivateHosts?: boolean;
}

/** How old a provider's model list may get before the regular refresh loads it again. */
export const MODEL_LIST_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** MICO360 AI answered an empty model list (its guide, §9: busy or draining nodes' models are left out). */
const MICO360_EMPTY_LIST = 'MICO360 AI listed no models right now — its AI nodes may be busy or offline. Any models already here stay as they were; the list is loaded again within the hour (or press Refresh models).';
/** …so it is loaded again at the next hourly check, not a day later (review minor 6). */
const EMPTY_LIST_RETRY_MS = 60 * 60 * 1000;

/** The outcome of asking a provider for its models (MICO360 AI: and its platform's facts). */
type Listing = ({ ok: true; models: RemoteModel[] } | { ok: false; error: ValidationError; keyRefused: boolean }) & { facts?: ops.PlatformFacts };

/**
 * The outcome of a model test: it answered (and how fast), or why not. MICO360 AI (b5): the model that
 * answered, and the platform's words when another model stood in.
 */
export type ModelTestResult = { ok: true; ms: number; reply: string; model?: string | null; substituted?: string | null } | { ok: false; message: string };

/**
 * AI Management service (admin). Persists the AI config, applies every change
 * dynamically (read from the store per request — no restart), keeps API keys
 * out of responses, and writes an audit entry for every mutation. Every change is an
 * atomic read-modify-write, so concurrent admin edits don't overwrite each other.
 * A provider's model list loads when it is connected or its key or address changes, and
 * again once a day (refreshDueProviders), so nobody has to type model names.
 */
export function createAiConfigService({
  repo,
  audit,
  genId = () => randomUUID(),
  now = () => new Date().toISOString(),
  fetchImpl,
  allowPrivateHosts = false,
}: AiConfigServiceDeps) {
  const meta = () => ({ id: genId(), now: now() });
  const policy = { allowPrivateHosts };
  const providerFetch = fetchImpl ?? createSafeFetch({ allowPrivateHosts });

  async function log(actor: AiActor | undefined, action: string, entityId: string | null, newValue?: unknown) {
    await audit.record({
      userId: actor?.userId ?? null,
      action,
      module: 'ai',
      entityId,
      newValue,
      ip: actor?.ip ?? null,
    });
  }

  /** Apply `change` atomically; it returns the next config plus anything the caller needs. */
  async function mutate<T>(change: (config: AiConfig) => { config: AiConfig; result: T }): Promise<{ config: AiConfig; result: T }> {
    let result!: T;
    const config = await repo.update((current) => {
      const out = change(current);
      result = out.result;
      return out.config;
    });
    return { config, result };
  }

  /** Ask a provider for its models. Network and provider problems become a failed listing, not an error. */
  async function listModels(provider: Pick<AiProvider, 'kind' | 'apiBaseUrl' | 'apiKey' | 'preset'>): Promise<Listing> {
    try {
      const models = await fetchProviderModels(provider, providerFetch, { allowPrivateHosts });
      // MICO360 AI lists no models while none of its AI nodes accepts work (busy, draining, offline):
      // that says nothing about which models it has, so every model stays as it was.
      if (isMico360Provider(provider) && models.length === 0) return { ok: false, error: new ValidationError(MICO360_EMPTY_LIST), keyRefused: false };
      return { ok: true, models };
    } catch (err) {
      if (!(err instanceof ValidationError)) throw err;
      return { ok: false, error: err, keyRefused: err instanceof ProviderHttpError && (err.providerStatus === 401 || err.providerStatus === 403) };
    }
  }
  /**
   * MICO360 AI's facts about itself, read beside its models (b7, b11, b12): the server's version (the
   * keyless GET /api/status), what the fleet can do (GET /api/v1/models) and the key's concurrency
   * (GET /api/v1/status). Each is best effort: one that can't be read keeps the last one known.
   */
  async function readFacts(provider: Pick<AiProvider, 'apiBaseUrl' | 'apiKey' | 'preset'>): Promise<ops.PlatformFacts> {
    const opts = { fetchImpl: providerFetch, allowPrivateHosts };
    const [v, fleet, key] = await Promise.all([platformVersion(provider, opts), platformFleet(provider, opts), keyStatus(provider, opts)]);
    return { version: v?.version ?? null, commit: v?.commit ?? null, capabilities: fleet?.capabilities ?? null, concurrencyLimit: key?.limit ?? null };
  }
  /**
   * The models, then — once the platform answered the list (even an empty one) — its facts. Review minor 5:
   * never beside a refused key: 20 wrong keys a minute from one address block every key from it.
   */
  async function list(provider: Pick<AiProvider, 'kind' | 'apiBaseUrl' | 'apiKey' | 'preset'>): Promise<Listing> {
    const listing = await listModels(provider);
    if (!isMico360Provider(provider)) return listing;
    const answered = listing.ok || listing.error.message === MICO360_EMPTY_LIST;
    return answered ? { ...listing, facts: await readFacts(provider) } : listing;
  }
  function applyListing(config: AiConfig, providerId: string, listing: Listing, m: Meta): AiConfig {
    const next = listing.ok ? ops.applySync(config, providerId, listing.models, m) : ops.recordSyncFailure(config, providerId, listing.error.message, m.now);
    return listing.facts ? ops.applyPlatform(next, providerId, listing.facts, m.now) : next;
  }

  // Reads
  async function getConfig(): Promise<RedactedConfig> {
    return ops.redactConfig(await repo.load());
  }
  /** Consumer view — only enabled + available models (disabled/unavailable hidden). */
  async function getUsableModels(capability?: string) {
    return ops.usableModels(await repo.load(), capability);
  }

  // Providers
  /**
   * Connect a provider and load its models. A key the provider refuses is not saved; a list that
   * can't be loaded for another reason (the service is down, no model list) is noted on the
   * provider, which is saved so models can still be added by name.
   */
  async function addProvider(input: ProviderInput, actor?: AiActor) {
    const m = meta();
    const draft = ops.addProvider(ops.emptyConfig(), input, m, policy).provider; // checks the input first
    const listing = await list(draft);
    if (!listing.ok && listing.keyRefused) throw listing.error;
    const { config, result: provider } = await mutate((c) => {
      const out = ops.addProvider(c, input, m, policy);
      return { config: applyListing(out.config, out.provider.id, listing, m), result: out.provider };
    });
    await log(actor, 'ai.provider.create', provider.id, {
      name: provider.name,
      kind: provider.kind,
      preset: provider.preset,
      apiBaseUrl: provider.apiBaseUrl,
      models: listing.ok ? listing.models.length : null,
    });
    return ops.redactConfig(config);
  }
  /** Change a provider. A new key or address loads the models again, and a refused key is not saved. */
  async function updateProvider(id: string, patch: ProviderPatch, actor?: AiActor) {
    let listing: Listing | null = null;
    if (patch.apiKey || patch.apiBaseUrl !== undefined) {
      const candidate = ops.updateProvider(await repo.load(), id, patch, now(), policy).providers.find((p) => p.id === id)!;
      listing = await list(candidate);
      if (!listing.ok && listing.keyRefused) throw listing.error;
    }
    const m = listing ? meta() : null;
    const { config } = await mutate((c) => {
      const next = ops.updateProvider(c, id, patch, now(), policy);
      return { config: listing && m ? applyListing(next, id, listing, m) : next, result: null };
    });
    await log(actor, 'ai.provider.update', id, { ...patch, apiKey: patch.apiKey ? '***' : undefined });
    return ops.redactConfig(config);
  }
  async function removeProvider(id: string, actor?: AiActor) {
    const { config } = await mutate((c) => ({ config: ops.removeProvider(c, id), result: null }));
    await log(actor, 'ai.provider.delete', id);
    return ops.redactConfig(config);
  }

  // Models
  async function addModel(input: ModelInput, actor?: AiActor) {
    const { config, result: model } = await mutate((c) => {
      const out = ops.addModel(c, input, meta());
      return { config: out.config, result: out.model };
    });
    await log(actor, 'ai.model.create', model.id, { modelKey: model.modelKey, capabilities: model.capabilities });
    return ops.redactConfig(config);
  }
  async function updateModel(id: string, patch: ModelPatch, actor?: AiActor) {
    const { config } = await mutate((c) => ({ config: ops.updateModel(c, id, patch, now()), result: null }));
    await log(actor, 'ai.model.update', id, patch);
    return ops.redactConfig(config);
  }
  async function setModelEnabled(id: string, enabled: boolean, actor?: AiActor) {
    const { config } = await mutate((c) => ({ config: ops.updateModel(c, id, { enabled }, now()), result: null }));
    await log(actor, enabled ? 'ai.model.enable' : 'ai.model.disable', id);
    return ops.redactConfig(config);
  }
  async function removeModel(id: string, actor?: AiActor) {
    const { config } = await mutate((c) => ({ config: ops.removeModel(c, id), result: null }));
    await log(actor, 'ai.model.delete', id);
    return ops.redactConfig(config);
  }

  /** Send a model a tiny prompt, so an admin can see it works before people use it (switched on or not). */
  async function testModel(id: string): Promise<ModelTestResult> {
    const config = await repo.load();
    const model = config.models.find((m) => m.id === id);
    if (!model) throw new NotFoundError('AI model not found.');
    if (!model.capabilities.includes('chat')) throw new ValidationError('Only chat models can be tested here.');
    const provider = config.providers.find((p) => p.id === model.providerId);
    if (!provider) throw new NotFoundError('AI provider not found.');
    const started = Date.now();
    let info: ProviderCallInfo | null = null;
    try {
      const reply = await complete(
        { provider, modelKey: model.modelKey, parameters: model.parameters },
        { system: 'Reply with the single word OK.', prompt: 'Are you there?', maxTokens: 16 },
        providerFetch,
        { timeoutMs: COMPLETION_TIMEOUT_MS, allowPrivateHosts, observe: (i) => (info = i) },
      );
      const result: ModelTestResult = { ok: true, ms: Date.now() - started, reply: reply.slice(0, 80) };
      const seen = info as ProviderCallInfo | null;
      if (!seen) return result;
      // b5 (MICO360 AI): which model answered; a stand-in is logged on the provider too.
      if (seen.substituted && seen.model && seen.model !== model.modelKey) {
        const sub = { asked: model.modelKey, answered: seen.model };
        await mutate((c) => ({ config: ops.recordSubstitution(c, provider.id, sub, now()), result: null })).catch(() => undefined);
      }
      return { ...result, model: seen.model ?? model.modelKey, substituted: seen.substituted };
    } catch (err) {
      if (err instanceof ProviderRefusedError) return { ok: false, message: `HTTP ${err.providerStatus}${err.detail ? `: ${err.detail}` : ''}` };
      if (err instanceof ValidationError) return { ok: false, message: err.message };
      throw err;
    }
  }

  // Defaults
  async function setDefault(capability: string, modelId: string | null, actor?: AiActor) {
    const { config } = await mutate((c) => ({ config: ops.setDefault(c, capability, modelId, now()), result: null }));
    await log(actor, 'ai.default.set', capability, { capability, modelId });
    return ops.redactConfig(config);
  }

  /** 24 Dec 2026: the model of a job (short replies, writing, MICO AI); null: the same as Chat. */
  async function setJob(job: ModelJob, modelId: string | null, actor?: AiActor) {
    const { config } = await mutate((c) => ({ config: setJobModel(c, job, modelId), result: null }));
    await log(actor, 'ai.job.set', job, { job, modelId });
    return ops.redactConfig(config);
  }

  // Sync / auto-detect
  /** Load a provider's models again. A failure is noted on the provider and reported. */
  async function syncProvider(id: string, actor?: AiActor) {
    const provider = (await repo.load()).providers.find((p) => p.id === id);
    if (!provider) throw new NotFoundError('AI provider not found.');
    // The network call happens outside the update: the result is applied to the LATEST config,
    // so edits made while the provider was answering aren't lost.
    const listing = await list(provider);
    const m = meta();
    const { config, result: before } = await mutate((c) => ({
      config: applyListing(c, id, listing, m),
      result: c.models.filter((x) => x.providerId === id).length,
    }));
    if (!listing.ok) {
      await log(actor, 'ai.provider.sync', id, { error: listing.error.message });
      throw listing.error;
    }
    const after = config.models.filter((x) => x.providerId === id).length;
    const result = { detected: listing.models.length, added: after - before };
    await log(actor, 'ai.provider.sync', id, result);
    return { ...result, config: ops.redactConfig(config) };
  }

  /**
   * Reload the model list of every switched-on provider not checked in the last day (the regular job);
   * MICO360 AI's after an hour when it last listed no models (its nodes were busy).
   */
  async function refreshDueProviders(): Promise<{ refreshed: number; failed: number }> {
    const at = Date.parse(now());
    const due = (await repo.load()).providers.filter((p) => {
      if (!p.enabled) return false;
      if (!p.lastSyncAttemptAt) return true;
      const age = at - Date.parse(p.lastSyncAttemptAt);
      return age >= MODEL_LIST_MAX_AGE_MS || (p.lastSyncError === MICO360_EMPTY_LIST && age >= EMPTY_LIST_RETRY_MS);
    });
    let refreshed = 0;
    let failed = 0;
    for (const p of due) {
      try {
        await syncProvider(p.id);
        refreshed++;
      } catch {
        failed++; // noted on the provider; the others still run
      }
    }
    return { refreshed, failed };
  }

  return {
    getConfig,
    getUsableModels,
    addProvider,
    updateProvider,
    removeProvider,
    addModel,
    updateModel,
    setModelEnabled,
    removeModel,
    testModel,
    setDefault,
    setJob,
    syncProvider,
    refreshDueProviders,
  };
}

export type AiConfigService = ReturnType<typeof createAiConfigService>;
export type { AiCapability };

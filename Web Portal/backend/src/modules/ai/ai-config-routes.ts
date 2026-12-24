import { z } from 'zod';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AuthGuard } from '../auth/auth-guard';
import type { AiConfigService } from './ai-config-service';
import { saidLang } from '../../lib/request-lang';
import { translateText } from '../../lib/server-i18n';
import { MODEL_JOBS } from './ai-model-jobs';
import { AI_CAPABILITIES, PROVIDER_KINDS, PROVIDER_PRESETS } from './ai-config';

export interface AiRouteDeps {
  aiConfigService: AiConfigService;
  guard: AuthGuard;
}

const capability = z.enum(AI_CAPABILITIES);
const providerName = z.string().min(1).max(100);
const baseUrl = z.string().min(1).max(500);
const apiKey = z.string().max(1000);
const providerCreate = z.object({
  name: providerName,
  kind: z.enum(PROVIDER_KINDS),
  preset: z.enum(PROVIDER_PRESETS).optional(),
  apiBaseUrl: baseUrl,
  apiKey: apiKey.optional(),
  enabled: z.boolean().optional(),
});
const providerUpdate = z.object({
  name: providerName.optional(),
  apiBaseUrl: baseUrl.optional(),
  apiKey: apiKey.optional(),
  enabled: z.boolean().optional(),
});
const parameters = z.record(z.string(), z.unknown()).refine((p) => Object.keys(p).length <= 20, 'Too many parameters.');
const modelCreate = z.object({
  providerId: z.string().min(1).max(100),
  modelKey: z.string().min(1).max(200),
  displayName: z.string().max(200).optional(),
  capabilities: z.array(capability).min(1),
  parameters: parameters.optional(),
  concurrencyLimit: z.number().optional(),
  enabled: z.boolean().optional(),
});
const modelUpdate = z.object({
  displayName: z.string().max(200).optional(),
  capabilities: z.array(capability).min(1).optional(),
  parameters: parameters.optional(),
  concurrencyLimit: z.number().optional(),
  enabled: z.boolean().optional(),
});
const defaultBody = z.object({ modelId: z.string().max(100).nullable() });

function actorOf(req: FastifyRequest) {
  return { userId: req.user?.id ?? null, ip: req.ip ?? null };
}

type Config = Awaited<ReturnType<AiConfigService['getConfig']>>;
/** The settings as this page shows them: why a provider's models couldn't be loaded, in the page's language. */
function shown(req: FastifyRequest, config: Config): Config {
  const lang = saidLang(req);
  if (!lang || lang === 'en') return config;
  return { ...config, providers: config.providers.map((p) => (p.lastSyncError ? { ...p, lastSyncError: translateText(p.lastSyncError, lang) } : p)) };
}

export async function registerAiRoutes(app: FastifyInstance, deps: AiRouteDeps): Promise<void> {
  const { aiConfigService: svc, guard } = deps;
  const admin = { preHandler: guard.requireRoles('ADMIN') };

  // ── Admin: full config (keys redacted) ──────────────────────────────────────
  app.get('/ai/config', admin, async (req) => ({ data: shown(req, await svc.getConfig()) }));

  // ── Admin: providers ────────────────────────────────────────────────────────
  app.post('/ai/providers', admin, async (req) => ({ data: shown(req, await svc.addProvider(providerCreate.parse(req.body), actorOf(req))) }));
  app.put('/ai/providers/:id', admin, async (req) => {
    const { id } = req.params as { id: string };
    return { data: shown(req, await svc.updateProvider(id, providerUpdate.parse(req.body), actorOf(req))) };
  });
  app.delete('/ai/providers/:id', admin, async (req) => {
    const { id } = req.params as { id: string };
    return { data: shown(req, await svc.removeProvider(id, actorOf(req))) };
  });
  app.post('/ai/providers/:id/sync', admin, async (req) => {
    const { id } = req.params as { id: string };
    const done = await svc.syncProvider(id, actorOf(req));
    return { data: { ...done, config: shown(req, done.config) } };
  });

  // ── Admin: models ───────────────────────────────────────────────────────────
  app.post('/ai/models', admin, async (req) => ({ data: shown(req, await svc.addModel(modelCreate.parse(req.body), actorOf(req))) }));
  app.put('/ai/models/:id', admin, async (req) => {
    const { id } = req.params as { id: string };
    return { data: shown(req, await svc.updateModel(id, modelUpdate.parse(req.body), actorOf(req))) };
  });
  app.patch('/ai/models/:id/enabled', admin, async (req) => {
    const { id } = req.params as { id: string };
    const { enabled } = z.object({ enabled: z.boolean() }).parse(req.body);
    return { data: shown(req, await svc.setModelEnabled(id, enabled, actorOf(req))) };
  });
  app.delete('/ai/models/:id', admin, async (req) => {
    const { id } = req.params as { id: string };
    return { data: shown(req, await svc.removeModel(id, actorOf(req))) };
  });
  // Send the model a tiny prompt: { ok, ms, reply } or { ok: false, message } with the provider's reason.
  app.post('/ai/models/:id/test', admin, async (req) => {
    const { id } = req.params as { id: string };
    const result = await svc.testModel(id);
    return { data: result.ok ? result : { ...result, message: translateText(result.message, saidLang(req)) } };
  });

  // ── Admin: defaults per capability ──────────────────────────────────────────
  app.put('/ai/defaults/:capability', admin, async (req) => {
    const cap = capability.parse((req.params as { capability: string }).capability);
    const { modelId } = defaultBody.parse(req.body);
    return { data: shown(req, await svc.setDefault(cap, modelId, actorOf(req))) };
  });

  // 24 Dec 2026: a model for each job (null: the same as Chat).
  app.put('/ai/jobs/:job', admin, async (req) => {
    const job = z.enum(MODEL_JOBS).parse((req.params as { job: string }).job);
    const { modelId } = defaultBody.parse(req.body);
    return { data: shown(req, await svc.setJob(job, modelId, actorOf(req))) };
  });

  // ── Consumer: usable models only (disabled/unavailable are hidden) ──────────
  app.get('/ai/models', { preHandler: guard.authenticate }, async (req) => {
    const cap = (req.query as { capability?: string }).capability;
    return { data: await svc.getUsableModels(cap) };
  });
}

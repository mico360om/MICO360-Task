import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AuthGuard } from '../auth/auth-guard';
import type { WebPushService } from './web-push-service';

export interface WebPushRouteDeps {
  webPush: WebPushService;
  guard: AuthGuard;
}

const endpoint = z.string().trim().url().max(2048);
const subscribeSchema = z.object({
  endpoint,
  keys: z.object({ p256dh: z.string().trim().min(1).max(255), auth: z.string().trim().min(1).max(64) }),
});
const removeSchema = z.object({ endpoint });

/**
 * 1.28 Settings → Notifications → "Phone notices on this device" (and the installed app's banner): the
 * server's public VAPID key, and saving or removing this browser's subscription. The endpoint travels in
 * the body (never in an address a log could keep).
 */
export async function registerWebPushRoutes(app: FastifyInstance, deps: WebPushRouteDeps): Promise<void> {
  const { webPush, guard } = deps;

  app.get('/web-push/key', { preHandler: guard.authenticate }, async () => ({ data: { publicKey: await webPush.publicKey() } }));

  app.post('/web-push/subscriptions', { preHandler: guard.authenticate }, async (req, reply) => {
    const subscription = subscribeSchema.parse(req.body);
    const ua = req.headers['user-agent'];
    await webPush.subscribe({ userId: req.user!.id, familyId: req.user!.sid ?? null, userAgent: typeof ua === 'string' ? ua : null, subscription });
    return reply.status(201).send({ data: { ok: true } });
  });

  app.post('/web-push/subscriptions/remove', { preHandler: guard.authenticate }, async (req) => {
    const { endpoint: e } = removeSchema.parse(req.body);
    await webPush.unsubscribe(req.user!.id, e);
    return { data: { ok: true } };
  });
}

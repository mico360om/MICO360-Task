import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AuthGuard } from '../auth/auth-guard';
import type { DeviceService } from './device-service';

export interface DeviceRouteDeps {
  devices: DeviceService;
  guard: AuthGuard;
}

const idParam = z.object({ id: z.string().trim().min(1).max(191) });
const adminParams = z.object({ id: z.string().trim().min(1).max(191), deviceId: z.string().trim().min(1).max(191) });

/**
 * 1.28 Your devices: Settings → Security (the person's own) and User Management → person → Devices
 * (administrators). Signing out is immediate and audit-logged (device-service).
 */
export async function registerDeviceRoutes(app: FastifyInstance, deps: DeviceRouteDeps): Promise<void> {
  const { devices, guard } = deps;
  const actorOf = (req: FastifyRequest) => ({ id: req.user!.id, ip: req.ip ?? null, ...(req.user!.sid ? { currentSid: req.user!.sid } : {}) });
  const adminOnly = { preHandler: guard.requireRoles('ADMIN') };

  app.get('/users/me/devices', { preHandler: guard.authenticate }, async (req) => ({ data: await devices.list(req.user!.id, req.user!.sid) }));

  app.post('/users/me/devices/:id/sign-out', { preHandler: guard.authenticate }, async (req) => {
    const { id } = idParam.parse(req.params);
    await devices.signOut({ userId: req.user!.id, deviceId: id, actor: actorOf(req) });
    return { data: { ok: true } };
  });

  app.post('/users/me/devices/sign-out-others', { preHandler: guard.authenticate }, async (req) => ({
    data: await devices.signOutOthers({ userId: req.user!.id, actor: actorOf(req) }),
  }));

  app.get('/users/:id/devices', adminOnly, async (req) => {
    const { id } = idParam.parse(req.params);
    // An administrator looking at their own account here: their current sign-in is marked too.
    return { data: await devices.list(id, id === req.user!.id ? req.user!.sid : undefined) };
  });

  app.post('/users/:id/devices/:deviceId/sign-out', adminOnly, async (req) => {
    const { id, deviceId } = adminParams.parse(req.params);
    await devices.signOut({ userId: id, deviceId, actor: actorOf(req) });
    return { data: { ok: true } };
  });

  app.post('/users/:id/devices/sign-out-all', adminOnly, async (req) => {
    const { id } = idParam.parse(req.params);
    return { data: await devices.signOutAll({ userId: id, actor: actorOf(req) }) };
  });
}

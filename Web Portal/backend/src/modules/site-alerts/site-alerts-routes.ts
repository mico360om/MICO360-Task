import type { FastifyInstance } from 'fastify';
import type { AuthGuard } from '../auth/auth-guard';
import type { AuditService } from '../audit/audit-service';
import type { SiteAlerts } from './site-alerts-service';

export interface SiteAlertRouteDeps {
  service: SiteAlerts;
  guard: AuthGuard;
  audit?: AuditService;
}

/**
 * System Settings → Site alerts (administrators only): the error alerts' limits and switch, the site check's last run,
 * and "Send test alert" (to the administrator who asks: their SMS number and email).
 */
export async function registerSiteAlertRoutes(app: FastifyInstance, deps: SiteAlertRouteDeps): Promise<void> {
  const admin = { preHandler: deps.guard.requireRoles('ADMIN') };

  app.get('/admin/site-alerts', admin, async () => ({ data: await deps.service.view() }));

  app.put('/admin/site-alerts', admin, async (req) => {
    const before = await deps.service.settings();
    const view = await deps.service.save(req.body);
    deps.audit?.record({ userId: req.user?.id ?? null, ip: req.ip ?? null, module: 'settings', action: 'SITE_ALERTS_CHANGED', entityId: null, oldValue: { ...before }, newValue: { ...view.settings } });
    return { data: view };
  });

  app.post('/admin/site-alerts/test', admin, async (req) => {
    const result = await deps.service.sendTest(req.user!.id);
    deps.audit?.record({ userId: req.user?.id ?? null, ip: req.ip ?? null, module: 'settings', action: 'SITE_ALERTS_TEST', entityId: null, oldValue: null, newValue: { sms: result.sms, email: result.email } });
    return { data: result };
  });
}

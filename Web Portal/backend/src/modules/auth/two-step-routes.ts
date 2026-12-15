import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AuthGuard } from './auth-guard';
import { ForbiddenError } from './errors';
import { isTwoStepRoles, trustCookieHeader, type TwoStep } from './two-step';
import { readCookie } from '../../lib/cookies';
import { z } from 'zod';

/** More SMS (12 Dec 2026): "Send my sign-in code by: Email / SMS" (sms-signin). */
type CodeByOffer = { smsShown: boolean; smsAllowed: boolean; choice: 'EMAIL' | 'SMS' | 'WHATSAPP'; phone: string | null; hint: string | null; whatsappShown?: boolean; whatsappAllowed?: boolean };
/** WhatsApp (15 Dec 2026): a third choice, WhatsApp, while it can take sign-in codes. */
export interface CodeByPort {
  offer(userId: string): Promise<CodeByOffer>;
  choose(userId: string, by: 'EMAIL' | 'SMS' | 'WHATSAPP'): Promise<CodeByOffer>;
}

export interface TwoStepRouteDeps {
  twoStep: TwoStep;
  guard: AuthGuard;
  audit?: { record(entry: { userId: string | null; ip: string | null; module: string; action: string; entityId: string | null; newValue?: unknown }): Promise<unknown> };
  /** Cookies are Secure (production); a request over https gets Secure cookies either way. */
  secureCookies?: boolean;
  /** More SMS: the sign-in code by SMS (left out: email only). */
  codeBy?: CodeByPort;
}

const ADMINS_ONLY = 'Two-step sign-in is for admins and Managers.';

/**
 * 1.24 Settings → Security for administrators and (12 Dec 2026) company Managers (Manager View too: it is their own sign-in, not a site
 * setting): whether two-step sign-in is on (and, for the red banner, why not), how many browsers are
 * trusted, until when this one is, and "Forget all trusted browsers" (this page stays signed in). Under
 * /auth so the browser sends its trusted-browser cookie with them.
 */
export async function registerTwoStepRoutes(app: FastifyInstance, deps: TwoStepRouteDeps): Promise<void> {
  const { twoStep, guard } = deps;
  const secure = (req: FastifyRequest) => deps.secureCookies === true || req.protocol === 'https';
  const me = (req: FastifyRequest) => {
    if (!isTwoStepRoles(req.user?.roles)) throw new ForbiddenError(ADMINS_ONLY);
    return { id: req.user!.id, tokenVersion: req.user!.ver ?? 0 };
  };

  app.get('/auth/two-step', { preHandler: guard.authenticate }, async (req) => {
    const person = me(req);
    const state = twoStep.state();
    const [trustedBrowsers, until] = await Promise.all([
      twoStep.count(person),
      twoStep.trustedUntil(person, readCookie(req.headers.cookie, twoStep.cookieName(person.id, secure(req)))),
    ]);
    const codeBy = deps.codeBy ? await deps.codeBy.offer(person.id) : null;
    return { data: { on: state.on, reason: state.reason, trustedBrowsers, thisBrowserTrustedUntil: until ? until.toISOString() : null, codeBy } };
  });

  // More SMS (owner, 12 Dec 2026): "Send my sign-in code by: Email / SMS". SMS only while it is shown (SMS on, a phone
  // online) and the person has a valid number. Audited (the choice only).
  app.put('/auth/two-step/code-by', { preHandler: guard.authenticate }, async (req) => {
    const person = me(req);
    if (!deps.codeBy) throw new ForbiddenError('Sign-in codes go by email.');
    const { by } = z.object({ by: z.enum(['EMAIL', 'SMS', 'WHATSAPP']) }).strict().parse(req.body);
    const before = (await deps.codeBy.offer(person.id)).choice;
    const after = await deps.codeBy.choose(person.id, by);
    if (before !== after.choice) {
      await deps.audit
        ?.record({ userId: person.id, ip: req.ip ?? null, module: 'auth', action: 'auth.two_step.code_by', entityId: person.id, newValue: { by: after.choice } })
        .catch(() => undefined);
    }
    return { data: after };
  });

  app.post('/auth/two-step/forget', { preHandler: guard.authenticate }, async (req, reply) => {
    const person = me(req);
    const forgotten = await twoStep.forgetAll(person.id);
    reply.header('set-cookie', trustCookieHeader(twoStep.cookieName(person.id, secure(req)), '', 0, secure(req)));
    await deps.audit
      ?.record({ userId: person.id, ip: req.ip ?? null, module: 'auth', action: 'auth.two_step.browsers_forgotten', entityId: person.id, newValue: { count: forgotten } })
      .catch(() => undefined);
    return reply.send({ data: { forgotten } });
  });
}

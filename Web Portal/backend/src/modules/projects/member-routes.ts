import { z } from 'zod';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { MemberService } from './member-service';
import type { ProjectAuthz } from './project-authz';
import type { AuthGuard } from '../auth/auth-guard';
import type { AuditService } from '../audit/audit-service';
import type { ProjectNotices } from './project-notices';
import { ForbiddenError } from '../../lib/http-errors';
import { idString } from '../tasks/validation';

const addSchema = z.object({ userIds: z.array(idString).min(1).max(500) });
const roleSchema = z.object({ role: z.enum(['MEMBER', 'MANAGER']) });

export interface MemberRouteDeps {
  memberService: MemberService;
  authz: ProjectAuthz;
  guard: AuthGuard;
  /** Records membership + role-grant changes to the audit log (security-relevant). */
  audit?: AuditService;
  /** Object-level view authorization: may this user see this project? (gates the member roster) */
  canViewProject?: (userId: string, roles: string[], projectId: string) => Promise<boolean>;
  /** Tells the people newly added that they're on the project. */
  notices?: ProjectNotices;
}

export async function registerMemberRoutes(app: FastifyInstance, deps: MemberRouteDeps): Promise<void> {
  const { memberService, authz, guard } = deps;
  const logAudit = (req: FastifyRequest, action: string, entityId: string | null, newValue?: unknown) =>
    deps.audit?.record({ userId: req.user?.id ?? null, ip: req.ip ?? null, module: 'members', action, entityId, newValue });

  async function requireManage(req: { user?: { id: string; roles?: string[] } }, projectId: string): Promise<void> {
    const ok = await authz.canManageProject(req.user!.id, req.user!.roles ?? [], projectId);
    if (!ok) throw new ForbiddenError('Only this project’s owner, its managers or an administrator can do that.');
  }

  app.get('/projects/:id/members', { preHandler: guard.authenticate }, async (req, reply) => {
    const { id } = req.params as { id: string };
    if (deps.canViewProject && !(await deps.canViewProject(req.user!.id, req.user!.roles ?? [], id))) {
      return reply.status(403).send({ error: { code: 'FORBIDDEN', message: 'You do not have access to this project.' } });
    }
    const team = await memberService.listMembers(id);
    // Go-live: email addresses only for this project's managers and administrators; others see names and photos.
    if (await authz.canManageProject(req.user!.id, req.user!.roles ?? [], id)) return { data: team };
    return { data: team.map(({ email: _email, ...rest }) => rest) };
  });

  app.post('/projects/:id/members', { preHandler: guard.authenticate }, async (req) => {
    const { id } = req.params as { id: string };
    await requireManage(req, id);
    const { userIds } = addSchema.parse(req.body);
    // Who is on it already: only the people newly added are told.
    const before = deps.notices ? new Set((await memberService.listMembers(id)).map((m) => m.id)) : null;
    const result = await memberService.addMembers(id, userIds);
    await logAudit(req, 'member.add', id, { userIds });
    if (before) await deps.notices!.membersAdded({ actorId: req.user!.id, projectId: id, userIds: userIds.filter((u) => !before.has(u)) });
    return { data: result };
  });

  app.patch('/projects/:id/members/:userId', { preHandler: guard.authenticate }, async (req) => {
    const { id, userId } = req.params as { id: string; userId: string };
    await requireManage(req, id);
    const { role } = roleSchema.parse(req.body);
    const result = await memberService.setMemberRole(id, userId, role, { byAdmin: (req.user!.roles ?? []).includes('ADMIN') });
    await logAudit(req, 'member.role', id, { userId, role });
    return { data: result };
  });

  app.delete('/projects/:id/members/:userId', { preHandler: guard.authenticate }, async (req, reply) => {
    const { id, userId } = req.params as { id: string; userId: string };
    await requireManage(req, id);
    await memberService.removeMember(id, userId, { byAdmin: (req.user!.roles ?? []).includes('ADMIN'), actorId: req.user!.id });
    await logAudit(req, 'member.remove', id, { userId });
    return reply.status(204).send();
  });
}

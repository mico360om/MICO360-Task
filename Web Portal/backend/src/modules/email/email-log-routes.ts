import type { EmailStatus } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AuditService } from '../audit/audit-service';
import type { AuthGuard } from '../auth/auth-guard';
import { ConflictError, NotFoundError } from '../../lib/http-errors';
import { zonedInstant } from '../../lib/working-days';
import type { EmailRetrier } from './email-retry';
import type { EmailLogFilter, EmailLogReader } from './prisma-email-retry-store';

export const EMAIL_LOG_PAGE = 50;
export const EMAIL_LOG_WORDS = {
  notResendable: 'This email can’t be sent again. Only failed emails whose copy was kept can be.',
} as const;

const STATUSES: EmailStatus[] = ['QUEUED', 'SENT', 'DELIVERED', 'OPENED', 'CLICKED', 'BOUNCED', 'SPAM', 'BLOCKED', 'FAILED'];
const DAY = /^\d{4}-\d{2}-\d{2}$/;

function nextDay(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

export interface EmailLogRouteDeps {
  guard: AuthGuard;
  reader: Pick<EmailLogReader, 'list' | 'templates' | 'get'>;
  retrier: Pick<EmailRetrier, 'resend'>;
  /** The company time zone: the date filters are its days. */
  timeZone: string;
  audit?: AuditService;
}

/**
 * System Settings → Email log (administrators, owner 12 Dec 2026): every email of the last 90 days, newest first,
 * with its status (Sent, Waiting to retry, Failed and the delivery reports), tries and reason; and "Send again" on
 * a failed one (audit-logged).
 */
export async function registerEmailLogRoutes(api: FastifyInstance, deps: EmailLogRouteDeps): Promise<void> {
  const admin = { preHandler: deps.guard.requireRoles('ADMIN') };

  api.get('/email-log', admin, async (req) => {
    const q = z
      .object({
        status: z.string().max(200).optional(),
        template: z.string().max(400).optional(),
        from: z.string().regex(DAY).optional(),
        to: z.string().regex(DAY).optional(),
        q: z.string().max(191).optional(),
        page: z.coerce.number().int().min(1).max(10_000).optional(),
      })
      .parse(req.query);
    const filter: EmailLogFilter = {};
    const statuses = q.status?.split(',').filter((s): s is EmailStatus => STATUSES.includes(s as EmailStatus));
    if (statuses?.length) filter.statuses = statuses;
    const templates = q.template?.split(',').map((t) => t.trim()).filter(Boolean);
    if (templates?.length) filter.templates = templates;
    if (q.from) filter.from = zonedInstant(q.from, '00:00', deps.timeZone);
    if (q.to) filter.to = zonedInstant(nextDay(q.to), '00:00', deps.timeZone);
    if (q.q?.trim()) filter.q = q.q.trim();
    const page = q.page ?? 1;
    const [{ rows, total }, types] = await Promise.all([deps.reader.list(filter, { skip: (page - 1) * EMAIL_LOG_PAGE, take: EMAIL_LOG_PAGE }), deps.reader.templates()]);
    return { data: rows, meta: { total, page, pageSize: EMAIL_LOG_PAGE, types } };
  });

  api.post('/email-log/:id/resend', admin, async (req) => {
    const { id } = z.object({ id: z.string().min(1).max(191) }).parse(req.params);
    const row = await deps.reader.get(id);
    if (!row) throw new NotFoundError('Email not found.');
    const outcome = await deps.retrier.resend(id);
    if (!outcome) throw new ConflictError(EMAIL_LOG_WORDS.notResendable, 'NOT_RESENDABLE');
    await deps.audit?.record({ userId: req.user?.id ?? null, ip: req.ip ?? null, module: 'email', action: 'email.resend', entityId: id, oldValue: null, newValue: { template: row.template, to: row.toAddress, status: outcome.status } });
    return { data: outcome };
  });
}

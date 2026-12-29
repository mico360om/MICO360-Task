import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AuthGuard } from '../auth/auth-guard';
import type { PickOf } from '../companies/company-pick';
import { NotFoundError, ValidationError } from '../../lib/http-errors';
import { IMPORT_FIELDS, IMPORT_KINDS, suggestMatches, listOnlyColumns, type ImportKind } from './import-fields';
import { translateText } from '../../lib/server-i18n';
import { ImportFileError, MAX_IMPORT_COLUMNS, MAX_IMPORT_ROWS, readImportFile, type ImportRow } from './import-read';
import { parseDay } from './import-values';
import { problemRowsFile, templateFile, type ImportDownload } from './import-files';
import { requestLang } from '../../lib/export-i18n';
import type { ImportActor, ImportInput, ImportService } from './import-service';

/**
 * Excel/CSV import (3 Dec 2026). Staff only; every route is in modules/companies/route-classes.ts.
 *
 *   GET  /imports/templates/:kind?format=xlsx|csv     the template (columns + one example row)
 *   POST /imports/read?kind=                           an uploaded .xlsx/.csv → headers, rows, suggested matches
 *   POST /imports/problems                             the rows with problems → .xlsx to fix
 *   GET  /imports/batches                              the person's own imports (30 days)
 *   POST /imports/batches/:id/undo                     Undo this import (24 hours)
 *   POST /projects/:id/imports/tasks[/preview]  tasks: anyone who can open the project
 *   POST /imports/:kind[/preview]                      users, guests, projects: administrators
 */
export interface ImportRouteDeps {
  service: ImportService;
  guard: AuthGuard;
  pickOf?: PickOf;
}

const ADMIN_KINDS = ['users', 'guests', 'projects'] as const;
/** A file of 1,000 rows sent back as JSON: room for long descriptions. */
const BODY_LIMIT = 8 * 1024 * 1024;

const id = z.string().trim().min(1).max(191);
const cell = z.string().max(32_767);
const rowSchema = z.object({ rowNumber: z.number().int().min(1).max(10_000_000), cells: z.array(cell).max(MAX_IMPORT_COLUMNS) });
const importBody = z.object({
  fileName: z.string().trim().min(1).max(255),
  headers: z.array(z.string().max(500)).max(MAX_IMPORT_COLUMNS),
  matches: z.array(z.string().max(40).nullable()).max(MAX_IMPORT_COLUMNS),
  rows: z.array(rowSchema).max(MAX_IMPORT_ROWS),
  sendWelcome: z.boolean().optional(),
  fillMissing: z.boolean().optional(),
  companyId: id.optional(),
});
const problemsBody = z.object({
  kind: z.enum(IMPORT_KINDS),
  headers: z.array(z.string().max(500)).max(MAX_IMPORT_COLUMNS),
  rows: z.array(rowSchema.extend({ problems: z.array(z.string().max(1000)).max(50) })).max(MAX_IMPORT_ROWS),
});

function sendFile(reply: FastifyReply, file: ImportDownload) {
  return reply
    .header('Content-Type', file.contentType)
    .header('Content-Disposition', `attachment; filename="${file.fileName}"; filename*=UTF-8''${encodeURIComponent(file.fileName)}`)
    .header('Cache-Control', 'no-store')
    .send(file.body);
}

/** Excel keeps a date as a number (46387): shown, and written back in "the rows with problems", as the day it is. */
function datesInWords(rows: ImportRow[], matches: Array<string | null>): ImportRow[] {
  const at = matches.flatMap((m, i) => (m === 'startDate' || m === 'dueDate' ? [i] : []));
  if (!at.length) return rows;
  return rows.map((r) => ({
    ...r,
    cells: r.cells.map((c, i) => {
      if (!at.includes(i) || !/^\d{5}$/.test(c)) return c;
      const day = parseDay(c);
      return day.ok && day.day ? day.day : c;
    }),
  }));
}

interface RowTexts {
  reason?: string;
  problems?: string[];
  warnings?: string[];
}

export async function registerImportRoutes(app: FastifyInstance, deps: ImportRouteDeps): Promise<void> {
  const { service, guard } = deps;
  const signedIn = { preHandler: guard.authenticate };
  const adminOnly = { preHandler: guard.requireRoles('ADMIN'), bodyLimit: BODY_LIMIT };
  const actorOf = async (req: FastifyRequest): Promise<ImportActor> => ({
    id: req.user!.id,
    roles: req.user!.roles ?? [],
    ip: req.ip ?? null,
    pick: deps.pickOf ? await deps.pickOf(req) : null,
  });
  const kindOf = (raw: unknown): ImportKind => {
    const k = String(raw ?? '');
    if (!(IMPORT_KINDS as readonly string[]).includes(k)) throw new NotFoundError('Unknown import.');
    return k as ImportKind;
  };
  const adminKindOf = (raw: unknown): ImportKind => {
    const k = kindOf(raw);
    if (!(ADMIN_KINDS as readonly string[]).includes(k)) throw new NotFoundError('Unknown import.');
    return k;
  };
  const inputOf = (kind: ImportKind, req: FastifyRequest, extra: Partial<ImportInput> = {}): ImportInput => {
    const b = importBody.parse(req.body ?? {});
    return {
      kind,
      fileName: b.fileName,
      headers: b.headers,
      matches: b.matches,
      rows: b.rows,
      ...(b.sendWelcome !== undefined ? { sendWelcome: b.sendWelcome } : {}),
      ...(b.fillMissing ? { fillMissing: true } : {}),
      ...(b.companyId ? { companyId: b.companyId } : {}),
      ...extra,
    };
  };

  app.get('/imports/templates/:kind', signedIn, async (req, reply) => {
    const kind = kindOf((req.params as { kind: string }).kind);
    const { format } = z.object({ format: z.enum(['xlsx', 'csv']).optional() }).parse(req.query ?? {});
    // Arabic version (Dec 2026): the .xlsx template's instructions in the downloader's language.
    return sendFile(reply, templateFile(kind, format ?? 'xlsx', await requestLang(req)));
  });

  app.post('/imports/read', signedIn, async (req) => {
    const kind = kindOf((req.query as { kind?: string }).kind);
    const file = await req.file();
    if (!file) throw new ValidationError('Choose a file to import.');
    const buf = await file.toBuffer();
    try {
      const read = readImportFile(buf, file.filename);
      const fields = IMPORT_FIELDS[kind].map((f) => ({ key: f.key, label: f.label, required: f.required === true, hint: f.hint }));
      const matches = suggestMatches(kind, read.headers);
      return { data: { fileName: file.filename, headers: read.headers, rows: datesInWords(read.rows, matches), matches, fields, ...(kind === 'tasks' ? { listOnly: listOnlyColumns(read.headers) } : {}) } };
    } catch (err) {
      if (err instanceof ImportFileError) throw new ValidationError(err.message);
      throw err;
    }
  });

  app.post('/imports/problems', { ...signedIn, bodyLimit: BODY_LIMIT }, async (req, reply) => {
    return sendFile(reply, problemRowsFile(problemsBody.parse(req.body ?? {})));
  });

  app.get('/imports/batches', signedIn, async (req) => ({ data: await service.list(await actorOf(req)) }));

  app.post('/imports/batches/:id/undo', signedIn, async (req) => {
    const batchId = id.parse((req.params as { id: string }).id);
    return { data: await service.undo(await actorOf(req), batchId) };
  });

  /** Tasks: what each row is told, in the person's language (a team member's import may be read in Arabic). */
  async function inWords<T extends { rows: RowTexts[] }>(req: FastifyRequest, out: T): Promise<T> {
    const lang = await requestLang(req);
    if (lang === 'en') return out;
    const say = (s: string) => translateText(s, lang);
    return { ...out, rows: out.rows.map((r) => ({ ...r, ...(r.reason ? { reason: say(r.reason) } : {}), ...(r.problems ? { problems: r.problems.map(say) } : {}), ...(r.warnings ? { warnings: r.warnings.map(say) } : {}) })) };
  }

  app.post('/projects/:id/imports/tasks/preview', { ...signedIn, bodyLimit: BODY_LIMIT }, async (req) => {
    const projectId = id.parse((req.params as { id: string }).id);
    return { data: await inWords(req, await service.preview(await actorOf(req), inputOf('tasks', req, { projectId }))) };
  });

  app.post('/projects/:id/imports/tasks', { ...signedIn, bodyLimit: BODY_LIMIT }, async (req, reply) => {
    const projectId = id.parse((req.params as { id: string }).id);
    const out = await inWords(req, await service.run(await actorOf(req), inputOf('tasks', req, { projectId })));
    return reply.status(201).send({ data: out });
  });

  app.post('/imports/:kind/preview', adminOnly, async (req) => {
    const kind = adminKindOf((req.params as { kind: string }).kind);
    return { data: await service.preview(await actorOf(req), inputOf(kind, req)) };
  });

  app.post('/imports/:kind', adminOnly, async (req, reply) => {
    const kind = adminKindOf((req.params as { kind: string }).kind);
    const out = await service.run(await actorOf(req), inputOf(kind, req));
    return reply.status(201).send({ data: out });
  });
}

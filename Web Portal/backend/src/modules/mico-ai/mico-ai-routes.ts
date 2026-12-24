import { z } from 'zod';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AuthGuard } from '../auth/auth-guard';
import { NotFoundError } from '../../lib/http-errors';
import { XLSX_CONTENT_TYPE } from '../../lib/xlsx-writer';
import type { MicoAiService } from './mico-ai-service';
import { requestLang } from '../../lib/export-i18n';
import { answerFileName, answerPdf, tableFileName, tablePdf, tableXlsx } from './mico-ai-export';
import { NO_PICK, type PickOf } from '../companies/company-pick';
import type { PdfBrand } from '../companies/company-branding';

export interface MicoAiRouteDeps {
  micoAiService: MicoAiService;
  guard: AuthGuard;
  /** companies: the request's picked company (X-Company-Id) — a question is answered from that company only. Absent: no pick. */
  pickOf?: PickOf;
  /** Companies: a report PDF's company brand (the picked company, else the reader's primary one); absent: the site's. */
  pdfBrand?: (req: FastifyRequest) => Promise<PdfBrand>;
}

const id = z.string().min(1).max(64);
const chatParams = z.object({ chatId: id });
const messageParams = chatParams.extend({ messageId: id });
const fileParams = messageParams.extend({ file: z.string().max(20) });
const listQuery = z.object({ q: z.string().max(200).optional() });
const createBody = z.object({ title: z.string().max(200).optional() }).default({});
const renameBody = z.object({ title: z.string().max(200) });
// `retryOf`: the answer this question asks again (Retry), whose unconfirmed card it replaces.
// `about` (24 Dec 2026): what "Ask MICO AI" was pressed on; checked against the person's own access.
// `clientId` (1.22): the page's own id for the message — sent again, it joins the turn already asked.
const askBody = z.object({ text: z.string().max(4000), retryOf: id.optional(), clientId: id.optional(), about: z.object({ type: z.enum(['task', 'project', 'meeting']), id }).optional() });
const olderQuery = z.object({ before: id, limit: z.coerce.number().int().min(1).max(50).optional() });
// The person's ticks and edits on a card (the server checks each edit again; nothing else is taken from here).
const confirmBody = z
  .object({
    items: z.array(z.object({ id: z.string().min(1).max(20), include: z.boolean(), edits: z.record(z.string(), z.unknown()).optional() })).max(60).default([]),
    sendInvites: z.boolean().optional(),
  })
  // prefault: no body is read as {} and gets the items' own default (none).
  .prefault({});

const viewer = (req: FastifyRequest) => ({ userId: req.user!.id, roles: req.user!.roles ?? [] });

/**
 * MICO AI: a person's own chats with the assistant (private to them: anyone else's chat is 404).
 * Asking returns 202 with the question and a pending answer; the page polls the answer for its
 * progress line and stops it with /stop. An answer's tables download as .xlsx or .pdf, and the whole
 * answer (every table) as one PDF report. An answer that proposes changes holds a card: /confirm
 * makes them (once, however often it is sent), /cancel drops them, /undo puts them back (15 minutes).
 */
export async function registerMicoAiRoutes(app: FastifyInstance, deps: MicoAiRouteDeps): Promise<void> {
  const { micoAiService: svc, guard } = deps;
  const auth = { preHandler: guard.authenticate };
  /** Companies: read after the answer is checked as the reader's; nothing when it can't be read. */
  const brandOf = async (req: FastifyRequest): Promise<PdfBrand | null> => (deps.pdfBrand ? deps.pdfBrand(req).catch(() => null) : null);

  app.get('/mico-ai/status', auth, async () => ({ data: await svc.status() }));

  app.get('/mico-ai/chats', auth, async (req) => {
    const { q } = listQuery.parse(req.query ?? {});
    return { data: await svc.listChats(viewer(req), { query: q }) };
  });

  app.post('/mico-ai/chats', auth, async (req, reply) => {
    const body = createBody.parse(req.body ?? {});
    return reply.status(201).send({ data: await svc.createChat(viewer(req), body) });
  });

  app.get('/mico-ai/chats/:chatId', auth, async (req) => {
    const { chatId } = chatParams.parse(req.params);
    return { data: await svc.getChat(viewer(req), chatId) };
  });

  app.patch('/mico-ai/chats/:chatId', auth, async (req) => {
    const { chatId } = chatParams.parse(req.params);
    const { title } = renameBody.parse(req.body);
    return { data: await svc.renameChat(viewer(req), chatId, title) };
  });

  app.delete('/mico-ai/chats/:chatId', auth, async (req, reply) => {
    const { chatId } = chatParams.parse(req.params);
    await svc.deleteChat(viewer(req), chatId);
    return reply.status(204).send();
  });

  // Older messages, a page at a time (the chat opens on its latest 50).
  app.get('/mico-ai/chats/:chatId/messages', auth, async (req) => {
    const { chatId } = chatParams.parse(req.params);
    const { before, limit } = olderQuery.parse(req.query ?? {});
    return { data: await svc.olderMessages(viewer(req), chatId, before, limit) };
  });

  app.post('/mico-ai/chats/:chatId/messages', auth, async (req, reply) => {
    const { chatId } = chatParams.parse(req.params);
    const { text, retryOf, clientId, about } = askBody.parse(req.body);
    // companies: the pick goes with the question into its background answer.
    return reply.status(202).send({ data: await svc.ask({ ...viewer(req), pick: await (deps.pickOf ?? NO_PICK)(req) }, chatId, text, { ip: req.ip ?? null, retryOf, clientId, about }) });
  });

  app.get('/mico-ai/chats/:chatId/messages/:messageId', auth, async (req) => {
    const { chatId, messageId } = messageParams.parse(req.params);
    return { data: await svc.getMessage(viewer(req), chatId, messageId) };
  });

  app.post('/mico-ai/chats/:chatId/messages/:messageId/stop', auth, async (req) => {
    const { chatId, messageId } = messageParams.parse(req.params);
    return { data: await svc.stop(viewer(req), chatId, messageId) };
  });

  // A card of proposed changes: confirm (the person's ticks and edits), cancel, or undo once confirmed.
  // Each returns the message with its card as it now is.
  app.post('/mico-ai/chats/:chatId/messages/:messageId/confirm', auth, async (req) => {
    const { chatId, messageId } = messageParams.parse(req.params);
    const body = confirmBody.parse(req.body ?? {});
    return { data: await svc.confirm(viewer(req), chatId, messageId, body, { ip: req.ip ?? null }) };
  });

  app.post('/mico-ai/chats/:chatId/messages/:messageId/cancel', auth, async (req) => {
    const { chatId, messageId } = messageParams.parse(req.params);
    return { data: await svc.cancel(viewer(req), chatId, messageId) };
  });

  app.post('/mico-ai/chats/:chatId/messages/:messageId/undo', auth, async (req) => {
    const { chatId, messageId } = messageParams.parse(req.params);
    return { data: await svc.undo(viewer(req), chatId, messageId, { ip: req.ip ?? null }) };
  });

  // An answer's table n (1 = the first) as Excel or a branded PDF: tables/1.xlsx, tables/1.pdf.
  app.get('/mico-ai/chats/:chatId/messages/:messageId/tables/:file', auth, async (req, reply) => {
    const { chatId, messageId, file } = fileParams.parse(req.params);
    const m = /^(\d{1,2})\.(xlsx|pdf)$/.exec(file);
    if (!m) throw new NotFoundError('That download doesn’t exist.');
    const doc = await svc.table(viewer(req), chatId, messageId, Number(m[1]));
    const format = m[2] as 'xlsx' | 'pdf';
    const lang = await requestLang(req);
    return reply
      .header('Content-Type', format === 'xlsx' ? XLSX_CONTENT_TYPE : 'application/pdf')
      .header('Content-Disposition', `attachment; filename="${tableFileName(doc, format)}"`)
      .header('Cache-Control', 'no-store')
      .send(format === 'xlsx' ? tableXlsx(doc, lang) : tablePdf(doc, await brandOf(req), lang));
  });

  // The whole answer as one PDF report: the question, the words, every table and the sources.
  app.get('/mico-ai/chats/:chatId/messages/:messageId/report.pdf', auth, async (req, reply) => {
    const { chatId, messageId } = messageParams.parse(req.params);
    const doc = await svc.answer(viewer(req), chatId, messageId);
    const lang = await requestLang(req);
    return reply
      .header('Content-Type', 'application/pdf')
      .header('Content-Disposition', `attachment; filename="${answerFileName(doc)}"`)
      .header('Cache-Control', 'no-store')
      .send(answerPdf(doc, await brandOf(req), lang));
  });
}

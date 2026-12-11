import { describe, it, expect } from 'vitest';
import { buildApp } from '../../app';
import { createAttachmentService } from './attachment-service';
import { createTokenService } from '../auth/token-service';
import { createAuthService } from '../auth/auth-service';
import { createMemoryIdempotencyStore } from '../../lib/idempotency';
import { ClientIdTakenError } from '../offline/client-id';
import type { AttachmentRecord, AttachmentRepository, AttachmentStorage } from './attachment-repository';

// Offline app (Task 13): a photo or file attached offline is uploaded later. A send whose answer was lost is sent
// again with the same Idempotency-Key and X-Client-Id — it must never make a second attachment.

function world(opts: { raceOnce?: boolean } = {}) {
  const rows = new Map<string, AttachmentRecord & { clientId?: string }>();
  let seq = 0;
  const saved: string[] = [];
  const removed: string[] = [];
  let race = opts.raceOnce === true;
  const repo: AttachmentRepository = {
    async create(data) {
      if (race) {
        // Another send of the same file saved first, between the look-up and this save.
        race = false;
        rows.set('first', { id: 'first', createdAt: new Date(), ...data });
        throw new ClientIdTakenError();
      }
      const rec = { id: `a${seq++}`, createdAt: new Date(), ...data };
      rows.set(rec.id, rec);
      return rec;
    },
    async list(taskId) { return [...rows.values()].filter((a) => a.taskId === taskId); },
    async findById(id) { return rows.get(id) ?? null; },
    async findByClientId(uploadedById, clientId) { return [...rows.values()].find((a) => a.uploadedById === uploadedById && a.clientId === clientId) ?? null; },
    async delete(id) { rows.delete(id); },
  };
  const storage: AttachmentStorage = {
    async save(file) { saved.push(file.filename); return { storageKey: `k${saved.length}`, url: `/uploads/k${saved.length}`, sizeBytes: file.content.length }; },
    async remove(key) { removed.push(key); },
  };
  const attachmentService = createAttachmentService({ repo, storage, taskLookup: { async exists(id) { return id === 't1' || id === 't2'; } }, maxSizeBytes: 1024, allowedMimeTypes: ['text/plain'] });
  return { rows, saved, removed, attachmentService };
}

const tokenService = createTokenService({
  accessSecret: 'rep-access',
  refreshSecret: 'rep-refresh',
  accessTtl: 900,
  refreshTtl: 1000,
  refreshStore: { async save() {}, async findValid() { return null; }, async revoke() {}, async revokeAllForUser() {} },
});
const authService = createAuthService({
  users: { async findByIdentifier() { return null; }, async findById() { return null; }, async applyFailedAttempt() {}, async resetFailedAttempts() {} },
  maxAttempts: 5,
});

async function makeApp(w: ReturnType<typeof world>) {
  return buildApp({ authService, tokenService, attachmentService: w.attachmentService, attachmentMaxSizeBytes: 1024, idempotencyStore: createMemoryIdempotencyStore() });
}
const auth = async (id: string) => ({ authorization: `Bearer ${(await tokenService.issueTokens({ id, roles: ['EMPLOYEE'] })).accessToken}` });

const BOUNDARY = '----mico360repeat';
const payload = (name: string) =>
  Buffer.from(`--${BOUNDARY}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: text/plain\r\n\r\nsite photo notes\r\n--${BOUNDARY}--\r\n`);

async function send(app: Awaited<ReturnType<typeof makeApp>>, user: string, headers: Record<string, string>, task = 't1') {
  return app.inject({
    method: 'POST',
    url: `/api/v1/tasks/${task}/attachments`,
    headers: { ...(await auth(user)), 'content-type': `multipart/form-data; boundary=${BOUNDARY}`, ...headers },
    payload: payload('site.txt'),
  });
}

describe('attachment upload sent again (offline app)', () => {
  it('the same Idempotency-Key answers the first upload again: one attachment', async () => {
    const w = world();
    const app = await makeApp(w);
    const h = { 'idempotency-key': 'k-upload-1', 'x-offline-change': '1' };
    const first = await send(app, 'u1', h);
    const again = await send(app, 'u1', h);
    expect(first.statusCode).toBe(201);
    expect(again.statusCode).toBe(201);
    expect(again.headers['idempotent-replay']).toBe('true');
    expect(again.json().data.id).toBe(first.json().data.id);
    expect(w.rows.size).toBe(1);
    expect(w.saved).toHaveLength(1);
  });

  it('the same X-Client-Id (its key long gone) answers the first upload, 200: one attachment, the file stored once', async () => {
    const w = world();
    const app = await makeApp(w);
    const first = await send(app, 'u1', { 'x-client-id': 'cfile1', 'idempotency-key': 'k-a' });
    const again = await send(app, 'u1', { 'x-client-id': 'cfile1', 'idempotency-key': 'k-b' });
    expect(first.statusCode).toBe(201);
    expect(again.statusCode).toBe(200);
    expect(again.json().data.id).toBe(first.json().data.id);
    expect(w.rows.size).toBe(1);
    expect(w.saved).toHaveLength(1);
  });

  it('another person may use the same client id (their own file)', async () => {
    const w = world();
    const app = await makeApp(w);
    expect((await send(app, 'u1', { 'x-client-id': 'cfile2' })).statusCode).toBe(201);
    expect((await send(app, 'u2', { 'x-client-id': 'cfile2' })).statusCode).toBe(201);
    expect(w.rows.size).toBe(2);
  });

  it('the same client id on another task is refused (409 CLIENT_ID_IN_USE), nothing stored', async () => {
    const w = world();
    const app = await makeApp(w);
    await send(app, 'u1', { 'x-client-id': 'cfile3' });
    const other = await send(app, 'u1', { 'x-client-id': 'cfile3' }, 't2');
    expect(other.statusCode).toBe(409);
    expect(other.json().error.code).toBe('CLIENT_ID_IN_USE');
    expect(w.rows.size).toBe(1);
    expect(w.saved).toHaveLength(1);
  });

  it('two sends at once: the one that loses the race answers the first one and its stored file is removed', async () => {
    const w = world({ raceOnce: true });
    const app = await makeApp(w);
    const res = await send(app, 'u1', { 'x-client-id': 'cfile4' });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.id).toBe('first');
    expect(w.removed).toEqual(['k1']);
  });

  it('without a client id, as today: every upload is its own attachment', async () => {
    const w = world();
    const app = await makeApp(w);
    expect((await send(app, 'u1', {})).statusCode).toBe(201);
    expect((await send(app, 'u1', {})).statusCode).toBe(201);
    expect(w.rows.size).toBe(2);
  });
});

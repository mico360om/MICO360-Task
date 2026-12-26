import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../app';
import { createTokenService } from '../auth/token-service';
import { createAuthService } from '../auth/auth-service';
import type { UserState } from '../auth/auth-guard';
import { createFileLinks } from './file-links';
import { createFileAccess, type FileChatRow } from './file-access';
import { registerUploads, storedName } from './file-route';

// 1.23.29 Private file links (design §7.2, §7.7, §7.9, §10 "The route"): GET /uploads/:file on a real
// server with real files — a task's or a chat's file only through a link signed for someone who can see it
// now; a current photo, project picture or logo as before; anything else 404.

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
const dir = mkdtempSync(join(tmpdir(), 'pf-route-'));
const files: Record<string, Buffer> = { '00000002-aaaa-4bbb-8ccc-7461736b6669.pdf': PDF, '00000003-aaaa-4bbb-8ccc-7461736b7069.png': PNG, '00000004-aaaa-4bbb-8ccc-636861747069.png': PNG, '00000005-aaaa-4bbb-8ccc-646d66696c65.pdf': PDF, '00000009-aaaa-4bbb-8ccc-70686f746f30.png': PNG, '00000001-aaaa-4bbb-8ccc-6f6c6470686f.png': PNG, '00000006-aaaa-4bbb-8ccc-6f727068616e.png': PNG, '0000000a-aaaa-4bbb-8ccc-6c6f676f3030.png': PNG };
// 1.23.39: files in the new folders.
const NESTED_PDF = 'coA/2026/11/amal/task-files/0000000b-aaaa-4bbb-8ccc-6e6573746564.pdf';
const NESTED_LOGO = 'coA/2026/11/system/company-logos/0000000c-aaaa-4bbb-8ccc-6c6f676f6e65.png';
const NESTED_FOREIGN = 'coX/2026/11/amal/task-files/0000000d-aaaa-4bbb-8ccc-666f7265696e.pdf';
files[NESTED_PDF] = PDF;
files[NESTED_LOGO] = PNG;
files[NESTED_FOREIGN] = PDF;
beforeAll(() => {
  for (const [name, bytes] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), bytes);
  }
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const tokenService = createTokenService({
  accessSecret: 'pf-route-access-secret', refreshSecret: 'pf-route-refresh', accessTtl: 900, refreshTtl: 1000,
  refreshStore: { async save() {}, async findValid() { return null; }, async revoke() {}, async revokeAllForUser() {} },
});
const authService = createAuthService({
  users: { async findByIdentifier() { return null; }, async findById() { return null; }, async applyFailedAttempt() {}, async resetFailedAttempts() {} },
  maxAttempts: 5,
});

// The world: tasks t1 (project P, live) and t2; a project channel c1 and a direct chat d1.
let accounts: Map<string, UserState>;
let taskViewers: Map<string, Set<string>>;
let convViewers: Map<string, Set<string>>;
let deadTasks: Set<string>;
let taskFiles: Map<string, string[]>;
let chatFiles: Map<string, FileChatRow[]>;
let pictures: Set<string>;
let storeAsked: string[];
let smallAsked: string[];
let smallWorks: boolean;
// 1.23.39 Upload folders: old names → new keys, people's companies, and the companies behind a file's rows.
let aliases: Map<string, string>;
let companiesOfUser: Map<string, string[]>;
let rowCompanies: Map<string, string[]>;
let app: FastifyInstance;
const links = createFileLinks({ secret: 'pf-route-access-secret' });

async function makeApp() {
  const a = await buildApp({ authService, tokenService });
  const access = createFileAccess({
    store: {
      async rowsOf(key) {
        storeAsked.push(key);
        return { taskIds: taskFiles.get(key) ?? [], chats: chatFiles.get(key) ?? [], ...(rowCompanies.has(key) ? { companyIds: rowCompanies.get(key)! } : {}) };
      },
      async aliasOf(key) { storeAsked.push(`alias:${key}`); return aliases.get(key) ?? null; },
      async isPublicPicture(url) { return pictures.has(url); },
      async taskIsLive(taskId) { return !deadTasks.has(taskId); },
    },
    canViewTask: async (userId, roles, taskId) => roles.includes('ADMIN') || (taskViewers.get(taskId)?.has(userId) ?? false),
    canSeeConversation: async (cid, userId) => convViewers.get(cid)?.has(userId) ?? false,
    companiesOf: async (userId) => companiesOfUser.get(userId) ?? [],
    // No memory between the steps of a test: each refusal reason is seen at once.
    classifyTtlMs: 0,
    decisionTtlMs: 0,
  });
  // A stand-in for the face route (registered first in server.ts): the deeper path is never this route's.
  a.get('/uploads/faces/*', async () => 'a face');
  await registerUploads(a, { root: dir, links, access, accountState: async (id) => accounts.get(id) ?? null, appUrl: 'https://task.example', smallCopies: { etag: (k) => `"s-${k}"`, get: async (k) => (smallAsked.push(k), smallWorks ? Buffer.from('small jpeg') : null) } });
  await a.ready();
  return a;
}

beforeEach(async () => {
  accounts = new Map([
    ['amal', { tokenVersion: 1, active: true, roles: ['EMPLOYEE'] }],
    ['basim', { tokenVersion: 0, active: true, roles: ['EMPLOYEE'] }],
    ['root', { tokenVersion: 0, active: true, roles: ['ADMIN'] }],
    ['client1', { tokenVersion: 0, active: true, roles: ['CLIENT'] }],
  ]);
  taskViewers = new Map([['t1', new Set(['amal', 'basim', 'client1'])]]);
  convViewers = new Map([['c1', new Set(['amal', 'client1'])], ['d1', new Set(['basim'])]]);
  deadTasks = new Set();
  taskFiles = new Map([['00000002-aaaa-4bbb-8ccc-7461736b6669.pdf', ['t1']], ['00000003-aaaa-4bbb-8ccc-7461736b7069.png', ['t1']]]);
  chatFiles = new Map([['00000004-aaaa-4bbb-8ccc-636861747069.png', [{ conversationId: 'c1', deleted: false }]], ['00000005-aaaa-4bbb-8ccc-646d66696c65.pdf', [{ conversationId: 'd1', deleted: false }]]]);
  pictures = new Set(['/uploads/00000009-aaaa-4bbb-8ccc-70686f746f30.png', '/uploads/0000000a-aaaa-4bbb-8ccc-6c6f676f3030.png']);
  storeAsked = [];
  smallAsked = [];
  smallWorks = true;
  aliases = new Map();
  companiesOfUser = new Map([['amal', ['coA']], ['basim', ['coB']]]);
  rowCompanies = new Map();
  app = await makeApp();
});

const amal = { id: 'amal', ver: 1 };
const get = (url: string, headers: Record<string, string> = {}) => app.inject({ method: 'GET', url, headers });

describe('a task or chat file without a working link: the plain page', () => {
  it('an unsigned address gets 403 and a short page that never says why', async () => {
    const res = await get('/uploads/00000002-aaaa-4bbb-8ccc-7461736b6669.pdf');
    expect(res.statusCode).toBe(403);
    expect(res.headers['content-type']).toBe('text/html; charset=utf-8');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-robots-tag']).toBe('noindex, nofollow');
    expect(res.headers['content-security-policy']).toMatch(/default-src 'none'/);
    expect(res.body).toContain('This file link no longer works');
    expect(res.body).toContain('Open the task or chat in MICO360 Tasks');
    expect(res.body).toMatch(/<meta name="viewport"/);
    expect(res.body).not.toMatch(/<script|<link|src=/i);
    expect(res.body).not.toMatch(/expired|removed|deleted|binned/i);
  });

  it('the same words for every reason', async () => {
    const unsigned = (await get('/uploads/00000003-aaaa-4bbb-8ccc-7461736b7069.png')).body;
    accounts.set('amal', { tokenVersion: 1, active: false, roles: ['EMPLOYEE'] });
    const inactive = await get(links.sign('00000003-aaaa-4bbb-8ccc-7461736b7069.png', amal));
    expect(inactive.statusCode).toBe(403);
    expect(inactive.body).toBe(unsigned);
  });

  it('HEAD is refused the same way', async () => {
    const res = await app.inject({ method: 'HEAD', url: '/uploads/00000002-aaaa-4bbb-8ccc-7461736b6669.pdf' });
    expect(res.statusCode).toBe(403);
    expect(res.body).toBe('');
  });
});

describe('a signed link for someone who can see the task or chat', () => {
  it('a task’s PDF: 200, the bytes, and today’s safe headers (a download, revalidated before each use)', async () => {
    const res = await get(links.sign('00000002-aaaa-4bbb-8ccc-7461736b6669.pdf', amal));
    expect(res.statusCode).toBe(200);
    expect(res.rawPayload.equals(PDF)).toBe(true);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-security-policy']).toMatch(/sandbox/);
    expect(res.headers['cache-control']).toBe('private, no-cache');
    expect(res.headers['cross-origin-resource-policy']).toBe('cross-origin');
    expect(res.headers['x-robots-tag']).toBe('noindex, nofollow');
    expect(res.headers['content-disposition']).toBe('attachment');
    expect(res.headers.etag).toBeTruthy();
  });

  it('a task’s picture shows in place (no attachment header)', async () => {
    const res = await get(links.sign('00000003-aaaa-4bbb-8ccc-7461736b7069.png', amal));
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('image/png');
    expect(res.headers['content-disposition']).toBeUndefined();
  });

  it('a chat picture for someone in the conversation', async () => {
    expect((await get(links.sign('00000004-aaaa-4bbb-8ccc-636861747069.png', amal))).statusCode).toBe(200);
  });

  it('HEAD and Range are checked and served', async () => {
    const head = await app.inject({ method: 'HEAD', url: links.sign('00000002-aaaa-4bbb-8ccc-7461736b6669.pdf', amal) });
    expect(head.statusCode).toBe(200);
    expect(Number(head.headers['content-length'])).toBe(PDF.length);
    const range = await get(links.sign('00000002-aaaa-4bbb-8ccc-7461736b6669.pdf', amal), { range: 'bytes=0-3' });
    expect(range.statusCode).toBe(206);
    expect(range.body).toBe('%PDF');
  });

  it('If-None-Match answers 304 only while the person may still open it', async () => {
    const url = links.sign('00000003-aaaa-4bbb-8ccc-7461736b7069.png', amal);
    const etag = String((await get(url)).headers.etag);
    expect((await get(url, { 'if-none-match': etag })).statusCode).toBe(304);
    taskViewers.get('t1')!.delete('amal');
    const after = await get(url, { 'if-none-match': etag });
    expect(after.statusCode).toBe(403);
  });

  it('a file still listed but gone from the disk is a 404, not an error', async () => {
    taskFiles.set('00000007-aaaa-4bbb-8ccc-6d697373696e.png', ['t1']);
    expect((await get(links.sign('00000007-aaaa-4bbb-8ccc-6d697373696e.png', amal))).statusCode).toBe(404);
  });

  it('a link made for a newer session than the remembered one works at once (a password just changed)', async () => {
    let fresh = 0;
    const a = await buildApp({ authService, tokenService });
    const access = createFileAccess({ store: { async rowsOf() { return { taskIds: ['t1'], chats: [] }; }, async isPublicPicture() { return false; }, async taskIsLive() { return true; } }, canViewTask: async () => true, canSeeConversation: async () => false });
    let remembered: UserState = { tokenVersion: 1, active: true, roles: ['EMPLOYEE'] };
    const now: UserState = { tokenVersion: 2, active: true, roles: ['EMPLOYEE'] };
    await registerUploads(a, { root: dir, links, access, accountState: async (_id, o) => { if (o?.fresh) { fresh++; remembered = now; } return remembered; } });
    expect((await a.inject({ method: 'GET', url: links.sign('00000003-aaaa-4bbb-8ccc-7461736b7069.png', { id: 'amal', ver: 2 }) })).statusCode).toBe(200);
    expect(fresh).toBe(1);
    // A made-up signature never costs a fresh read.
    const forged = links.sign('00000003-aaaa-4bbb-8ccc-7461736b7069.png', { id: 'amal', ver: 2 }).replace(/s=.{4}/, 's=AAAA');
    expect((await a.inject({ method: 'GET', url: forged })).statusCode).toBe(403);
    expect(fresh).toBe(1);
    await a.close();
  });
});

describe('each reason a link is refused (403)', () => {
  const pic = (who = amal) => get(links.sign('00000003-aaaa-4bbb-8ccc-7461736b7069.png', who));

  it('the account was deactivated', async () => {
    accounts.set('amal', { tokenVersion: 1, active: false, roles: ['EMPLOYEE'] });
    expect((await pic()).statusCode).toBe(403);
  });

  it('the session version changed (password change, sign out everywhere)', async () => {
    accounts.set('amal', { tokenVersion: 2, active: true, roles: ['EMPLOYEE'] });
    expect((await pic()).statusCode).toBe(403);
  });

  it('the person was removed from the project', async () => {
    taskViewers.get('t1')!.delete('amal');
    expect((await pic()).statusCode).toBe(403);
  });

  it('the task is in the Recycle Bin — for an administrator too', async () => {
    deadTasks.add('t1');
    expect((await pic()).statusCode).toBe(403);
    expect((await pic({ id: 'root', ver: 0 })).statusCode).toBe(403);
  });

  it('the project was deleted — for an administrator too', async () => {
    deadTasks.add('t1'); // taskIsLive is false for a task of a deleted project
    expect((await get(links.sign('00000002-aaaa-4bbb-8ccc-7461736b6669.pdf', { id: 'root', ver: 0 }))).statusCode).toBe(403);
  });

  it('not a participant of the direct chat', async () => {
    expect((await get(links.sign('00000005-aaaa-4bbb-8ccc-646d66696c65.pdf', amal))).statusCode).toBe(403);
    expect((await get(links.sign('00000005-aaaa-4bbb-8ccc-646d66696c65.pdf', { id: 'basim', ver: 0 }))).statusCode).toBe(200); // a participant
  });

  it('a client account named in the link (clients download through the Client portal only)', async () => {
    expect((await get(links.sign('00000003-aaaa-4bbb-8ccc-7461736b7069.png', { id: 'client1', ver: 0 }))).statusCode).toBe(403);
    expect((await get(links.sign('00000004-aaaa-4bbb-8ccc-636861747069.png', { id: 'client1', ver: 0 }))).statusCode).toBe(403);
  });

  it('an unknown person', async () => {
    expect((await get(links.sign('00000003-aaaa-4bbb-8ccc-7461736b7069.png', { id: 'nobody', ver: 0 }))).statusCode).toBe(403);
  });

  it('expired, changed, another person’s or another file’s link', async () => {
    const old = createFileLinks({ secret: 'pf-route-access-secret', now: () => Date.now() - 31 * 3600_000 });
    expect((await get(old.sign('00000003-aaaa-4bbb-8ccc-7461736b7069.png', amal))).statusCode).toBe(403);
    const good = links.sign('00000003-aaaa-4bbb-8ccc-7461736b7069.png', amal);
    expect((await get(good.replace('u=amal', 'u=basim'))).statusCode).toBe(403);
    expect((await get(good.replace('/00000003-aaaa-4bbb-8ccc-7461736b7069.png', '/00000002-aaaa-4bbb-8ccc-7461736b6669.pdf'))).statusCode).toBe(403);
    expect((await get(`${good}&u=amal`)).statusCode).toBe(403); // a part given twice
    const other = createFileLinks({ secret: 'another-secret' });
    expect((await get(other.sign('00000003-aaaa-4bbb-8ccc-7461736b7069.png', amal))).statusCode).toBe(403);
  });

  it('a deleted chat message’s file (rows not yet purged)', async () => {
    chatFiles.set('00000004-aaaa-4bbb-8ccc-636861747069.png', [{ conversationId: 'c1', deleted: true }]);
    expect((await get(links.sign('00000004-aaaa-4bbb-8ccc-636861747069.png', amal))).statusCode).toBe(403);
  });
});

describe('public pictures and everything else', () => {
  it('a current photo or logo opens with no link, as before (any query is harmless)', async () => {
    const res = await get('/uploads/00000009-aaaa-4bbb-8ccc-70686f746f30.png');
    expect(res.statusCode).toBe(200);
    expect(res.headers['cross-origin-resource-policy']).toBe('cross-origin');
    expect(res.headers['cache-control']).toBe('private, no-cache');
    expect((await get('/uploads/0000000a-aaaa-4bbb-8ccc-6c6f676f3030.png?v=2')).statusCode).toBe(200);
  });

  it('a replaced photo, an erased file or an orphan: 404, kept by no one', async () => {
    for (const name of ['00000001-aaaa-4bbb-8ccc-6f6c6470686f.png', '00000006-aaaa-4bbb-8ccc-6f727068616e.png', '00000000-aaaa-4bbb-8ccc-6e6f7468696e.png']) {
      const res = await get(`/uploads/${name}`);
      expect(res.statusCode, name).toBe(404);
      expect(res.headers['cache-control'], name).toBe('no-store');
      expect(res.headers['x-robots-tag'], name).toBe('noindex, nofollow');
    }
  });

  it('a deleted message’s file once its rows are purged: 404', async () => {
    chatFiles.delete('00000004-aaaa-4bbb-8ccc-636861747069.png');
    expect((await get(links.sign('00000004-aaaa-4bbb-8ccc-636861747069.png', amal))).statusCode).toBe(404);
  });

  it('bad names never reach the database: 404', async () => {
    for (const url of ['/uploads/%2e%2e', '/uploads/..%2Fsecret', '/uploads/a%5Cb.png', '/uploads/a%00b', '/uploads/%25', '/uploads/']) {
      const res = await get(url);
      expect(res.statusCode, url).toBe(404);
    }
    // A name longer than Fastify's parameter limit (100) is refused by Fastify itself (414) before the route.
    expect((await get(`/uploads/${'x'.repeat(201)}`)).statusCode).toBeGreaterThanOrEqual(404);
    expect(storedName('x'.repeat(201))).toBeNull();
    expect(storeAsked).toEqual([]);
  });

  it('face copies keep their own route', async () => {
    expect((await get('/uploads/faces/00000009-aaaa-4bbb-8ccc-70686f746f30.png.webp')).body).toBe('a face');
  });
});

describe('on a server that serves the web app too (the live site, the Windows server)', () => {
  it('the plain page keeps its own strict policy (no web-app script policy), and files still go out', async () => {
    const web = mkdtempSync(join(tmpdir(), 'pf-web-'));
    writeFileSync(join(web, 'index.html'), '<!doctype html><title>MICO360</title><div id="root"></div>');
    const { registerWebApp } = await import('../../lib/web-app');
    const a = await buildApp({ authService, tokenService });
    const access = createFileAccess({ store: { async rowsOf(k) { return { taskIds: k === '00000003-aaaa-4bbb-8ccc-7461736b7069.png' ? ['t1'] : [], chats: [] }; }, async isPublicPicture(u) { return u === '/uploads/00000009-aaaa-4bbb-8ccc-70686f746f30.png'; }, async taskIsLive() { return true; } }, canViewTask: async () => true, canSeeConversation: async () => false });
    await registerUploads(a, { root: dir, links, access, accountState: async (id) => accounts.get(id) ?? null });
    await registerWebApp(a, { root: web });
    await a.ready();
    const refused = await a.inject({ method: 'GET', url: '/uploads/00000003-aaaa-4bbb-8ccc-7461736b7069.png', headers: { host: 'task.example' } });
    expect(refused.statusCode).toBe(403);
    expect(refused.headers['content-security-policy']).toBe("default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    expect((await a.inject({ method: 'GET', url: links.sign('00000003-aaaa-4bbb-8ccc-7461736b7069.png', amal) })).statusCode).toBe(200);
    expect((await a.inject({ method: 'GET', url: '/uploads/00000009-aaaa-4bbb-8ccc-70686f746f30.png' })).statusCode).toBe(200);
    expect((await a.inject({ method: 'GET', url: '/uploads/00000008-aaaa-4bbb-8ccc-6e6f7468696e.png' })).statusCode).toBe(404);
    expect((await a.inject({ method: 'GET', url: '/', headers: { host: 'task.example' } })).statusCode).toBe(200);
    await a.close();
    rmSync(web, { recursive: true, force: true });
  });
});

// 27 Dec 2026, the Photos tab: a small copy is the same link with &small=1 — never without the same check.
describe('a small copy of a picture (&small=1)', () => {
  const PIC = '00000003-aaaa-4bbb-8ccc-7461736b7069.png';
  const small = (who = amal) => `${links.sign(PIC, who)}&small=1`;

  it('for someone who may open the picture: a JPEG, the same safe headers, and 304 when the browser has it', async () => {
    const res = await get(small());
    expect(res.statusCode).toBe(200);
    expect(res.body).toBe('small jpeg');
    expect(res.headers['content-type']).toBe('image/jpeg');
    expect(res.headers['cache-control']).toBe('private, no-cache');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-security-policy']).toMatch(/sandbox/);
    const again = await get(small(), { 'if-none-match': res.headers.etag as string });
    expect(again.statusCode).toBe(304);
    expect(again.body).toBe('');
    expect(smallAsked).toEqual([PIC]);
  });

  it('refused as the picture is: no link, someone removed (even with the browser’s own copy), a binned task, a client', async () => {
    const etag = { 'if-none-match': `"s-${PIC}"` };
    expect((await get(`/uploads/${PIC}?small=1`)).statusCode).toBe(403);
    expect((await get(small({ id: 'client1', ver: 0 }), etag)).statusCode).toBe(403);
    taskViewers.get('t1')!.delete('amal');
    expect((await get(small(), etag)).statusCode).toBe(403);
    taskViewers.get('t1')!.add('amal');
    deadTasks.add('t1');
    expect((await get(small(), etag)).statusCode).toBe(403);
    expect(smallAsked).toEqual([]);
  });

  it('the picture itself when no copy can be made, and for a file that isn’t a picture', async () => {
    smallWorks = false;
    const res = await get(small());
    expect(res.statusCode).toBe(200);
    expect(res.rawPayload.equals(PNG)).toBe(true);
    smallAsked = [];
    expect((await get(`${links.sign('00000002-aaaa-4bbb-8ccc-7461736b6669.pdf', amal)}&small=1`)).rawPayload.equals(PDF)).toBe(true);
    expect(smallAsked).toEqual([]);
  });
});

describe('logs never keep a link', () => {
  it('a failed file request is logged by its path alone (the signature would open the file)', async () => {
    const logged: unknown[] = [];
    const logger = { info() {}, warn() {}, debug() {}, error: (_m: string, meta?: unknown) => { logged.push(meta); } };
    const a = await buildApp({ authService, tokenService, logger: logger as never });
    const access = createFileAccess({ store: { async rowsOf() { throw new Error('database unreachable'); }, async isPublicPicture() { return false; }, async taskIsLive() { return true; } }, canViewTask: async () => true, canSeeConversation: async () => true });
    await registerUploads(a, { root: dir, links, access, accountState: async () => null });
    const url = links.sign('00000003-aaaa-4bbb-8ccc-7461736b7069.png', amal);
    const res = await a.inject({ method: 'GET', url });
    expect(res.statusCode).toBe(500);
    expect(JSON.stringify(logged)).toContain('/uploads/00000003-aaaa-4bbb-8ccc-7461736b7069.png');
    expect(JSON.stringify(logged)).not.toContain('s=');
    await a.close();
  });
});

// Review (1.23.29): /uploads has no API rate limit. Nonsense names and made-up links must not be a cheap way
// to make the server read its database.
describe('nonsense and floods', () => {
  it('a name that isn’t one this server stores (a random UUID and an extension) is 404 without asking the database', async () => {
    for (const name of ['photo.png', 'company-logo.png', '00000000-aaaa-4bbb-8ccc.png', 'zzzzzzzz-aaaa-4bbb-8ccc-000000000000.png']) {
      expect((await get(`/uploads/${name}`)).statusCode, name).toBe(404);
    }
    expect(storeAsked).toEqual([]);
    expect(storedName('3f2b9c1e-8d4a-4b7e-9f10-2a6c5d7e8f90')).toBe('3f2b9c1e-8d4a-4b7e-9f10-2a6c5d7e8f90'); // no extension
    expect(storedName('3f2b9c1e-8d4a-4b7e-9f10-2a6c5d7e8f90.JPEG')).toBe('3f2b9c1e-8d4a-4b7e-9f10-2a6c5d7e8f90.JPEG'); // v0.1.0: the uploader's own
  });

  it('one address that keeps getting names wrong or links refused waits a minute (429, no database work); others go on', async () => {
    let clock = Date.now();
    const a = await buildApp({ authService, tokenService });
    let reads = 0;
    const access = createFileAccess({ store: { async rowsOf(k) { reads++; return { taskIds: taskFiles.get(k) ?? [], chats: [] }; }, async isPublicPicture(u) { return pictures.has(u); }, async taskIsLive() { return true; } }, canViewTask: async (u) => u === 'amal', canSeeConversation: async () => false, classifyTtlMs: 0, decisionTtlMs: 0 });
    await registerUploads(a, { root: dir, links, access, accountState: async (id) => accounts.get(id) ?? null, refusalsPerMinute: 3, now: () => clock });
    const from = (ip: string, url: string) => a.inject({ method: 'GET', url, remoteAddress: ip });
    const taskPic = '00000003-aaaa-4bbb-8ccc-7461736b7069.png';
    // Plain unsigned addresses (stale pages) don't count: no link was tried.
    for (let i = 0; i < 5; i++) expect((await from('10.0.0.1', `/uploads/${taskPic}`)).statusCode).toBe(403);
    // Unknown names and refused links do.
    expect((await from('10.0.0.1', '/uploads/00000000-0000-4000-8000-000000000000.png')).statusCode).toBe(404);
    expect((await from('10.0.0.1', links.sign(taskPic, { id: 'basim', ver: 0 }))).statusCode).toBe(403);
    expect((await from('10.0.0.1', links.sign(taskPic, { id: 'nobody', ver: 0 }))).statusCode).toBe(403);
    const readsBefore = reads;
    const blocked = await from('10.0.0.1', links.sign(taskPic, amal));
    expect(blocked.statusCode).toBe(429);
    expect(blocked.headers['cache-control']).toBe('no-store');
    expect(blocked.headers['retry-after']).toBe('60');
    expect(reads).toBe(readsBefore);
    expect((await from('10.0.0.2', links.sign(taskPic, amal))).statusCode).toBe(200);
    clock += 60_001;
    expect((await from('10.0.0.1', links.sign(taskPic, amal))).statusCode).toBe(200);
    await a.close();
  });
});

// 1.23.39 Upload folders (design "Access" and "Old links").
describe('files in the new folders', () => {
  it('a task’s file in its company folder opens through its signed link, nested path and all', async () => {
    taskFiles.set(NESTED_PDF, ['t1']);
    rowCompanies.set(NESTED_PDF, ['coA']);
    const link = links.sign(NESTED_PDF, amal);
    expect(link.startsWith(`/uploads/${NESTED_PDF}?`)).toBe(true);
    const res = await get(link);
    expect(res.statusCode).toBe(200);
    expect(res.rawPayload.equals(PDF)).toBe(true);
    expect(res.headers['content-disposition']).toBe('attachment');
  });

  it('the company check: a path naming a company unrelated to the person and the file is refused (403)', async () => {
    taskFiles.set(NESTED_FOREIGN, ['t1']);
    rowCompanies.set(NESTED_FOREIGN, ['coA']);
    expect((await get(links.sign(NESTED_FOREIGN, amal))).statusCode).toBe(403);
    expect((await get(links.sign(NESTED_FOREIGN, { id: 'root', ver: 0 }))).statusCode).toBe(200);
  });

  it('a logo in the new folders is public, as before', async () => {
    pictures.add(`/uploads/${NESTED_LOGO}`);
    expect((await get(`/uploads/${NESTED_LOGO}`)).statusCode).toBe(200);
  });

  it('an old link (emails, PDFs, bookmarks) finds the moved file through the alias, with the same checks', async () => {
    const OLD = '0000000e-aaaa-4bbb-8ccc-6f6c646c696e.pdf';
    aliases.set(OLD, NESTED_PDF);
    taskFiles.set(NESTED_PDF, ['t1']);
    rowCompanies.set(NESTED_PDF, ['coA']);
    // A link signed for the old name before the move still works for someone who may open the task.
    const res = await get(links.sign(OLD, amal));
    expect(res.statusCode).toBe(200);
    expect(res.rawPayload.equals(PDF)).toBe(true);
    // Unsigned, or for someone who can't see the task: refused as before.
    expect((await get(`/uploads/${OLD}`)).statusCode).toBe(403);
    taskViewers.get('t1')!.delete('amal');
    expect((await get(links.sign(OLD, amal))).statusCode).toBe(403);
  });

  it('an old logo address in an email still shows the logo', async () => {
    const OLD = '0000000f-aaaa-4bbb-8ccc-6f6c646c6f67.png';
    aliases.set(OLD, NESTED_LOGO);
    pictures.add(`/uploads/${NESTED_LOGO}`);
    expect((await get(`/uploads/${OLD}`)).statusCode).toBe(200);
  });

  it('bad nested names never reach the database: 404', async () => {
    for (const url of [
      '/uploads/coA/2026/11/amal/task-files/../../../../../secret.pdf',
      '/uploads/coA/2026/11/amal/task-files/..%2F..%2Fsecret.pdf',
      '/uploads/coA%5C2026%5C11%5Camal%5Ctask-files%5C0000000b-aaaa-4bbb-8ccc-6e6573746564.pdf',
      '/uploads/coA/2026/11/amal/task-files/0000000b-aaaa-4bbb-8ccc-6e6573746564.pdf%00',
      '/uploads/coA/2026/11/amal/other/0000000b-aaaa-4bbb-8ccc-6e6573746564.pdf',
      '/uploads/coA/2026/13/amal/task-files/0000000b-aaaa-4bbb-8ccc-6e6573746564.pdf',
      '/uploads/coA/2026/11/amal/task-files/0000000b-aaaa-4bbb-8ccc-6e6573746564.pdf/x',
      '/uploads/coA/2026/11/am al/task-files/0000000b-aaaa-4bbb-8ccc-6e6573746564.pdf',
      '/uploads//coA/2026/11/amal/task-files/0000000b-aaaa-4bbb-8ccc-6e6573746564.pdf',
      `/uploads/${'a'.repeat(300)}`,
    ]) {
      const res = await get(url);
      expect(res.statusCode, url).toBe(404);
    }
    expect(storeAsked).toEqual([]);
  });
});

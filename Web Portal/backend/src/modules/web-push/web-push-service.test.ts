import { describe, it, expect, vi } from 'vitest';
import { createWebPushService, isAllowedPushEndpoint, pushPathFor } from './web-push-service';
import type { WebPushRepository, WebPushSubscriptionRecord } from './web-push-repository';
import type { VapidKeys, WebPushOutcome } from '../../lib/web-push';

const KEYS: VapidKeys = { publicKey: 'BPub', privateKey: 'priv' };
const EP = (n: string) => `https://fcm.googleapis.com/fcm/send/${n}`;

function memory(): WebPushRepository & { rows: (WebPushSubscriptionRecord & { userAgent: string | null })[]; live: Set<string> } {
  const rows: (WebPushSubscriptionRecord & { userAgent: string | null })[] = [];
  /** Live sign-ins as "userId/familyId". */
  const live = new Set<string>();
  let seq = 0;
  return {
    rows,
    live,
    async ownerOf(endpoint) {
      const r = rows.find((x) => x.endpoint === endpoint);
      return r ? { userId: r.userId, familyId: r.familyId } : null;
    },
    async signInLive(userId, familyId) {
      return familyId ? live.has(`${userId}/${familyId}`) : [...live].some((k) => k.startsWith(`${userId}/`));
    },
    async save(d) {
      const i = rows.findIndex((r) => r.endpoint === d.endpoint);
      const rec = { id: i >= 0 ? rows[i]!.id : `s${++seq}`, ...d };
      if (i >= 0) rows[i] = rec;
      else rows.push(rec);
    },
    async remove(userId, endpoint) {
      const i = rows.findIndex((r) => r.endpoint === endpoint && r.userId === userId);
      if (i >= 0) rows.splice(i, 1);
    },
    async removeEndpoint(endpoint) {
      const i = rows.findIndex((r) => r.endpoint === endpoint);
      if (i >= 0) rows.splice(i, 1);
    },
    async listForUser(userId) { return rows.filter((r) => r.userId === userId); },
    async removeForUser(userId) { const before = rows.length; for (let i = rows.length - 1; i >= 0; i--) if (rows[i]!.userId === userId) rows.splice(i, 1); return before - rows.length; },
  };
}

function make(outcomes: Record<string, WebPushOutcome> = {}) {
  const repo = memory();
  const sent: { endpoint: string; payload: unknown; opts: unknown }[] = [];
  const transport = { send: vi.fn(async (t: { endpoint: string }, payload: unknown, opts: unknown) => (sent.push({ endpoint: t.endpoint, payload, opts }), outcomes[t.endpoint] ?? 'sent')) };
  const svc = createWebPushService({ repository: repo, keys: async () => KEYS, transport: async () => transport });
  return { repo, svc, sent, transport };
}
const sub = (endpoint: string) => ({ endpoint, keys: { p256dh: 'p'.repeat(87), auth: 'a'.repeat(22) } });

describe('web push service', () => {
  it('hands out the public key only', async () => {
    const { svc } = make();
    expect(await svc.publicKey()).toBe('BPub');
  });

  it('saves a browser for the person and sign-in, and moves it when someone else signs in there after the first person’s sign-in ended', async () => {
    const { svc, repo } = make();
    repo.live.add('u1/fam-1');
    await svc.subscribe({ userId: 'u1', familyId: 'fam-1', userAgent: 'Chrome', subscription: sub(EP('a')) });
    repo.live.delete('u1/fam-1'); // u1 signed out (or their sign-in ran out)
    await svc.subscribe({ userId: 'u2', familyId: 'fam-2', userAgent: 'Chrome', subscription: sub(EP('a')) });
    expect(repo.rows).toHaveLength(1);
    expect(repo.rows[0]).toMatchObject({ userId: 'u2', familyId: 'fam-2' });
  });

  // Security review (Dec 2026): knowing someone's browser address must not take their notices away.
  it('refuses (409) to move a browser whose person is still signed in on it, and leaves their row as it was', async () => {
    const { svc, repo } = make();
    repo.live.add('u1/fam-1');
    await svc.subscribe({ userId: 'u1', familyId: 'fam-1', userAgent: 'Chrome', subscription: sub(EP('a')) });
    await expect(svc.subscribe({ userId: 'u2', familyId: 'fam-2', userAgent: 'Chrome', subscription: sub(EP('a')) })).rejects.toMatchObject({ status: 409 });
    expect(repo.rows).toHaveLength(1);
    expect(repo.rows[0]).toMatchObject({ userId: 'u1', familyId: 'fam-1' });
    // The same person saving again (a new sign-in on the same browser, fresh keys) is always fine.
    await svc.subscribe({ userId: 'u1', familyId: 'fam-9', userAgent: 'Chrome', subscription: sub(EP('a')) });
    expect(repo.rows[0]).toMatchObject({ userId: 'u1', familyId: 'fam-9' });
  });

  it('a row saved without a sign-in moves only once its person has no live sign-in at all', async () => {
    const { svc, repo } = make();
    repo.live.add('u1/fam-other');
    await svc.subscribe({ userId: 'u1', familyId: null, userAgent: null, subscription: sub(EP('a')) });
    await expect(svc.subscribe({ userId: 'u2', familyId: 'fam-2', userAgent: null, subscription: sub(EP('a')) })).rejects.toMatchObject({ status: 409 });
    repo.live.clear();
    await svc.subscribe({ userId: 'u2', familyId: 'fam-2', userAgent: null, subscription: sub(EP('a')) });
    expect(repo.rows[0]).toMatchObject({ userId: 'u2' });
  });

  it('refuses an address that is not a known push service (no requests to other places)', async () => {
    const { svc } = make();
    for (const bad of ['http://fcm.googleapis.com/x', 'https://127.0.0.1/x', 'https://localhost/x', 'https://evil.example/x', 'https://fcm.googleapis.com.evil.example/x', 'not a url']) {
      await expect(svc.subscribe({ userId: 'u1', familyId: null, userAgent: null, subscription: sub(bad) })).rejects.toMatchObject({ status: 400 });
    }
  });

  it('knows the browsers’ push services', () => {
    expect(isAllowedPushEndpoint('https://fcm.googleapis.com/fcm/send/x')).toBe(true);
    expect(isAllowedPushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/x')).toBe(true);
    expect(isAllowedPushEndpoint('https://wns2-par02p.notify.windows.com/w/?token=x')).toBe(true);
    expect(isAllowedPushEndpoint('https://web.push.apple.com/QW')).toBe(true);
    expect(isAllowedPushEndpoint('https://push.example/x')).toBe(false);
    // A stand-in named by the server (tests only) is allowed, http included.
    expect(isAllowedPushEndpoint('http://127.0.0.1:4999/push/1', ['127.0.0.1:4999'])).toBe(true);
    expect(isAllowedPushEndpoint('http://127.0.0.1:5000/push/1', ['127.0.0.1:4999'])).toBe(false);
  });

  it('removes only the person’s own subscription', async () => {
    const { svc, repo } = make();
    await svc.subscribe({ userId: 'u1', familyId: null, userAgent: null, subscription: sub(EP('a')) });
    await svc.unsubscribe('u2', EP('a'));
    expect(repo.rows).toHaveLength(1);
    await svc.unsubscribe('u1', EP('a'));
    expect(repo.rows).toHaveLength(0);
  });

  it('sends a notice to each of the person’s browsers; a gone one is removed', async () => {
    const { svc, repo, sent } = make({ [EP('dead')]: 'gone', [EP('busy')]: 'failed' });
    for (const n of ['live', 'dead', 'busy']) await svc.subscribe({ userId: 'u1', familyId: null, userAgent: null, subscription: sub(EP(n)) });
    await svc.subscribe({ userId: 'u2', familyId: null, userAgent: null, subscription: sub(EP('other')) });
    const count = await svc.sender.sendToUser('u1', { title: 'Task due today', body: 'NW-12 Pour slab', entityType: 'task', entityId: 't1', notificationId: 'n1', tag: 'due-t1', ttlSeconds: 3600 });
    expect(count).toBe(1);
    expect(sent.map((s) => s.endpoint).sort()).toEqual([EP('busy'), EP('dead'), EP('live')]);
    expect(sent[0]!.payload).toEqual({ title: 'Task due today', body: 'NW-12 Pour slab', url: '/my-tasks?task=t1', tag: 'due-t1', notificationId: 'n1' });
    expect(sent[0]!.opts).toEqual({ ttlSeconds: 3600, urgency: 'normal', topic: 'due-t1' });
    expect(repo.rows.map((r) => r.endpoint).sort()).toEqual([EP('busy'), EP('live'), EP('other')]);
  });

  it('a meeting reminder is urgent; nothing subscribed sends nothing', async () => {
    const { svc, sent } = make();
    expect(await svc.sender.sendToUser('u9', { title: 'x' })).toBe(0);
    await svc.subscribe({ userId: 'u1', familyId: null, userAgent: null, subscription: sub(EP('a')) });
    await svc.sender.sendToUser('u1', { title: 'Starts in 15 minutes', entityType: 'meeting', entityId: 'm1', channelId: 'meetings' });
    expect(sent[0]).toMatchObject({ payload: { url: '/meetings/m1' }, opts: { urgency: 'high' } });
  });

  it('a failure to read the keys never breaks the notice (best effort)', async () => {
    const repo = memory();
    await repo.save({ userId: 'u1', endpoint: EP('a'), p256dh: 'p', auth: 'a', familyId: null, userAgent: null });
    const svc = createWebPushService({ repository: repo, keys: async () => { throw new Error('db'); }, transport: async () => ({ send: async () => 'sent' as const }) });
    expect(await svc.sender.sendToUser('u1', { title: 'x' })).toBe(0);
  });
});

describe('pushPathFor', () => {
  it('a task opens in the task drawer, a meeting its page, anything else the Notifications page', () => {
    expect(pushPathFor('task', 't 1')).toBe('/my-tasks?task=t%201');
    expect(pushPathFor('Meeting', 'm1')).toBe('/meetings/m1');
    expect(pushPathFor('conversation', 'c1')).toBe('/chat?conversation=c1');
    expect(pushPathFor('project', 'p1')).toBe('/projects/p1');
    expect(pushPathFor('task', null)).toBe('/notifications');
    expect(pushPathFor(null, null)).toBe('/notifications');
  });
});

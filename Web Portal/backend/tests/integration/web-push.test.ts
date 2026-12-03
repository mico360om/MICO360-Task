import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { createPrismaWebPushRepository } from '../../src/modules/web-push/prisma-web-push-repository';
import { createVapidKeyStore, VAPID_SETTING_KEY } from '../../src/modules/web-push/vapid-key-store';
import { createSecretBox } from '../../src/modules/settings/secret-box';

// 1.28 Web Push on a real database (TEST_DATABASE_URL, migrations applied). Only this file's people
// (emails ending in @pcd-push.test) are made and removed; the VAPID setting row is put back as it was.
const prisma = new PrismaClient({ datasources: { db: { url: process.env.TEST_DATABASE_URL } } });
const repo = createPrismaWebPushRepository(prisma);
const box = createSecretBox([{ material: 'pcd-push-test', info: 'test' }]);
const DOMAIN = '@pcd-push.test';
const EP = (n: string) => `https://fcm.googleapis.com/fcm/send/pcd-push-${n}`;
let savedSetting: { value: unknown } | null = null;

const person = (name: string) => prisma.user.create({ data: { email: `${name}${DOMAIN}`, username: `pcd-push-${name}`, passwordHash: 'x', firstName: name, lastName: 'P' } });
const clean = () => prisma.user.deleteMany({ where: { email: { endsWith: DOMAIN } } });

beforeAll(async () => {
  await prisma.$connect();
  savedSetting = await prisma.systemSetting.findUnique({ where: { key: VAPID_SETTING_KEY } });
});
beforeEach(clean);
afterAll(async () => {
  await clean();
  await prisma.systemSetting.deleteMany({ where: { key: VAPID_SETTING_KEY } });
  if (savedSetting) await prisma.systemSetting.create({ data: { key: VAPID_SETTING_KEY, value: savedSetting.value as object } });
  await prisma.$disconnect();
});

describe('Prisma web push repository', () => {
  it('one row per browser; saving again moves it to whoever signed in there', async () => {
    const ada = await person('ada');
    const bob = await person('bob');
    await repo.save({ userId: ada.id, endpoint: EP('a'), p256dh: 'k1', auth: 'a1', familyId: 'fam-a', userAgent: 'Chrome' });
    await repo.save({ userId: bob.id, endpoint: EP('a'), p256dh: 'k2', auth: 'a2', familyId: 'fam-b', userAgent: 'Chrome' });
    expect(await repo.listForUser(ada.id)).toEqual([]);
    expect(await repo.listForUser(bob.id)).toEqual([expect.objectContaining({ endpoint: EP('a'), p256dh: 'k2', auth: 'a2', familyId: 'fam-b' })]);
  });

  it('a long endpoint is kept whole (looked up by its hash)', async () => {
    const ada = await person('ada');
    const long = EP('x'.repeat(1500));
    await repo.save({ userId: ada.id, endpoint: long, p256dh: 'k', auth: 'a', familyId: null, userAgent: null });
    expect((await repo.listForUser(ada.id))[0]!.endpoint).toBe(long);
    await repo.removeEndpoint(long);
    expect(await repo.listForUser(ada.id)).toEqual([]);
  });

  it('remove takes only the person’s own; removeForUser takes all of theirs', async () => {
    const ada = await person('ada');
    const bob = await person('bob');
    await repo.save({ userId: ada.id, endpoint: EP('a'), p256dh: 'k', auth: 'a', familyId: null, userAgent: null });
    await repo.save({ userId: ada.id, endpoint: EP('b'), p256dh: 'k', auth: 'a', familyId: null, userAgent: null });
    await repo.remove(bob.id, EP('a'));
    expect(await repo.listForUser(ada.id)).toHaveLength(2);
    await repo.remove(ada.id, EP('a'));
    expect((await repo.listForUser(ada.id)).map((s) => s.endpoint)).toEqual([EP('b')]);
    expect(await repo.removeForUser(ada.id)).toBe(1);
  });
});

describe('VAPID key store', () => {
  it('makes the key pair once, keeps the private key sealed, and gives the same pair every time', async () => {
    await prisma.systemSetting.deleteMany({ where: { key: VAPID_SETTING_KEY } });
    const a = createVapidKeyStore(prisma, box);
    const b = createVapidKeyStore(prisma, box);
    // Two servers asking at once still end up with one pair.
    const [k1, k2] = await Promise.all([a.keys(), b.keys()]);
    expect(k1).toEqual(k2);
    const row = await prisma.systemSetting.findUniqueOrThrow({ where: { key: VAPID_SETTING_KEY } });
    const value = row.value as { publicKey: string; privateKey: string };
    expect(value.publicKey).toBe(k1.publicKey);
    expect(value.privateKey.startsWith('enc:v1:')).toBe(true);
    expect(JSON.stringify(row.value)).not.toContain(k1.privateKey);
    expect(await createVapidKeyStore(prisma, box).keys()).toEqual(k1);
  });

  it('a pair whose sealed half can no longer be opened (the secret key changed) is replaced, and old subscriptions go', async () => {
    const ada = await person('ada');
    await repo.save({ userId: ada.id, endpoint: EP('old'), p256dh: 'k', auth: 'a', familyId: null, userAgent: null });
    const before = await createVapidKeyStore(prisma, box).keys();
    const otherBox = createSecretBox([{ material: 'a-different-secret', info: 'test' }]);
    let replaced = 0;
    const store = createVapidKeyStore(prisma, otherBox, { onReplaced: async () => { replaced++; await prisma.webPushSubscription.deleteMany({ where: { userId: ada.id } }); } });
    const after = await store.keys();
    expect(after.publicKey).not.toBe(before.publicKey);
    expect(replaced).toBe(1);
    expect(await repo.listForUser(ada.id)).toEqual([]);
    expect(await createVapidKeyStore(prisma, otherBox).keys()).toEqual(after);
  });
});

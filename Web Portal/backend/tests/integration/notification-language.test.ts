import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createPrismaNotificationRepository } from '../../src/modules/notifications/prisma-notification-repository';
import { createNotificationService } from '../../src/modules/notifications/notification-service';
import { createPrismaUserLang } from '../../src/lib/prisma-user-lang';
import { createPrismaClient } from '../../src/lib/prisma-adapter';

// Arabic version, stage E: a notice is stored with its catalog keys (notifications.textKeys) and drawn in each
// reader's language (User.locale); an older row without keys shows its English. Requires TEST_DATABASE_URL with
// migrations applied. Only this file's people (@nlang.test) are made and removed.
const prisma = createPrismaClient(process.env.TEST_DATABASE_URL);
const userLang = createPrismaUserLang(prisma, 0);
const repo = createPrismaNotificationRepository(prisma);
const svc = createNotificationService({ notifications: repo, langOf: userLang.byId });
const DOMAIN = '@nlang.test';
let arabic: string;
let english: string;

async function clean() {
  const ids = (await prisma.user.findMany({ where: { email: { endsWith: DOMAIN } }, select: { id: true } })).map((u) => u.id);
  await prisma.notification.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
}

beforeAll(async () => {
  await prisma.$connect();
  await clean();
  const person = (name: string, locale: string) => prisma.user.create({ data: { email: `${name}${DOMAIN}`, username: `nlang-${name}`, passwordHash: 'x', firstName: name, lastName: 'T', locale } });
  arabic = (await person('noor', 'ar')).id;
  english = (await person('acme', 'en')).id;
});
afterAll(async () => {
  await clean();
  await prisma.$disconnect();
});

describe('notices in each reader’s language', () => {
  it('stores the keys; Arabic for an Arabic reader, English unchanged for an English one', async () => {
    const title = 'A task was restored from the Recycle Bin';
    await svc.notify({ userId: arabic, type: 'TASK_STATUS', title, body: 'MICO-7 · Fix the door' });
    await svc.notify({ userId: english, type: 'TASK_STATUS', title, body: 'MICO-7 · Fix the door' });
    const row = await prisma.notification.findFirst({ where: { userId: arabic } });
    expect(row?.title).toBe(title);
    expect(row?.textKeys).toMatchObject({ t: { k: title } });
    const ar = (await svc.listPage(arabic)).data[0]!;
    expect(ar.title).not.toBe(title);
    expect(ar.title).toMatch(/[\u0600-\u06FF]/);
    expect(ar.body).toBe('MICO-7 · Fix the door');
    expect((ar as { textKeys?: unknown }).textKeys).toBeUndefined();
    expect((await svc.listPage(english)).data[0]!.title).toBe(title);
    // The page's own language (X-Lang) wins over the account's.
    expect((await svc.listPage(arabic, undefined, {}, 'en')).data[0]!.title).toBe(title);
  });

  it('an older notice without keys shows its English to everyone', async () => {
    await prisma.notification.create({ data: { userId: arabic, type: 'TASK_STATUS', title: 'A task was restored from the Recycle Bin', createdAt: new Date(Date.UTC(2020, 0, 1)) } });
    const rows = (await svc.listPage(arabic)).data;
    expect(rows.at(-1)!.title).toBe('A task was restored from the Recycle Bin');
  });

  it('a person’s language by address (emails), English for an address that is nobody’s', async () => {
    expect(await userLang.byEmail(`NOOR${DOMAIN}`)).toBe('ar');
    expect(await userLang.byEmail(`acme${DOMAIN}`)).toBe('en');
    expect(await userLang.byEmail('nobody@contoso.test')).toBe('en');
  });
});

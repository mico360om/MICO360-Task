import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { createPrismaUserRepository } from '../../src/modules/auth/prisma-user-repository';
import { hashPassword } from '../../src/lib/password';
import { createPrismaClient } from '../../src/lib/prisma-adapter';

// Requires a running MySQL (TEST_DATABASE_URL) with migrations applied.
const prisma = createPrismaClient(process.env.TEST_DATABASE_URL);
const repo = createPrismaUserRepository(prisma);

beforeAll(async () => {
  await prisma.$connect();
});
afterAll(async () => {
  await prisma.$disconnect();
});
// Only this file's own account is removed (its roles and tokens go with it, cascade). It used to empty the whole
// users table, which failed ("Foreign key constraint violated on the fields: createdById") whenever any other file
// had left a user who created something — after a worker crash, or when the runner put a file before this one
// whose rows were still there — and wiped everyone else's sign-in data too.
const OWN = { OR: [{ email: 'ada@mico360.test' }, { username: 'ada' }] };
async function clean() {
  await prisma.user.deleteMany({ where: OWN });
}
beforeEach(clean);
afterAll(clean);

async function seedUser(overrides: Record<string, unknown> = {}) {
  return prisma.user.create({
    data: {
      email: 'ada@mico360.test',
      username: 'ada',
      passwordHash: await hashPassword('CorrectHorse1'),
      firstName: 'Ada',
      lastName: 'Lovelace',
      ...overrides,
    },
  });
}

describe('PrismaAuthUserRepository (integration)', () => {
  it('cleans up only its own account: someone else, and what they created, stay', async () => {
    const grace = await prisma.user.create({ data: { email: 'grace@auth-repo.test', username: 'grace-auth-repo', passwordHash: 'x', firstName: 'Grace', lastName: 'Hopper' } });
    // A project Grace created: its creator link (no cascade) is what made emptying the users table fail.
    const project = await prisma.project.create({ data: { code: 'ARTP', name: 'Auth repo test project', createdById: grace.id } });
    try {
      await seedUser();
      await clean();
      expect(await prisma.user.findUnique({ where: { id: grace.id } })).not.toBeNull();
      expect(await repo.findByIdentifier('ada')).toBeNull();
    } finally {
      await prisma.project.delete({ where: { id: project.id } });
      await prisma.user.delete({ where: { id: grace.id } });
    }
  });

  it('finds a user by email', async () => {
    await seedUser();
    const u = await repo.findByIdentifier('ada@mico360.test');
    expect(u?.username).toBe('ada');
  });

  it('finds a user by username', async () => {
    await seedUser();
    const u = await repo.findByIdentifier('ada');
    expect(u?.email).toBe('ada@mico360.test');
  });

  it('returns null for an unknown identifier', async () => {
    await seedUser();
    expect(await repo.findByIdentifier('nobody')).toBeNull();
  });

  it('applies a failed attempt and locks the account', async () => {
    const user = await seedUser({ failedLoginAttempts: 4 });
    const until = new Date(Date.now() + 15 * 60_000);
    expect(await repo.applyFailedAttempt(user.id, 5, until, 4)).toBe(true);
    const reloaded = await repo.findByIdentifier('ada');
    expect(reloaded?.failedLoginAttempts).toBe(5);
    expect(reloaded?.lockedUntil?.getTime()).toBe(until.getTime());
  });

  it('refuses a failed attempt whose expected counter is stale (parallel guess)', async () => {
    const user = await seedUser({ failedLoginAttempts: 2 });
    expect(await repo.applyFailedAttempt(user.id, 2, null, 1)).toBe(false);
    expect((await repo.findByIdentifier('ada'))?.failedLoginAttempts).toBe(2);
  });

  it('resets failed attempts and clears the lock', async () => {
    const user = await seedUser({ failedLoginAttempts: 3 });
    await repo.resetFailedAttempts(user.id);
    const reloaded = await repo.findByIdentifier('ada');
    expect(reloaded?.failedLoginAttempts).toBe(0);
    expect(reloaded?.lockedUntil).toBeNull();
  });
});

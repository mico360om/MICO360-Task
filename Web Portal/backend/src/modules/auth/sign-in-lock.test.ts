import { describe, it, expect, beforeEach } from 'vitest';
import { hashPassword } from '../../lib/password';
import { createAuthService } from './auth-service';
import { createAddressLocks } from '../../lib/address-locks';
import type { AuthUser, AuthUserRepository } from './user-repository';
import { AccountLockedError, InvalidCredentialsError } from './errors';

// Security audit 1.51.1: 5 wrong passwords from anyone used to lock the account for everyone (admins included), and
// "locked" was only ever said for real accounts. Now a lock first holds the address that guessed; the whole account
// locks only after many more failures; an unknown name answers exactly as a real one.
function makeRepo(users: AuthUser[]): AuthUserRepository & { get(id: string): AuthUser } {
  const byId = new Map(users.map((u) => [u.id, { ...u }]));
  return {
    get: (id) => byId.get(id)!,
    async findByIdentifier(identifier) {
      for (const u of byId.values()) if (u.email === identifier || u.username === identifier) return { ...u };
      return null;
    },
    async findById(id) {
      const u = byId.get(id);
      return u ? { ...u } : null;
    },
    async applyFailedAttempt(userId, attempts, lockedUntil, expected) {
      const u = byId.get(userId)!;
      if (expected !== undefined && u.failedLoginAttempts !== expected) return false;
      u.failedLoginAttempts = attempts;
      if (lockedUntil) u.lockedUntil = lockedUntil;
      return true;
    },
    async resetFailedAttempts(userId) {
      const u = byId.get(userId)!;
      u.failedLoginAttempts = 0;
      u.lockedUntil = null;
    },
  };
}

let passwordHash: string;
beforeEach(async () => {
  passwordHash = await hashPassword('CorrectHorse1');
});
const user = (): AuthUser => ({
  id: 'u1', email: 'ada@mico360.test', username: 'ada', passwordHash, status: 'ACTIVE', failedLoginAttempts: 0, lockedUntil: null,
  tokenVersion: 0, firstName: 'Ada', lastName: 'Test', roles: ['ADMIN'],
} as unknown as AuthUser);

const setup = () => {
  let t = new Date('2026-12-22T08:00:00Z');
  const now = () => t;
  const repo = makeRepo([user()]);
  const svc = createAuthService({ users: repo, maxAttempts: 5, lockMinutes: 15, now, addressLocks: createAddressLocks({ max: 5, lockMinutes: 15, now }), accountMaxAttempts: 50 });
  return { svc, repo, later: (ms: number) => (t = new Date(t.getTime() + ms)) };
};
const tryAs = (svc: ReturnType<typeof createAuthService>, id: string, pw: string, from: string) => svc.login(id, pw, from).then(() => 'ok', (e) => e);

describe('sign-in locks', () => {
  it('5 wrong passwords from one address lock that address only: the owner still signs in from theirs', async () => {
    const { svc } = setup();
    for (let i = 0; i < 4; i++) expect(await tryAs(svc, 'ada', 'wrong', '203.0.113.9')).toBeInstanceOf(InvalidCredentialsError);
    expect(await tryAs(svc, 'ada', 'wrong', '203.0.113.9')).toBeInstanceOf(AccountLockedError);
    expect(await tryAs(svc, 'ada', 'CorrectHorse1', '203.0.113.9')).toBeInstanceOf(AccountLockedError);
    expect(await tryAs(svc, 'ada', 'CorrectHorse1', '198.51.100.7')).toBe('ok');
  });

  it('the address lock ends by itself', async () => {
    const { svc, later } = setup();
    for (let i = 0; i < 5; i++) await tryAs(svc, 'ada', 'wrong', '203.0.113.9');
    later(16 * 60_000);
    expect(await tryAs(svc, 'ada', 'CorrectHorse1', '203.0.113.9')).toBe('ok');
  });

  it('an unknown name answers exactly like a real one, lock included', async () => {
    const { svc } = setup();
    const real: string[] = [];
    const fake: string[] = [];
    for (let i = 0; i < 6; i++) real.push((await tryAs(svc, 'ada', 'wrong', '203.0.113.1')).constructor.name);
    for (let i = 0; i < 6; i++) fake.push((await tryAs(svc, 'nobody', 'wrong', '203.0.113.2')).constructor.name);
    expect(fake).toEqual(real);
  });

  it('the whole account still locks after many failures from many addresses', async () => {
    const { svc, repo } = setup();
    for (let a = 0; a < 10; a++) for (let i = 0; i < 5; i++) await tryAs(svc, 'ada', 'wrong', `192.0.2.${a}`);
    expect(repo.get('u1').lockedUntil).not.toBeNull();
    expect(await tryAs(svc, 'ada', 'CorrectHorse1', '198.51.100.7')).toBeInstanceOf(AccountLockedError);
  });

  it('a right password clears that address\'s failures', async () => {
    const { svc } = setup();
    for (let i = 0; i < 4; i++) await tryAs(svc, 'ada', 'wrong', '203.0.113.9');
    expect(await tryAs(svc, 'ada', 'CorrectHorse1', '203.0.113.9')).toBe('ok');
    for (let i = 0; i < 4; i++) expect(await tryAs(svc, 'ada', 'wrong', '203.0.113.9')).toBeInstanceOf(InvalidCredentialsError);
  });
});

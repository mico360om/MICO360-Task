import type { Prisma, PrismaClient } from '@prisma/client';
import { generateVapidKeys, type VapidKeys } from '../../lib/web-push';
import type { SecretBox } from '../settings/secret-box';

/** system_settings row holding the VAPID pair: the public key plain, the private key sealed (never logged). */
export const VAPID_SETTING_KEY = 'webPush.vapid';

function isUniqueViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === 'P2002';
}

/**
 * 1.28 The server's VAPID key pair, made the first time it is needed and kept for good (a new pair would
 * silently stop every browser's subscription). Two servers starting at once agree on the first one written.
 */
export function createVapidKeyStore(
  prisma: Pick<PrismaClient, 'systemSetting'>,
  box: Pick<SecretBox, 'encrypt' | 'decrypt'>,
  opts: { onReplaced?: () => Promise<unknown>; logger?: { warn(msg: string, ctx?: Record<string, unknown>): void } } = {},
) {
  let cached: Promise<VapidKeys> | null = null;

  /** The stored pair; 'unreadable' when its sealed half can't be opened (the server's secret key changed). */
  const read = async (): Promise<VapidKeys | null | 'unreadable'> => {
    const row = await prisma.systemSetting.findUnique({ where: { key: VAPID_SETTING_KEY } });
    const v = row?.value as { publicKey?: unknown; privateKey?: unknown } | null | undefined;
    if (!v || typeof v.publicKey !== 'string' || typeof v.privateKey !== 'string') return null;
    try {
      return { publicKey: v.publicKey, privateKey: box.decrypt(v.privateKey) };
    } catch {
      return 'unreadable';
    }
  };

  async function load(): Promise<VapidKeys> {
    const existing = await read();
    if (existing === 'unreadable') {
      // The secret key (SECRETS_ENCRYPTION_KEY / JWT_ACCESS_SECRET) changed: the old pair is lost for good.
      // A new pair replaces it; every subscription made with the old one is useless and is removed (each
      // browser subscribes again with the new key at its next page load).
      const made = generateVapidKeys();
      const value = { publicKey: made.publicKey, privateKey: box.encrypt(made.privateKey) } as Prisma.InputJsonValue;
      await prisma.systemSetting.update({ where: { key: VAPID_SETTING_KEY }, data: { value } });
      opts.logger?.warn('web push: the stored key pair could not be opened (the secret key changed); a new pair was made');
      await opts.onReplaced?.();
      return made;
    }
    if (existing) return existing;
    const made = generateVapidKeys();
    try {
      await prisma.systemSetting.create({
        data: { key: VAPID_SETTING_KEY, value: { publicKey: made.publicKey, privateKey: box.encrypt(made.privateKey) } as Prisma.InputJsonValue },
      });
      return made;
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      const theirs = await read();
      if (!theirs || theirs === 'unreadable') throw err;
      return theirs;
    }
  }

  return {
    keys(): Promise<VapidKeys> {
      cached ??= load().catch((err) => {
        cached = null; // try again next time
        throw err;
      });
      return cached;
    },
  };
}

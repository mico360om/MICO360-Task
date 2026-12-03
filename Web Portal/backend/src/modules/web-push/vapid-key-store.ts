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
export function createVapidKeyStore(prisma: Pick<PrismaClient, 'systemSetting'>, box: Pick<SecretBox, 'encrypt' | 'decrypt'>) {
  let cached: Promise<VapidKeys> | null = null;

  const read = async (): Promise<VapidKeys | null> => {
    const row = await prisma.systemSetting.findUnique({ where: { key: VAPID_SETTING_KEY } });
    const v = row?.value as { publicKey?: unknown; privateKey?: unknown } | null | undefined;
    if (!v || typeof v.publicKey !== 'string' || typeof v.privateKey !== 'string') return null;
    return { publicKey: v.publicKey, privateKey: box.decrypt(v.privateKey) };
  };

  async function load(): Promise<VapidKeys> {
    const existing = await read();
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
      if (!theirs) throw err;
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

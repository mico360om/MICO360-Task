/**
 * Arabic version, stage E (Dec 2026): a person's language (User.locale) by id or by email address, kept a few
 * seconds. Everything the server sends a person — an email, a notice, an SMS — is in THEIR language (the recipient
 * chooses, not the sender); an address that isn't a person's account (a guest, an outside contact) gets English.
 */
import type { PrismaClient } from '@prisma/client';
import { createUserLangLookup, type UserLangLookup } from './request-lang';
import { isLang, type Lang } from './i18n-core';

export interface UserLang {
  byId: UserLangLookup;
  byEmail(email: string): Promise<Lang>;
}

export function createPrismaUserLang(prisma: Pick<PrismaClient, 'user'>, ttlMs = 15_000): UserLang {
  const byId = createUserLangLookup(async (id) => (await prisma.user.findUnique({ where: { id }, select: { locale: true } }))?.locale, ttlMs);
  const byEmailLookup = createUserLangLookup(async (email) => {
    const u = await prisma.user.findFirst({ where: { email: { equals: email } }, select: { locale: true } });
    return u?.locale ?? null;
  }, ttlMs);
  return {
    byId,
    byEmail: async (email) => {
      const e = email.trim().toLowerCase();
      if (!e) return 'en';
      const lang = await byEmailLookup(e);
      return isLang(lang) ? lang : 'en';
    },
  };
}

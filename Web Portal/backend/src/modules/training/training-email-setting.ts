import type { PrismaClient } from '@prisma/client';
import { readSetting, writeSetting } from './prisma-training-store';

/** Learning Hub tracking (owner, 28 Dec 2026): the site's emails about mandatory courses that are due or overdue. On unless an administrator turned them off. */
export const MANDATORY_EMAILS_KEY = 'training.mandatoryEmails';

export async function mandatoryEmailsOn(prisma: PrismaClient): Promise<boolean> {
  return (await readSetting<{ on?: unknown }>(prisma, MANDATORY_EMAILS_KEY))?.on !== false;
}

export const setMandatoryEmails = (prisma: PrismaClient, on: boolean): Promise<void> => writeSetting(prisma, MANDATORY_EMAILS_KEY, { on });

/**
 * Arabic version, stage E (Dec 2026): a notice in its reader's language.
 *
 * Notices are written in English where they happen (53 places). When one is stored, its title and body are also kept
 * as catalog keys + values (`textKeys`, lib/server-i18n describeText), so each reader — the bell, the Notifications
 * page, the phone push, the live pop-up — gets them in their own language, even after switching. A notice stored
 * before this (no keys), or a sentence the catalog doesn't know, shows its English.
 */
import { describeText, renderDescribed, translateParts, translateText, type DescribedText } from '../../lib/server-i18n';
import type { Lang } from '../../lib/i18n-core';

export interface NoticeKeys {
  t?: DescribedText;
  b?: DescribedText;
}

/** The keys to keep with a new notice (null: nothing known — it stays English for everyone). */
export function noticeKeys(title: string, body: string | null | undefined): NoticeKeys | null {
  const t = describeText(title);
  const b = describeText(body);
  if (!t && !b) return null;
  return { ...(t ? { t } : {}), ...(b ? { b } : {}) };
}

/** A stored value read back as keys (anything else: none). */
export function asNoticeKeys(v: unknown): NoticeKeys | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const ok = (d: unknown): d is DescribedText => !!d && typeof d === 'object' && typeof (d as DescribedText).k === 'string';
  const t = ok(o.t) ? o.t : undefined;
  const b = ok(o.b) ? o.b : undefined;
  return t || b ? { ...(t ? { t } : {}), ...(b ? { b } : {}) } : null;
}

/** A notice's title and body for a reader in `lang` (its stored English when it has no keys). */
export function noticeIn<N extends { title: string; body?: string | null; textKeys?: NoticeKeys | null }>(n: N, lang: Lang): N {
  if (lang === 'en' || !n.textKeys) return n;
  const k = n.textKeys;
  return {
    ...n,
    title: k.t ? renderDescribed(k.t, lang) : n.title,
    body: k.b ? renderDescribed(k.b, lang) : n.body,
  };
}

/** A notice that was never stored (a held push or email, a test): translated from its English as it is. */
export function noticeTextIn(title: string, body: string | null | undefined, lang: Lang): { title: string; body: string | null } {
  return { title: translateText(title, lang), body: body ? translateText(body, lang) : (body ?? null) };
}

/** A push sender whose pushes are put in each person's language first (held pushes released later: English inside). */
export function pushInLanguage<P extends { sendToUser(userId: string, n: { title: string; body?: string | null }): Promise<number> }>(push: P, langOf: (userId: string) => Promise<Lang>): P {
  return {
    ...push,
    sendToUser: async (userId: string, n: { title: string; body?: string | null }) => {
      const lang = await langOf(userId).catch(() => 'en' as const);
      if (lang === 'en') return push.sendToUser(userId, n);
      return push.sendToUser(userId, { ...n, title: translateText(n.title, lang), body: n.body ? translateParts(n.body, lang) : (n.body ?? null) });
    },
  } as P;
}

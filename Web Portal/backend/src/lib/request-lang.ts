/**
 * Arabic version, stage E (Dec 2026): the language a request is answered in, and its error messages in it.
 *
 * Whose language: the website says which it is showing (`X-Lang: ar`, sent with every request — also before
 * sign-in); otherwise the signed-in person's own (User.locale — the phone app and the extension don't send one);
 * otherwise the browser's first Accept-Language; otherwise English. The answer's `error.message` is put in that
 * language (lib/server-i18n.ts); `error.code` and the rest stay as they were, so nothing that reads codes changes.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { isLang, type Lang } from './i18n-core';
import { translateText } from './server-i18n';

export const LANG_HEADER = 'x-lang';

/** The first language of an Accept-Language header we have ("ar-OM,ar;q=0.9,en" → ar). */
export function acceptLanguage(header: string | string[] | undefined): Lang | null {
  const v = Array.isArray(header) ? header[0] : header;
  if (!v) return null;
  const first = v.split(',')[0]?.trim().toLowerCase().split(/[-;]/)[0];
  return isLang(first) ? first : null;
}

/** A person's language by id, kept a few seconds (an error answer shouldn't cost a database read each time). */
export interface UserLangLookup {
  (userId: string): Promise<Lang>;
  /** Their language changed (Settings): forget the kept one. */
  forget(userId: string): void;
}

export function createUserLangLookup(read: (userId: string) => Promise<string | null | undefined>, ttlMs = 15_000, now = () => Date.now()): UserLangLookup {
  const kept = new Map<string, { lang: Lang; at: number }>();
  const lookup = (async (userId: string) => {
    const k = kept.get(userId);
    if (k && now() - k.at < ttlMs) return k.lang;
    let lang: Lang = 'en';
    try {
      const v = await read(userId);
      if (isLang(v)) lang = v;
    } catch {
      /* English when it can't be read */
    }
    if (kept.size > 5000) kept.clear();
    kept.set(userId, { lang, at: now() });
    return lang;
  }) as UserLangLookup;
  lookup.forget = (userId) => void kept.delete(userId);
  return lookup;
}

/** The language the page that sent this request shows (X-Lang), when it says. */
export function saidLang(req: FastifyRequest): Lang | undefined {
  const said = req.headers[LANG_HEADER];
  const s = Array.isArray(said) ? said[0] : said;
  return isLang(s) ? s : undefined;
}

/** The language to answer this request in. */
export async function requestLang(req: FastifyRequest, userLang?: (userId: string) => Promise<Lang>): Promise<Lang> {
  const said = req.headers[LANG_HEADER];
  const s = Array.isArray(said) ? said[0] : said;
  if (isLang(s)) return s;
  if (req.user?.id && userLang) return userLang(req.user.id);
  return acceptLanguage(req.headers['accept-language']) ?? 'en';
}

/** Error answers (status ≥ 400, JSON with error.message) in the request's language. */
export function translateErrorAnswers(app: FastifyInstance, userLang?: (userId: string) => Promise<Lang>): void {
  app.addHook('onSend', async (req, reply, payload) => {
    if (reply.statusCode < 400 || typeof payload !== 'string' || !payload.includes('"message"')) return payload;
    const type = String(reply.getHeader('content-type') ?? '');
    if (!type.includes('json')) return payload;
    const lang = await requestLang(req, userLang);
    if (lang === 'en') return payload;
    try {
      const body = JSON.parse(payload) as { error?: { message?: unknown } };
      if (!body?.error || typeof body.error.message !== 'string') return payload;
      const message = translateText(body.error.message, lang);
      if (message === body.error.message) return payload;
      body.error.message = message;
      return JSON.stringify(body);
    } catch {
      return payload;
    }
  });
}

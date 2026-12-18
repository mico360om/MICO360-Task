import { currentLang, type Lang } from './i18n';

const cache = new Map<string, string>();

/**
 * A time zone as people read it (speed pass, Dec 2026 — the Arabic check found "Asia/Muscat" in English on Arabic
 * pages): in Arabic, the zone's own name from the browser ("توقيت الخليج"); in English, the zone as the site has
 * always written it. Only for showing — the stored value never changes. A zone the browser doesn't know stays as
 * written.
 */
export function zoneName(timeZone: string, lang: Lang = currentLang()): string {
  if (!timeZone || lang !== 'ar') return timeZone;
  const key = `${lang}|${timeZone}`;
  const known = cache.get(key);
  if (known !== undefined) return known;
  let name = timeZone;
  try {
    name = new Intl.DateTimeFormat(lang, { timeZone, timeZoneName: 'longGeneric' }).formatToParts(new Date()).find((p) => p.type === 'timeZoneName')?.value ?? timeZone;
  } catch {
    /* not a zone this browser knows */
  }
  cache.set(key, name);
  return name;
}

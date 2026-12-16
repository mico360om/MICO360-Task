/**
 * Arabic version, stage E (Dec 2026): a project's health in its reader's language.
 *
 * Health is worked out once per project and kept for everyone (health-service.ts), in English; each answer puts the
 * reasons and risks in the reader's language at read time, through the catalog's patterns
 * (locales/ar/e-sentences.json). English is returned untouched (the same objects).
 */
import type { Lang } from '../../lib/i18n-core';
import { sentenceIn } from '../../lib/reader-sentences';
import type { RagReason } from '../management/management-rules';
import type { CardHealth, ProjectHealthDetail } from './health-service';

/** The health reasons (the mark's "why") in a language. */
export function reasonsIn<R extends Pick<RagReason, 'text'>>(reasons: R[], lang: Lang): R[] {
  if (lang === 'en') return reasons;
  return reasons.map((r) => ({ ...r, text: sentenceIn(r.text, lang) }));
}

/**
 * The "no one assigned" risk's detail is a list ("ACME-3 is due today; ACME-7 is 2 days late; and 3 more."): each
 * part on its own.
 */
function listIn(detail: string, lang: Lang): string {
  const whole = sentenceIn(detail, lang);
  if (whole !== detail) return whole;
  const body = detail.endsWith('.') ? detail.slice(0, -1) : detail;
  const parts = body.split('; ');
  const out = parts.map((p) => sentenceIn(p, lang));
  if (out.every((p, i) => p === parts[i])) return detail;
  return `${out.join('؛ ')}.`;
}

/** A risk's title and explanation in a language. */
export function riskIn<R extends { title: string; detail?: string }>(r: R, lang: Lang): R {
  if (lang === 'en') return r;
  const out = { ...r, title: sentenceIn(r.title, lang) };
  if (typeof r.detail === 'string') out.detail = listIn(r.detail, lang);
  return out;
}

/** The project page's Overview in a language. */
export function healthDetailIn(d: ProjectHealthDetail, lang: Lang): ProjectHealthDetail {
  if (lang === 'en') return d;
  return { ...d, reasons: reasonsIn(d.reasons, lang), risks: d.risks.map((r) => riskIn(r, lang)) };
}

/** The Projects page cards' health in a language. */
export function healthCardsIn(cards: Map<string, CardHealth>, lang: Lang): Map<string, CardHealth> {
  if (lang === 'en') return cards;
  const out = new Map<string, CardHealth>();
  for (const [id, c] of cards) out.set(id, { ...c, reasons: reasonsIn(c.reasons, lang), topRisk: c.topRisk ? riskIn(c.topRisk, lang) : null });
  return out;
}

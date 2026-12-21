/**
 * The Birthdays page's lists (21 Dec 2026): search, company / department / month filters, sorting and pages of 25. Pure
 * functions over what the server already sent (its own rules decided what this reader may see).
 */
export const PAGE_SIZE = 25;

export interface ListRow {
  id: string;
  name: string;
  companyIds: string[];
  departmentId: string | null;
  jobTitle?: string | null;
  email?: string;
  month?: number;
  /** The day it is next celebrated ('YYYY-MM-DD'). */
  on?: string;
  /** When they were greeted (an ISO moment). */
  sentAt?: string;
  /** When they were last asked (an ISO moment). */
  askedAt?: string | null;
  toldCount?: number;
}

export type SortBy = 'date' | 'name' | 'nameDown' | 'newest' | 'oldest' | 'told' | 'asked';
export interface Filters {
  search: string;
  company: string;
  department: string;
  /** '' or 1–12. */
  month: string;
  sort: SortBy;
}

/** Search without caring about capitals or accents (Arabic marks too). */
export const plainText = (s: string) => s.normalize('NFKD').replace(/[\u0300-\u036f\u064b-\u065f\u0670]/g, '').toLocaleLowerCase('en').trim();

/** Days from `today` to `on` (both 'YYYY-MM-DD'). */
export const daysUntil = (today: string, on: string) => Math.round((Date.parse(`${on}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);

/** Celebrated within `days` days, today counted ("Next 7 days": today and the six after it). */
export const within = <T extends { on: string }>(rows: readonly T[], today: string, days: number): T[] => rows.filter((r) => daysUntil(today, r.on) < days);

export function filterRows<T extends ListRow>(rows: readonly T[], f: Pick<Filters, 'search' | 'company' | 'department' | 'month'>): T[] {
  const words = plainText(f.search).split(/\s+/).filter(Boolean);
  return rows.filter((r) => {
    if (f.company && !r.companyIds.includes(f.company)) return false;
    if (f.department && r.departmentId !== f.department) return false;
    if (f.month && r.month !== Number(f.month)) return false;
    if (!words.length) return true;
    const text = plainText(`${r.name} ${r.email ?? ''} ${r.jobTitle ?? ''}`);
    return words.every((w) => text.includes(w));
  });
}

export function sortRows<T extends ListRow>(rows: readonly T[], sort: SortBy): T[] {
  const name = (a: T, b: T) => a.name.localeCompare(b.name, 'en');
  const by: Record<SortBy, (a: T, b: T) => number> = {
    date: (a, b) => (a.on ?? '').localeCompare(b.on ?? '', 'en') || name(a, b),
    name,
    nameDown: (a, b) => name(b, a),
    newest: (a, b) => (b.sentAt ?? '').localeCompare(a.sentAt ?? '', 'en') || name(a, b),
    oldest: (a, b) => (a.sentAt ?? '').localeCompare(b.sentAt ?? '', 'en') || name(a, b),
    told: (a, b) => (b.toldCount ?? 0) - (a.toldCount ?? 0) || name(a, b),
    // Never asked first, then the longest ago.
    asked: (a, b) => (a.askedAt ?? '').localeCompare(b.askedAt ?? '', 'en') || name(a, b),
  };
  return [...rows].sort(by[sort]);
}

/** One page of a list; a page past the end becomes the last one. */
export function pageOf<T>(rows: readonly T[], page: number): { rows: T[]; page: number; pages: number; from: number; to: number; total: number } {
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const p = Math.min(Math.max(1, page), pages);
  const from = (p - 1) * PAGE_SIZE;
  const part = rows.slice(from, from + PAGE_SIZE);
  return { rows: part, page: p, pages, from: part.length ? from + 1 : 0, to: from + part.length, total: rows.length };
}

const ASK_AGAIN_MS = 7 * 86_400_000;
/** May this person be asked now (the server checks again)? At most once in 7 days. */
export const canAsk = (askedAt: string | null | undefined, now = Date.now()) => !askedAt || now - Date.parse(askedAt) >= ASK_AGAIN_MS;

/** "0 of 9": how far the birthdays are; people who prefer not to say don't count. */
export function progressOf(c: { people: number; withBirthday: number; declined?: number }): { have: number; of: number; percent: number } {
  const of = Math.max(0, c.people - (c.declined ?? 0));
  return { have: c.withBirthday, of, percent: of ? Math.floor((c.withBirthday / of) * 100) : 100 };
}

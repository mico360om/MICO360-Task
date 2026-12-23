/**
 * System Usage & Storage (23 Dec 2026, Plans/system-usage/design.md): the rules, with no database in them.
 * A file belongs to the person who uploaded it; a person's files count under their main company.
 */
export const OWNED_MODULES = ['tasks', 'chat', 'meetings', 'decisions', 'training', 'monthly-reports'] as const;
export const SYSTEM_MODULES = ['other', 'database', 'backups', 'application'] as const;
export const USAGE_MODULES = [...OWNED_MODULES, ...SYSTEM_MODULES] as const;
export type OwnedModule = (typeof OWNED_MODULES)[number];
export type UsageModule = (typeof USAGE_MODULES)[number];

/** Files of one module uploaded by one person (null: the uploader isn't recorded). */
export interface FileSum {
  module: OwnedModule;
  userId: string | null;
  bytes: number;
  files: number;
}

export interface UsagePerson {
  id: string;
  name: string;
  companyId: string | null;
  companyName: string | null;
}

export interface UsageFilter {
  /** A company's id, or 'none' for people without a main company and files with no known uploader. */
  companyId?: string;
  /** A person's id, or 'unknown' for files with no known uploader. */
  userId?: string;
  module?: OwnedModule;
}

export type SpaceLevel = 'none' | 'ok' | 'warn' | 'full';
export const WARN_AT = 80;
export const FULL_AT = 90;

/** Used space as a percentage of the plan (one decimal); null without a plan size. */
export function percentUsed(usedBytes: number, planBytes: number | null | undefined): number | null {
  if (!planBytes || planBytes <= 0) return null;
  return Math.round((usedBytes / planBytes) * 1000) / 10;
}

export function spaceLevel(usedBytes: number, planBytes: number | null | undefined): SpaceLevel {
  const p = percentUsed(usedBytes, planBytes);
  if (p === null) return 'none';
  return p >= FULL_AT ? 'full' : p >= WARN_AT ? 'warn' : 'ok';
}

export type WarnedLevel = 0 | 80 | 90;

/**
 * The warning to send now: one when 80% is crossed, one more at 90%; nothing while it stays there. When the space
 * drops back the level drops too, so the next crossing warns again.
 */
export function warningStep(warned: WarnedLevel, percent: number | null): { level: WarnedLevel; send: 80 | 90 | null } {
  const level: WarnedLevel = percent === null ? 0 : percent >= FULL_AT ? 90 : percent >= WARN_AT ? 80 : 0;
  return { level, send: level > warned ? (level as 80 | 90) : null };
}

export interface ModuleUse {
  module: UsageModule;
  bytes: number;
  files: number;
}
export interface CompanyUse {
  id: string | null;
  name: string | null;
  bytes: number;
  files: number;
}
export interface UserUse {
  id: string | null;
  name: string | null;
  companyName: string | null;
  bytes: number;
  files: number;
}
export interface Breakdown {
  totalBytes: number;
  totalFiles: number;
  modules: ModuleUse[];
  companies: CompanyUse[];
  users: UserUse[];
}

const bySize = <T extends { bytes: number; name?: string | null }>(a: T, b: T) => b.bytes - a.bytes || String(a.name ?? '\uffff').localeCompare(String(b.name ?? '\uffff'));

/** The files, added up by module, company and person — largest first. A person no longer there counts as unknown. */
export function breakdown(sums: FileSum[], people: UsagePerson[], filter: UsageFilter): Breakdown {
  const who = new Map(people.map((p) => [p.id, p]));
  const modules = new Map<string, ModuleUse>();
  const companies = new Map<string, CompanyUse>();
  const users = new Map<string, UserUse>();
  let totalBytes = 0;
  let totalFiles = 0;
  for (const s of sums) {
    const person = s.userId ? (who.get(s.userId) ?? null) : null;
    const companyId = person?.companyId ?? null;
    if (filter.module && s.module !== filter.module) continue;
    if (filter.companyId && (filter.companyId === 'none' ? companyId !== null : companyId !== filter.companyId)) continue;
    if (filter.userId && (filter.userId === 'unknown' ? person !== null : person?.id !== filter.userId)) continue;
    totalBytes += s.bytes;
    totalFiles += s.files;
    const m = modules.get(s.module) ?? { module: s.module, bytes: 0, files: 0 };
    m.bytes += s.bytes;
    m.files += s.files;
    modules.set(s.module, m);
    const ck = companyId ?? '';
    const c = companies.get(ck) ?? { id: companyId, name: person?.companyName ?? null, bytes: 0, files: 0 };
    c.bytes += s.bytes;
    c.files += s.files;
    companies.set(ck, c);
    const uk = person?.id ?? '';
    const u = users.get(uk) ?? { id: person?.id ?? null, name: person?.name ?? null, companyName: person?.companyName ?? null, bytes: 0, files: 0 };
    u.bytes += s.bytes;
    u.files += s.files;
    users.set(uk, u);
  }
  return {
    totalBytes,
    totalFiles,
    modules: [...modules.values()].sort((a, b) => b.bytes - a.bytes),
    companies: [...companies.values()].sort(bySize),
    users: [...users.values()].sort(bySize),
  };
}

/** Average growth per week (bytes) between the first and the last day given; null with fewer than two days. */
export function weeklyGrowth(days: { day: string; totalBytes: number }[]): number | null {
  if (days.length < 2) return null;
  const first = days[0]!;
  const last = days[days.length - 1]!;
  const span = (Date.parse(`${last.day}T00:00:00Z`) - Date.parse(`${first.day}T00:00:00Z`)) / 86_400_000;
  if (!(span > 0)) return null;
  return Math.round(((last.totalBytes - first.totalBytes) / span) * 7);
}

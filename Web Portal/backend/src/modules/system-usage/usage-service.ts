import { ValidationError } from '../../lib/http-errors';
import {
  breakdown,
  percentUsed,
  spaceLevel,
  warningStep,
  weeklyGrowth,
  type CompanyUse,
  type FileSum,
  type ModuleUse,
  type OwnedModule,
  type SpaceLevel,
  type UsagePerson,
  type UserUse,
  type WarnedLevel,
} from './usage-rules';

/** System Usage & Storage (23 Dec 2026, Plans/system-usage/design.md): the page's numbers, the plan size, the daily record. */
export interface UsageDay {
  day: string;
  filesBytes: number;
  databaseBytes: number;
  backupsBytes: number;
  applicationBytes: number;
  totalBytes: number;
}

export interface UsageServiceDeps {
  data: {
    /** Recorded files by module and uploader; with a range, only files added in it (`to` is exclusive). */
    fileSums(range: { from?: Date; to?: Date }): Promise<FileSum[]>;
    people(): Promise<UsagePerson[]>;
    databaseBytes(): Promise<number>;
    days(sinceDay: string): Promise<UsageDay[]>;
    saveDay(day: UsageDay): Promise<void>;
  };
  folders: {
    /** The uploads and the private file folders (Learning Hub, monthly reports). */
    files(): Promise<number>;
    backups(): Promise<number>;
    application(): Promise<number>;
    /** Free bytes on the disk as the server sees it (on shared hosting this is not the plan's own limit). */
    free(): Promise<number | null>;
  };
  kv: { read(): Promise<unknown>; write(value: unknown): Promise<void> };
  alertAdmins(alert: { level: 80 | 90; usedBytes: number; planBytes: number }): Promise<void>;
  /** Today in the company's time zone, YYYY-MM-DD. */
  today(): string;
}

export interface UsageQuery {
  companyId?: string;
  userId?: string;
  module?: OwnedModule;
  /** Files added from / to these days (YYYY-MM-DD, both included). */
  from?: string;
  to?: string;
}

export interface UsageOverview {
  countedAt: string;
  totals: { filesBytes: number; databaseBytes: number; backupsBytes: number; applicationBytes: number; totalBytes: number; freeBytes: number | null };
  plan: { planGb: number | null; planBytes: number | null; percent: number | null; level: SpaceLevel; leftBytes: number | null };
  history: UsageDay[];
  growthPerWeek: number | null;
  /** True when a company, person, module or date filter is on: only matching files are in the lists below. */
  filtered: boolean;
  shown: { bytes: number; files: number };
  modules: ModuleUse[];
  companies: CompanyUse[];
  users: UserUse[];
  pick: { companies: { id: string; name: string }[]; people: { id: string; name: string }[] };
}

const GB = 1024 ** 3;
export const MAX_PLAN_GB = 100_000;
const HISTORY_DAYS = 90;
const USERS_SHOWN = 100;

interface Saved {
  planGb: number | null;
  warned: WarnedLevel;
}
function savedOf(raw: unknown): Saved {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const planGb = typeof o.planGb === 'number' && o.planGb > 0 && o.planGb <= MAX_PLAN_GB ? o.planGb : null;
  const warned: WarnedLevel = o.warned === 80 || o.warned === 90 ? o.warned : 0;
  return { planGb, warned };
}
const dayStart = (day: string) => new Date(`${day}T00:00:00.000Z`);
const dayBefore = (day: string, n: number) => new Date(dayStart(day).getTime() - n * 86_400_000).toISOString().slice(0, 10);

export function createUsageService(deps: UsageServiceDeps) {
  async function parts() {
    const [filesBytes, databaseBytes, backupsBytes, applicationBytes] = await Promise.all([deps.folders.files(), deps.data.databaseBytes(), deps.folders.backups(), deps.folders.application()]);
    return { filesBytes, databaseBytes, backupsBytes, applicationBytes, totalBytes: filesBytes + databaseBytes + backupsBytes + applicationBytes };
  }

  async function overview(q: UsageQuery): Promise<UsageOverview> {
    const filtered = Boolean(q.companyId || q.userId || q.module || q.from || q.to);
    const range = { ...(q.from ? { from: dayStart(q.from) } : {}), ...(q.to ? { to: new Date(dayStart(q.to).getTime() + 86_400_000) } : {}) };
    const [p, freeBytes, sums, people, saved, history] = await Promise.all([
      parts(),
      deps.folders.free(),
      deps.data.fileSums(range),
      deps.data.people(),
      deps.kv.read().then(savedOf),
      deps.data.days(dayBefore(deps.today(), HISTORY_DAYS)),
    ]);
    const b = breakdown(sums, people, { companyId: q.companyId, userId: q.userId, module: q.module });
    const modules: ModuleUse[] = [...b.modules];
    if (!filtered) {
      // What the files folder holds beyond the counted files: profile, project and room pictures, smaller copies.
      const other = p.filesBytes - b.totalBytes;
      if (other > 0) modules.push({ module: 'other', bytes: other, files: 0 });
      modules.push({ module: 'database', bytes: p.databaseBytes, files: 0 }, { module: 'backups', bytes: p.backupsBytes, files: 0 }, { module: 'application', bytes: p.applicationBytes, files: 0 });
      modules.sort((a, z) => z.bytes - a.bytes);
    }
    const planBytes = saved.planGb ? Math.round(saved.planGb * GB) : null;
    const companies = new Map<string, string>();
    for (const u of people) if (u.companyId && u.companyName) companies.set(u.companyId, u.companyName);
    return {
      countedAt: new Date().toISOString(),
      totals: { ...p, freeBytes },
      plan: { planGb: saved.planGb, planBytes, percent: percentUsed(p.totalBytes, planBytes), level: spaceLevel(p.totalBytes, planBytes), leftBytes: planBytes === null ? null : planBytes - p.totalBytes },
      history,
      growthPerWeek: weeklyGrowth(history),
      filtered,
      shown: { bytes: b.totalBytes, files: b.totalFiles },
      modules: modules.filter((m) => m.bytes > 0 || m.files > 0),
      companies: b.companies,
      users: b.users.slice(0, USERS_SHOWN),
      pick: {
        companies: [...companies].map(([id, name]) => ({ id, name })).sort((a, z) => a.name.localeCompare(z.name)),
        people: people.map((u) => ({ id: u.id, name: u.name })).sort((a, z) => a.name.localeCompare(z.name)),
      },
    };
  }

  /** The hosting plan's storage in GB (null: not set). The warning memory is kept. */
  async function setPlanGb(planGb: number | null): Promise<void> {
    if (planGb !== null && !(Number.isFinite(planGb) && planGb > 0 && planGb <= MAX_PLAN_GB)) {
      throw new ValidationError(`The plan size must be between 0 and ${MAX_PLAN_GB} GB.`);
    }
    const saved = savedOf(await deps.kv.read());
    await deps.kv.write({ planGb, warned: saved.warned });
  }

  /** Once a day (and safe to run again): today's row, then a warning when 80% or 90% was crossed since the last one. */
  async function recordDay(): Promise<void> {
    const p = await parts();
    await deps.data.saveDay({ day: deps.today(), ...p });
    const saved = savedOf(await deps.kv.read());
    const planBytes = saved.planGb ? Math.round(saved.planGb * GB) : null;
    const step = warningStep(saved.warned, percentUsed(p.totalBytes, planBytes));
    // The warning first: when it can't be sent, the level isn't remembered and the next count tries again.
    if (step.send && planBytes) await deps.alertAdmins({ level: step.send, usedBytes: p.totalBytes, planBytes });
    if (step.level !== saved.warned) await deps.kv.write({ planGb: saved.planGb, warned: step.level });
  }

  return { overview, setPlanGb, recordDay, deps };
}

export type UsageService = ReturnType<typeof createUsageService>;

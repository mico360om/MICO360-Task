import { DEFAULT_SETTINGS, type BirthdayStore, type CompanySettings, type NoticeRow, type SweepPerson } from './birthday-sweep';
import type { Wording } from './birthday-words';

/** An in-memory BirthdayStore for tests: people, project teams, settings, wordings, greetings, told keys and history. */
export function createMemoryBirthdayStore(seed: { people: SweepPerson[]; teams?: string[][]; companyNames?: Record<string, string> }) {
  const people = seed.people;
  const teams = seed.teams ?? [];
  const greetings = new Map<string, { day: string; told: number }>();
  const keys = new Set<string>();
  const companies = new Map<string, CompanySettings>();
  const departments = new Map<string, boolean>();
  const wordings = new Map<string, Wording[]>();
  const notices: NoticeRow[] = [];
  const devices = new Set<string>();
  /** Change a company's settings (the defaults otherwise). */
  const set = (companyId: string, patch: Partial<CompanySettings>) => companies.set(companyId, { ...DEFAULT_SETTINGS, ...companies.get(companyId), ...patch });
  const store: BirthdayStore = {
    async people() {
      return people.map((p) => ({ ...p, companyIds: [...p.companyIds] }));
    },
    async teammates(ids) {
      const out = new Map<string, Set<string>>();
      for (const id of ids) out.set(id, new Set(teams.filter((t) => t.includes(id)).flat().filter((x) => x !== id)));
      return out;
    },
    async claimGreeting(userId, year, day) {
      const k = `${userId}:${year}`;
      if (greetings.has(k)) return false;
      greetings.set(k, { day, told: 0 });
      return true;
    },
    async greetingsOfYear(year) {
      return new Map([...greetings].filter(([k]) => k.endsWith(`:${year}`)).map(([k, v]) => [k.slice(0, k.lastIndexOf(':')), v.day]));
    },
    async toldKeys(day) {
      return new Set([...keys].filter((k) => k.startsWith(`bday:${day}:`)));
    },
    async claimKey(key) {
      if (keys.has(key)) return false;
      keys.add(key);
      return true;
    },
    async addTold(userId, year, n) {
      const g = greetings.get(`${userId}:${year}`);
      if (g) g.told += n;
    },
    async settings() {
      return { companies: new Map(companies), departments: new Map(departments) };
    },
    async greetingCompany(userId) {
      const id = people.find((p) => p.id === userId)?.companyIds[0];
      return id ? { id, name: seed.companyNames?.[userId] ?? 'Contoso' } : null;
    },
    async wordings(companyId) {
      return wordings.get(companyId) ?? [];
    },
    async saveNotices(rows) {
      for (const r of rows) if (!notices.some((n) => n.userId === r.userId && n.year === r.year && n.recipientId === r.recipientId)) notices.push(r);
    },
    async withDevices(ids) {
      return new Set(ids.filter((id) => devices.has(id)));
    },
  };
  return { store, people, greetings, keys, companies, departments, wordings, notices, devices, set };
}

/** A staff member for tests (Contoso by default, no birthday). */
export function person(id: string, over: Partial<SweepPerson> = {}): SweepPerson {
  return { id, firstName: id[0]!.toUpperCase() + id.slice(1), lastName: 'Test', locale: 'en', companyIds: ['contoso'], departmentId: null, reportsToId: null, month: null, day: null, shared: true, ...over };
}

import type { BirthdayStore, SweepPerson } from './birthday-sweep';

/** An in-memory BirthdayStore for tests: people, project teams, greetings and told keys. */
export function createMemoryBirthdayStore(seed: { people: SweepPerson[]; teams?: string[][]; companyNames?: Record<string, string> }) {
  const people = seed.people;
  const teams = seed.teams ?? [];
  const greetings = new Map<string, { day: string; told: number }>();
  const keys = new Set<string>();
  const circlePushOff = new Set<string>();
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
    async circlePushOff() {
      return new Set(circlePushOff);
    },
    async companyName(userId) {
      return seed.companyNames?.[userId] ?? 'Contoso';
    },
  };
  return { store, people, greetings, keys, circlePushOff };
}

/** A staff member for tests (Contoso by default, no birthday). */
export function person(id: string, over: Partial<SweepPerson> = {}): SweepPerson {
  return { id, firstName: id[0]!.toUpperCase() + id.slice(1), lastName: 'Test', locale: 'en', companyIds: ['contoso'], departmentId: null, reportsToId: null, month: null, day: null, shared: true, ...over };
}

/**
 * Birthdays: entering them (the person in My settings, administrators in Edit user), who sees what, the "Today's
 * birthdays" list and the Birthdays page (history). Privacy (design §"Who sees the date", final review 7):
 *   - the year is returned only to the person and to administrators;
 *   - a person who turned "Let colleagues know about my birthday" off is greeted only: they are in nobody's list, card
 *     or upcoming birthdays;
 *   - client accounts (and guests, who never sign in) never see or get anything here (404).
 */
import { ForbiddenError, NotFoundError, ValidationError } from '../../lib/http-errors';
import { isClientRoles } from '../clients/client-kind';
import { isEffectiveAdmin } from '../auth/manager-view';
import { checkBirthday, companyDayAndHour, isBirthdayOn, upcomingWithin, type Birthday, type Mark } from './birthday-rules';
import { audienceOf, type BirthdayStore, type SweepPerson } from './birthday-sweep';

export interface BirthdayViewer {
  id: string;
  roles: string[];
  managerView?: boolean;
  ip?: string | null;
}

export interface OwnBirthday {
  month: number | null;
  day: number | null;
  year: number | null;
  shared: boolean;
}

/** What the service reads and writes beyond the daily check's store. */
export interface BirthdayData {
  /** A person's birthday and switch (null: no such person, or removed). `client`: a client account. */
  own(userId: string): Promise<(OwnBirthday & { client: boolean }) | null>;
  save(userId: string, patch: { birthday?: Birthday | null; shared?: boolean }): Promise<void>;
  /** Details the lists show. */
  profiles(ids: string[]): Promise<Map<string, { email: string; jobTitle: string | null; avatarUrl: string | null }>>;
  /** This year's greetings, newest first. */
  greetings(year: number): Promise<{ userId: string; day: string; sentAt: Date; toldCount: number }[]>;
  /** The ACTIVE companies a company Manager leads ([] for anyone else). */
  managerCompanyIds(v: BirthdayViewer): Promise<string[]>;
  /** Each ACTIVE company's "Phone alert to the close circle" (null: every company), by name. */
  companySwitches(ids: string[] | null): Promise<{ id: string; name: string; circlePush: boolean }[]>;
  /** Set it; the value before (null: no such active company). */
  setCirclePush(companyId: string, on: boolean): Promise<boolean | null>;
}

export interface BirthdayServiceDeps {
  store: BirthdayStore;
  data: BirthdayData;
  zone: string;
  now?: () => Date;
  audit?: (e: { userId: string; ip: string | null; module: string; action: string; entityId: string | null; oldValue?: unknown; newValue?: unknown }) => Promise<unknown>;
}

export const BIRTHDAY_WORDS = {
  clientNone: 'Client accounts have no birthday here.',
  notAllowed: 'Only administrators and company Managers can open the Birthdays page.',
  switchNotAllowed: 'Only administrators and this company’s Managers can change its birthday phone alerts.',
  noCompany: 'Company not found.',
  bothOrNeither: 'Choose both the day and the month, or clear both.',
} as const;

/** What a birthday form sends: month and day (both null: clear it), the year optional, the switch (the person only). */
export interface BirthdayInput {
  month?: number | null;
  day?: number | null;
  year?: number | null;
  shared?: boolean;
}

const nameOf = (p: { firstName: string; lastName: string }) => `${p.firstName} ${p.lastName}`.trim();

export function createBirthdayService(deps: BirthdayServiceDeps) {
  const { store, data } = deps;
  const now = deps.now ?? (() => new Date());
  const refuseClients = (v: BirthdayViewer) => {
    if (isClientRoles(v.roles)) throw new NotFoundError('Not found.');
  };

  function parse(input: BirthdayInput): Birthday | null | undefined {
    if (input.month === undefined && input.day === undefined && input.year === undefined) return undefined;
    if ((input.month ?? null) === null && (input.day ?? null) === null) return null;
    if ((input.month ?? null) === null || (input.day ?? null) === null) throw new ValidationError(BIRTHDAY_WORDS.bothOrNeither, { field: 'day' });
    const r = checkBirthday(input, now());
    if (!r.ok) throw new ValidationError(r.problem, { field: 'birthday' });
    return r.value;
  }

  const show = (b: OwnBirthday, withYear: boolean): OwnBirthday => ({ month: b.month, day: b.day, year: withYear ? b.year : null, shared: b.shared });
  const todayOf = (b: { month: number | null; day: number | null }) => b.month !== null && b.day !== null && isBirthdayOn({ month: b.month, day: b.day }, companyDayAndHour(now(), deps.zone).day);
  const auditValue = (b: OwnBirthday) => (b.month && b.day ? `${b.day}/${b.month}${b.year ? `/${b.year}` : ''}` : null);

  async function change(actor: BirthdayViewer, userId: string, input: BirthdayInput, self: boolean) {
    const before = await data.own(userId);
    if (!before) throw new NotFoundError('Person not found.');
    if (before.client) throw new ValidationError(BIRTHDAY_WORDS.clientNone);
    const birthday = parse(input);
    const patch: { birthday?: Birthday | null; shared?: boolean } = {};
    if (birthday !== undefined) patch.birthday = birthday;
    if (self && input.shared !== undefined) patch.shared = input.shared;
    if (Object.keys(patch).length) await data.save(userId, patch);
    const after = (await data.own(userId))!;
    const was = { birthday: auditValue(before), shared: before.shared };
    const now_ = { birthday: auditValue(after), shared: after.shared };
    if (JSON.stringify(was) !== JSON.stringify(now_)) {
      await deps.audit?.({ userId: actor.id, ip: actor.ip ?? null, module: 'users', action: self ? 'user.birthday.own' : 'user.birthday', entityId: userId, oldValue: was, newValue: now_ }).catch(() => undefined);
    }
    return { ...show(after, true), today: todayOf(after) };
  }

  return {
    /** The person's own (with the year) and whether today is their birthday. */
    async mine(v: BirthdayViewer) {
      refuseClients(v);
      const b = await data.own(v.id);
      if (!b) throw new NotFoundError('Person not found.');
      return { ...show(b, true), today: todayOf(b) };
    },
    async setMine(v: BirthdayViewer, input: BirthdayInput) {
      refuseClients(v);
      return change(v, v.id, input, true);
    },
    /** Edit user (administrators: the route is admin-only). */
    async forUser(userId: string) {
      const b = await data.own(userId);
      if (!b) throw new NotFoundError('Person not found.');
      return { ...show(b, true), today: todayOf(b) };
    },
    async setForUser(actor: BirthdayViewer, userId: string, input: BirthdayInput) {
      // The switch is the person's own: an administrator's request never changes it.
      const rest: BirthdayInput = { ...input };
      delete rest.shared;
      return change(actor, userId, rest, false);
    },
    /** GET /users/me: is today the person's birthday (the Dashboard's cake and the top bar). */
    async isToday(userId: string): Promise<boolean> {
      const b = await data.own(userId).catch(() => null);
      return !!b && !b.client && todayOf(b);
    },

    /** Today's birthdays this person is told about (the daily list's rule), close circle first. */
    async today(v: BirthdayViewer) {
      refuseClients(v);
      const { day } = companyDayAndHour(now(), deps.zone);
      // Most days nobody celebrates: one indexed count instead of reading every staff member on each Dashboard.
      if (store.anyBornOn && !(await store.anyBornOn(day))) return { day, people: [] };
      const people = await store.people();
      const born = people.filter((p) => p.id !== v.id && p.shared && p.month !== null && p.day !== null && isBirthdayOn({ month: p.month, day: p.day }, day));
      const teams = born.length ? await store.teammates(born.map((b) => b.id)) : new Map<string, Set<string>>();
      const rows: { person: SweepPerson; mark: Mark | null }[] = [];
      for (const b of born) {
        const aud = audienceOf(b, people, teams.get(b.id) ?? new Set());
        if (aud.has(v.id)) rows.push({ person: b, mark: aud.get(v.id) ?? null });
      }
      rows.sort((x, y) => Number(y.mark !== null) - Number(x.mark !== null) || nameOf(x.person).localeCompare(nameOf(y.person)));
      const profiles = await data.profiles(rows.map((r) => r.person.id));
      return {
        day,
        people: rows.map(({ person: p, mark }) => ({ id: p.id, name: nameOf(p), jobTitle: profiles.get(p.id)?.jobTitle ?? null, avatarUrl: profiles.get(p.id)?.avatarUrl ?? null, mark, birthday: { month: p.month!, day: p.day! } })),
      };
    },

    /** The Birthdays page: administrators (all, or the pick) and company Managers (their companies ∩ the pick). */
    async manage(v: BirthdayViewer, pick: string | null, days = 30) {
      refuseClients(v);
      const admin = isEffectiveAdmin(v);
      const led = admin ? [] : await data.managerCompanyIds(v);
      if (!admin && led.length === 0) throw new ForbiddenError(BIRTHDAY_WORDS.notAllowed);
      if (!admin && pick && !led.includes(pick)) throw new ForbiddenError(BIRTHDAY_WORDS.notAllowed);
      const scope = pick ? [pick] : admin ? null : led;
      const people = (await store.people()).filter((p) => !scope || p.companyIds.some((c) => scope.includes(c)));
      const { day, year } = companyDayAndHour(now(), deps.zone);
      const profiles = await data.profiles(people.map((p) => p.id));
      const ids = new Set(people.map((p) => p.id));
      const upcoming = people
        .filter((p) => p.shared && p.month !== null && p.day !== null)
        .map((p) => ({ p, on: upcomingWithin({ month: p.month!, day: p.day! }, day, Math.min(Math.max(days, 1), 366)) }))
        .filter((x): x is { p: SweepPerson; on: string } => x.on !== null)
        .sort((a, b) => a.on.localeCompare(b.on) || nameOf(a.p).localeCompare(nameOf(b.p)))
        .map(({ p, on }) => ({ id: p.id, name: nameOf(p), jobTitle: profiles.get(p.id)?.jobTitle ?? null, avatarUrl: profiles.get(p.id)?.avatarUrl ?? null, month: p.month!, day: p.day!, on, today: on === day }));
      const names = new Map(people.map((p) => [p.id, nameOf(p)]));
      // A private birthday's greeting is listed for administrators only: a Manager would otherwise learn its day.
      const sharing = new Set(people.filter((p) => p.shared).map((p) => p.id));
      const sent = (await data.greetings(year)).filter((g) => ids.has(g.userId) && (admin || sharing.has(g.userId))).map((g) => ({ id: g.userId, name: names.get(g.userId)!, day: g.day, sentAt: g.sentAt.toISOString(), toldCount: g.toldCount }));
      const missing = people
        .filter((p) => p.month === null || p.day === null)
        .map((p) => ({ id: p.id, firstName: p.firstName, lastName: p.lastName, name: nameOf(p), email: profiles.get(p.id)?.email ?? '', jobTitle: profiles.get(p.id)?.jobTitle ?? null }))
        .sort((a, b) => a.name.localeCompare(b.name));
      const kept = people.filter((p) => p.month !== null && !p.shared).length;
      const companies = await data.companySwitches(scope);
      return { today: day, year, companies, upcoming, sent, missing, counts: { people: people.length, withBirthday: people.length - missing.length, missing: missing.length, private: kept } };
    },

    /** "Phone alert to the close circle" for one company (owner, 20 Dec 2026): administrators, and its Managers. */
    async setCirclePush(v: BirthdayViewer, companyId: string, on: boolean) {
      refuseClients(v);
      if (!isEffectiveAdmin(v) && !(await data.managerCompanyIds(v)).includes(companyId)) throw new ForbiddenError(BIRTHDAY_WORDS.switchNotAllowed);
      const was = await data.setCirclePush(companyId, on);
      if (was === null) throw new NotFoundError(BIRTHDAY_WORDS.noCompany);
      if (was !== on) {
        await deps.audit?.({ userId: v.id, ip: v.ip ?? null, module: 'birthdays', action: 'company.birthday_circle_push', entityId: companyId, oldValue: { circlePush: was }, newValue: { circlePush: on } }).catch(() => undefined);
      }
      return { id: companyId, circlePush: on };
    },

    /** The person card's birthday line: day and month (the year for the person and administrators), when shared. */
    async cardExtra(v: BirthdayViewer, userId: string): Promise<Record<string, unknown>> {
      const b = await data.own(userId).catch(() => null);
      if (!b || b.client || b.month === null || b.day === null) return {};
      const self = v.id === userId;
      const admin = isEffectiveAdmin(v); // an administrator in Manager View sees what a Manager sees
      if (!b.shared && !self && !admin) return {};
      return { birthday: { month: b.month, day: b.day, ...(self || admin ? { year: b.year } : {}), shared: b.shared } };
    },
  };
}

export type BirthdayService = ReturnType<typeof createBirthdayService>;

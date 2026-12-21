/**
 * The Birthdays page's administrator side (owner, 21 Dec 2026; improvements-dec21.md): who is told, the greeting's
 * wordings, card and channels, "Ask for it", "Prefers not to say", the history per recipient and the Activity list.
 * Administrators only (Manager View off), except the history, which a company Manager reads for their own companies
 * without private birthdays. Every change is in the audit log (module 'birthdays').
 */
import { ForbiddenError, NotFoundError, ValidationError } from '../../lib/http-errors';
import { translateText } from '../../lib/server-i18n';
import { isClientRoles } from '../clients/client-kind';
import { isEffectiveAdmin } from '../auth/manager-view';
import type { CreateNotificationData } from '../notifications/notification-repository';
import type { NoticeOutcome, NotifyOptions } from '../notifications/notification-service';
import type { Lang } from '../../lib/i18n-core';
import { companyDayAndHour, isBirthdayOn, upcomingWithin, type Mark } from './birthday-rules';
import { circleOnly, toldAbout, type BirthdayStore, type CompanySettings, type SavedOutcome, type SweepPerson } from './birthday-sweep';
import { BIRTHDAY_WORDS, type BirthdayServiceDeps, type BirthdayViewer } from './birthday-service';
import { ASK_NOTICE, BIRTHDAY_ASK, WORDING_LIMITS, builtInWordings, checkWording, greetingFor, variantOf, type Wording } from './birthday-words';

/** "Ask for it" goes to a person at most once in this many days. */
export const ASK_DAYS = 7;
const DAY_MS = 86_400_000;
export const ACTIVITY_PAGE = 25;

export type CompanyRow = CompanySettings & { id: string; name: string; logoUrl: string | null };
export type WordingRow = Wording & { id: string; companyId: string };
export type WordingInput = Partial<Record<keyof Wording, unknown>>;
type Channels = { bell: SavedOutcome | null; push: SavedOutcome | null; email: SavedOutcome | null };

export interface BirthdayAdminData {
  companies(ids: string[] | null): Promise<CompanyRow[]>;
  saveCompany(id: string, patch: Partial<CompanySettings>): Promise<void>;
  departments(): Promise<{ id: string; name: string; companyId: string | null; circle: boolean | null }[]>;
  saveDepartment(id: string, circle: boolean | null): Promise<void>;
  allWordings(): Promise<WordingRow[]>;
  wording(id: string): Promise<WordingRow | null>;
  addWording(companyId: string, w: Wording): Promise<WordingRow>;
  saveWording(id: string, w: Wording): Promise<boolean>;
  removeWording(id: string): Promise<boolean>;
  /** When each person was last asked. */
  asks(): Promise<Map<string, Date>>;
  /** Take the right to ask this person now: only one press wins, and never when they were asked after `before`. */
  claimAsk(userId: string, askedById: string, now: Date, before: Date): Promise<boolean>;
  /** Nothing was sent after all: the ask of exactly `at` is undone, back to the one before it (null: none). */
  releaseAsk(userId: string, at: Date, previous: Date | null): Promise<void>;
  /** Mark "Prefers not to say" (or undo it); false when they have a birthday. */
  setDeclined(userId: string, declined: boolean): Promise<boolean>;
  managerCompanyIds(v: BirthdayViewer): Promise<string[]>;
  /** The years with greetings, newest first. */
  greetingYears(): Promise<number[]>;
  greetings(year: number): Promise<{ userId: string; day: string; sentAt: Date; toldCount: number }[]>;
  /** People by id, also inactive ones (the history keeps them). */
  persons(ids: string[]): Promise<Map<string, { name: string; avatarUrl: string | null; departmentId: string | null; shared: boolean; companyIds: string[] }>>;
  /** That year's own greetings: what became of each channel. */
  ownNotices(year: number): Promise<(Channels & { userId: string })[]>;
  /** How many recipients are still kept by name for each person that year (their own greeting included). */
  noticeCounts(year: number): Promise<Map<string, number>>;
  noticesOf(userId: string, year: number): Promise<(Channels & { recipientId: string; mark: Mark | null; sentAt: Date })[]>;
  activity(skip: number, take: number): Promise<{ total: number; rows: { id: string; at: Date; action: string; entityId: string | null; oldValue: unknown; newValue: unknown; who: string | null }[] }>;
  /** Names of companies, departments and people by id. */
  names(ids: string[]): Promise<Map<string, string>>;
}

export interface BirthdayAdminDeps {
  store: BirthdayStore;
  data: BirthdayAdminData;
  zone: string;
  now?: () => Date;
  audit?: BirthdayServiceDeps['audit'];
  notify(n: CreateNotificationData, opts: NotifyOptions): Promise<unknown>;
  /** The greeting email's HTML, in a company's brand, for the preview. */
  emailHtml(companyId: string, words: { title: string; body: string }, card: boolean, lang: Lang): Promise<string>;
  langOf(userId: string): Promise<Lang>;
}

export type SkipReason = 'has' | 'declined' | 'recent' | 'off' | 'unknown' | 'failed';
export interface CompanyPatch {
  circlePush?: boolean;
  phone?: boolean;
  email?: boolean;
  card?: boolean;
}

/** Made-up people for the preview, in each language. */
const SAMPLE: Record<Lang, string> = { en: 'Sara', ar: 'سارة' };

export function createBirthdayAdminService(d: BirthdayAdminDeps) {
  const now = d.now ?? (() => new Date());
  const adminOnly = (v: BirthdayViewer) => {
    if (isClientRoles(v.roles)) throw new NotFoundError('Not found.');
    if (!isEffectiveAdmin(v)) throw new ForbiddenError(BIRTHDAY_WORDS.adminOnly);
  };
  const record = (v: BirthdayViewer, action: string, entityId: string | null, oldValue: unknown, newValue: unknown) =>
    d.audit?.({ userId: v.id, ip: v.ip ?? null, module: 'birthdays', action, entityId, oldValue, newValue }).catch(() => undefined);
  const company = async (id: string) => {
    const [c] = await d.data.companies([id]);
    if (!c) throw new NotFoundError(BIRTHDAY_WORDS.noCompany);
    return c;
  };
  const checked = (input: WordingInput): Wording => {
    const r = checkWording(input);
    if (!r.ok) throw new ValidationError(r.problem, { field: r.field });
    return r.value;
  };
  const words = ({ titleEn, bodyEn, titleAr, bodyAr }: Wording): Wording => ({ titleEn, bodyEn, titleAr, bodyAr });
  /** A built-in greeting is English until it is shown; a company's own words are already in the reader's language. */
  const shown = (g: { title: string; body: string; custom: boolean }, lang: Lang) => (g.custom ? { title: g.title, body: g.body } : { title: translateText(g.title, lang), body: translateText(g.body, lang) });

  /** Who may read the history, and of which companies (null: every one). */
  async function historyScope(v: BirthdayViewer, pick: string | null): Promise<{ admin: boolean; scope: string[] | null }> {
    if (isClientRoles(v.roles)) throw new NotFoundError('Not found.');
    if (isEffectiveAdmin(v)) return { admin: true, scope: pick ? [pick] : null };
    const led = await d.data.managerCompanyIds(v);
    if (led.length === 0 || (pick && !led.includes(pick))) throw new ForbiddenError(BIRTHDAY_WORDS.notAllowed);
    return { admin: false, scope: pick ? [pick] : led };
  }

  /** The example in a company's settings line: its next birthday that others are told about. */
  function nextIn(companyId: string, people: SweepPerson[], day: string): SweepPerson | null {
    const rows = people
      .filter((p) => p.companyIds.includes(companyId) && p.shared && p.month !== null && p.day !== null)
      .map((p) => ({ p, on: upcomingWithin({ month: p.month!, day: p.day! }, day, 366) ?? '9999' }))
      .sort((a, b) => a.on.localeCompare(b.on) || (a.p.id < b.p.id ? -1 : 1));
    return rows[0]?.p ?? null;
  }

  return {
    /** The Settings tab: each company's choices, wordings and example; the departments; the built-in wordings. */
    async settings(v: BirthdayViewer) {
      adminOnly(v);
      const [companies, departments, wordings, people, settings] = await Promise.all([d.data.companies(null), d.data.departments(), d.data.allWordings(), d.store.people(), d.store.settings()]);
      const { day } = companyDayAndHour(now(), d.zone);
      const examples = new Map(companies.map((c) => [c.id, nextIn(c.id, people, day)]));
      const teams = await d.store.teammates([...new Set([...examples.values()].flatMap((p) => (p ? [p.id] : [])))]);
      return {
        limits: WORDING_LIMITS,
        companies: companies.map((c) => {
          const p = examples.get(c.id) ?? null;
          const told = p ? [...toldAbout(p, people, teams.get(p.id) ?? new Set(), settings).values()] : [];
          return {
            id: c.id,
            name: c.name,
            circlePush: c.circle,
            phone: c.phone,
            email: c.email,
            card: c.card,
            people: people.filter((x) => x.companyIds.includes(c.id)).length,
            wordings: wordings.filter((w) => w.companyId === c.id).map((w) => ({ id: w.id, ...words(w) })),
            // "Omar’s 6 close colleagues are told": as everything is set now.
            example: p ? { firstName: p.firstName, told: told.length, phone: told.filter((t) => t.phone).length, circle: circleOnly(p, c.id, settings) } : null,
          };
        }),
        departments: departments.map((x) => ({ ...x, people: people.filter((p) => p.departmentId === x.id).length })).filter((x) => x.people > 0 || x.circle !== null),
        builtIn: builtInWordings(),
      };
    },

    /** One company's choices. Only what is sent changes. */
    async setCompany(v: BirthdayViewer, id: string, patch: CompanyPatch) {
      adminOnly(v);
      const was = await company(id);
      const next: Partial<CompanySettings> = {
        ...(patch.circlePush !== undefined ? { circle: patch.circlePush } : {}),
        ...(patch.phone !== undefined ? { phone: patch.phone } : {}),
        ...(patch.email !== undefined ? { email: patch.email } : {}),
        ...(patch.card !== undefined ? { card: patch.card } : {}),
      };
      const changed = (Object.keys(next) as (keyof CompanySettings)[]).filter((k) => next[k] !== was[k]);
      if (changed.length) {
        await d.data.saveCompany(id, Object.fromEntries(changed.map((k) => [k, next[k]])));
        for (const k of changed) {
          if (k === 'circle') await record(v, 'company.birthday_circle_push', id, { circlePush: was.circle }, { circlePush: next.circle });
          else await record(v, 'company.birthday_settings', id, { [k]: was[k] }, { [k]: next[k] });
        }
      }
      const c = { ...was, ...next };
      return { id, circlePush: c.circle, phone: c.phone, email: c.email, card: c.card };
    },

    /** A department's own choice (null: it follows its company). */
    async setDepartment(v: BirthdayViewer, id: string, circle: boolean | null) {
      adminOnly(v);
      const was = (await d.data.departments()).find((x) => x.id === id);
      if (!was) throw new NotFoundError(BIRTHDAY_WORDS.noDepartment);
      if (was.circle !== circle) {
        await d.data.saveDepartment(id, circle);
        await record(v, 'department.birthday_circle', id, { circle: was.circle }, { circle });
      }
      return { id, circle };
    },

    async addWording(v: BirthdayViewer, companyId: string, input: WordingInput) {
      adminOnly(v);
      await company(companyId);
      const w = checked(input);
      if ((await d.data.allWordings()).filter((x) => x.companyId === companyId).length >= WORDING_LIMITS.perCompany) throw new ValidationError(BIRTHDAY_WORDS.tooManyWordings);
      const row = await d.data.addWording(companyId, w);
      await record(v, 'birthday.wording.add', companyId, null, w);
      return { id: row.id, ...words(row) };
    },
    async editWording(v: BirthdayViewer, id: string, input: WordingInput) {
      adminOnly(v);
      const was = await d.data.wording(id);
      if (!was) throw new NotFoundError(BIRTHDAY_WORDS.noWording);
      const w = checked(input);
      if (JSON.stringify(words(was)) !== JSON.stringify(w)) {
        if (!(await d.data.saveWording(id, w))) throw new NotFoundError(BIRTHDAY_WORDS.noWording);
        await record(v, 'birthday.wording.edit', was.companyId, words(was), w);
      }
      return { id, ...w };
    },
    async removeWording(v: BirthdayViewer, id: string) {
      adminOnly(v);
      const was = await d.data.wording(id);
      if (!was || !(await d.data.removeWording(id))) throw new NotFoundError(BIRTHDAY_WORDS.noWording);
      await record(v, 'birthday.wording.remove', was.companyId, words(was), null);
      return { id };
    },

    /** How a greeting will look: the bell, the phone and the email, in both languages, for a made-up person. */
    async preview(v: BirthdayViewer, companyId: string, input: { wording?: WordingInput; builtIn?: number }) {
      adminOnly(v);
      const c = await company(companyId);
      const wordings = input.wording ? [checked(input.wording)] : [];
      const one = async (lang: Lang) => {
        const g = greetingFor({ firstName: SAMPLE[lang], company: c.name, wordings, lang, variant: input.builtIn ?? 0 });
        const say = shown(g, lang);
        return { ...say, builtIn: !g.custom, email: await d.emailHtml(companyId, say, c.card, lang) };
      };
      const [en, ar] = await Promise.all([one('en'), one('ar')]);
      return { phone: c.phone, emailOn: c.email, card: c.card, en, ar };
    },

    /**
     * "Ask for it": a quiet bell notice to each of these people with no birthday, at most once in ASK_DAYS days
     * each, however many administrators press. Never to someone who has one, prefers not to say, left, or is a client.
     */
    async ask(v: BirthdayViewer, userIds: string[]) {
      adminOnly(v);
      const at = now();
      const people = new Map((await d.store.people()).map((p) => [p.id, p]));
      const lastAsked = await d.data.asks();
      // The seven days count from a notice that went out, so one that didn't can be tried again.
      const undo = (id: string) => d.data.releaseAsk(id, at, lastAsked.get(id) ?? null).catch(() => undefined);
      let asked = 0;
      const skipped: { id: string; reason: SkipReason }[] = [];
      for (const id of new Set(userIds)) {
        const p = people.get(id);
        const reason: SkipReason | null = !p ? 'unknown' : p.month !== null && p.day !== null ? 'has' : p.declined ? 'declined' : null;
        if (reason) {
          skipped.push({ id, reason });
          continue;
        }
        if (!(await d.data.claimAsk(id, v.id, at, new Date(at.getTime() - ASK_DAYS * DAY_MS)))) {
          skipped.push({ id, reason: 'recent' });
          continue;
        }
        const outcomes: Promise<NoticeOutcome>[] = [];
        try {
          await d.notify({ userId: id, type: BIRTHDAY_ASK, title: ASK_NOTICE.title, body: ASK_NOTICE.body, entityType: 'birthday-settings', entityId: id }, { noPush: true, noEmail: true, track: (o) => void outcomes.push(o) });
          // A person who turned these notices off is not told, and the administrator learns it.
          if ((await outcomes[0])?.bell === 'OFF') {
            await undo(id);
            skipped.push({ id, reason: 'off' });
          } else asked++;
        } catch {
          await undo(id);
          skipped.push({ id, reason: 'failed' });
        }
      }
      if (asked > 0) await record(v, 'birthday.ask', null, null, { asked });
      return { asked, skipped };
    },

    /** "Prefers not to say": off the missing list and never asked (or back on it). */
    async setDeclined(v: BirthdayViewer, userId: string, declined: boolean) {
      adminOnly(v);
      const p = (await d.store.people()).find((x) => x.id === userId);
      if (!p) throw new NotFoundError('Person not found.');
      if (!(await d.data.setDeclined(userId, declined))) throw new ValidationError(BIRTHDAY_WORDS.hasBirthday);
      if ((p.declined ?? false) !== declined) await record(v, 'birthday.declined', userId, { declined: !declined }, { declined });
      return { id: userId, declined };
    },

    /** A year's greetings: who, when, how many were told and what became of their own greeting. */
    async history(v: BirthdayViewer, pick: string | null, wanted?: number) {
      const { admin, scope } = await historyScope(v, pick);
      const { year: thisYear } = companyDayAndHour(now(), d.zone);
      const year = wanted ?? thisYear;
      const [years, rows, own, counts, departments] = await Promise.all([d.data.greetingYears(), d.data.greetings(year), d.data.ownNotices(year), d.data.noticeCounts(year), d.data.departments()]);
      const people = await d.data.persons(rows.map((r) => r.userId));
      const channels = new Map(own.map((o) => [o.userId, { bell: o.bell, push: o.push, email: o.email }]));
      const deptNames = new Map(departments.map((x) => [x.id, x.name]));
      const list = rows.flatMap((r) => {
        const p = people.get(r.userId);
        if (!p || (scope && !p.companyIds.some((c) => scope.includes(c))) || (!admin && !p.shared)) return [];
        return [
          {
            id: r.userId,
            name: p.name,
            avatarUrl: p.avatarUrl,
            departmentId: p.departmentId,
            department: p.departmentId ? (deptNames.get(p.departmentId) ?? null) : null,
            companyIds: scope ? p.companyIds.filter((c) => scope.includes(c)) : p.companyIds,
            day: r.day,
            sentAt: r.sentAt.toISOString(),
            toldCount: r.toldCount,
            // Still listed by name (0 with a count: from before this release, or older than 12 months).
            recipients: Math.max(0, (counts.get(r.userId) ?? 0) - (channels.has(r.userId) ? 1 : 0)),
            greeting: channels.get(r.userId) ?? null,
          },
        ];
      });
      return { year, years: [...new Set([thisYear, ...years])].sort((a, b) => b - a), zone: d.zone, rows: list };
    },

    /** Who was told about one person that year. A Manager reads the names of people in their own companies. */
    async recipients(v: BirthdayViewer, pick: string | null, userId: string, year: number) {
      const { admin, scope } = await historyScope(v, pick);
      const person = (await d.data.persons([userId])).get(userId);
      if (!person || (scope && !person.companyIds.some((c) => scope.includes(c))) || (!admin && !person.shared)) throw new NotFoundError('Person not found.');
      const rows = (await d.data.noticesOf(userId, year)).filter((r) => r.recipientId !== userId);
      const people = await d.data.persons(rows.map((r) => r.recipientId));
      const led = admin ? null : await d.data.managerCompanyIds(v);
      const mine = led ? rows.filter((r) => people.get(r.recipientId)?.companyIds.some((c) => led.includes(c))) : rows;
      return {
        id: userId,
        name: person.name,
        year,
        zone: d.zone,
        // Told, but in companies this Manager doesn't lead: only how many.
        others: rows.length - mine.length,
        recipients: mine
          .map((r) => ({ id: r.recipientId, name: people.get(r.recipientId)?.name ?? '', mark: r.mark, bell: r.bell, push: r.push, email: r.email, sentAt: r.sentAt.toISOString() }))
          .sort((a, b) => Number(b.mark !== null) - Number(a.mark !== null) || a.name.localeCompare(b.name)),
      };
    },

    /** The settings', wordings' and asks' changes, newest first. */
    async activity(v: BirthdayViewer, page: number) {
      adminOnly(v);
      const { total, rows } = await d.data.activity((page - 1) * ACTIVITY_PAGE, ACTIVITY_PAGE);
      const names = await d.data.names([...new Set(rows.flatMap((r) => (r.entityId ? [r.entityId] : [])))]);
      return {
        page,
        pageSize: ACTIVITY_PAGE,
        total,
        zone: d.zone,
        rows: rows.map((r) => ({ id: r.id, at: r.at.toISOString(), who: r.who, action: r.action, about: r.entityId ? (names.get(r.entityId) ?? null) : null, oldValue: r.oldValue ?? null, newValue: r.newValue ?? null })),
      };
    },

    /** The birthday card on the person's own Dashboard, on their day, when their company has it on (else null). */
    async myCard(v: BirthdayViewer) {
      if (isClientRoles(v.roles)) throw new NotFoundError('Not found.');
      const { day } = companyDayAndHour(now(), d.zone);
      if (d.store.anyBornOn && !(await d.store.anyBornOn(day))) return { card: null };
      const me = (await d.store.people()).find((p) => p.id === v.id);
      if (!me || me.month === null || me.day === null || !isBirthdayOn({ month: me.month, day: me.day }, day)) return { card: null };
      const at = await d.store.greetingCompany(v.id);
      const c = at ? (await d.data.companies([at.id]))[0] : undefined;
      if (!c?.card) return { card: null };
      const lang = await d.langOf(v.id);
      const g = greetingFor({ firstName: me.firstName, company: c.name, wordings: await d.store.wordings(c.id), lang, variant: variantOf(`${v.id}:${day}`) });
      return { card: { ...shown(g, lang), company: c.name, logoUrl: c.logoUrl } };
    },
  };
}

export type BirthdayAdminService = ReturnType<typeof createBirthdayAdminService>;

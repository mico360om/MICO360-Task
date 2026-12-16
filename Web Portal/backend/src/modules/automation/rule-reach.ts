import { z } from 'zod';
import { MAX_ACTIONS } from './rule-definition';
import { daysToDue } from './rule-placeholders';

/**
 * Automatic rules → a rule's reach (owner, 17 Dec 2026: "Show the rule's reach before it's enabled … Applies to 18
 * projects and may notify 42 people"). Worked out from the rule as the form has it (saved or not):
 *
 * - Projects: the chosen ones, or — a company-wide rule — every live project of the rule's company (new ones join).
 * - People: the distinct active staff the rule's actions could tell — a notice (its groups: project managers,
 *   assignees, creator, watchers, admins; and the people named), a text (the assignees and the people named), and a
 *   comment (the task's assignees and watchers get the usual new-comment notice). Assignees, creators and watchers are
 *   the people holding those roles on the open tasks in scope now; "may", because it depends on which tasks match.
 * - Contacts: the outside contacts' email addresses on those open tasks (Email the external contacts), each once.
 *
 * Pure: the database answers through `ReachFacts` (prisma-rule-ports.ts).
 */

const id = z.string().min(1).max(191);

/** The rule as the form has it — half-made actions too (only what the reach reads is checked). */
export const reachDraftSchema = z.object({
  companyId: id,
  projectIds: z.array(id).max(200).nullable().default(null),
  actions: z
    .array(
      z.object({
        type: z.string().min(1).max(40),
        groups: z.array(z.string().max(40)).max(10).optional(),
        userIds: z.array(id).max(50).optional(),
        assignees: z.boolean().optional(),
      }),
    )
    .max(MAX_ACTIONS)
    .default([]),
});
export type ReachDraft = z.infer<typeof reachDraftSchema>;

/** A real open task in scope, to preview a message with. */
export interface ReachSampleTask {
  key: string;
  title: string;
  project: string;
  /** 'YYYY-MM-DD' (company time), or null. */
  dueDay: string | null;
}

export interface ReachFacts {
  /** Today in company time ('YYYY-MM-DD'). */
  today(): string;
  /** The company's live projects: the chosen ones that are in it, or all of them (null). */
  projects(companyId: string, projectIds: string[] | null): Promise<string[]>;
  /** The "Project managers" of these projects, as a notice finds them (the people who run each; else the admins). */
  runners(projectIds: string[]): Promise<string[]>;
  /** The active administrators. */
  admins(): Promise<string[]>;
  /** The people on the open tasks of these projects. */
  openTaskPeople(projectIds: string[], want: { assignees: boolean; creators: boolean; watchers: boolean }): Promise<{ assignees: string[]; creators: string[]; watchers: string[] }>;
  /** Of these people, the active staff (never client accounts). */
  activeStaff(userIds: string[]): Promise<string[]>;
  /** How many distinct outside-contact email addresses the open tasks of these projects have. */
  contactEmails(projectIds: string[]): Promise<number>;
  /** One open task of these projects (one with a due date first), or null. */
  sample(projectIds: string[]): Promise<ReachSampleTask | null>;
}

export interface RuleReach {
  projects: number;
  /** No project chosen: every project of the company, now and later. */
  companyWide: boolean;
  /** Distinct active people it may tell. */
  people: number;
  /** Distinct outside contacts it may email. */
  contacts: number;
  /** It has an action that tells people (a notice, a text or a comment). */
  tells: boolean;
  /** It has "Email the external contacts". */
  emails: boolean;
}

export interface DraftReach extends RuleReach {
  /** A task to preview the messages with: its days to the due date (null: none) — or null when none is open. */
  sample: { key: string; title: string; project: string; days: number | null; hasDue: boolean } | null;
}

const TELLS = new Set(['NOTIFY', 'SEND_TEXT', 'ADD_COMMENT']);

/** The reach of a rule (and, with `withSample`, a task to preview its messages with). */
export async function ruleReach(draft: ReachDraft, facts: ReachFacts): Promise<DraftReach>;
export async function ruleReach(draft: ReachDraft, facts: ReachFacts, withSample: false): Promise<RuleReach>;
export async function ruleReach(draft: ReachDraft, facts: ReachFacts, withSample = true): Promise<DraftReach | RuleReach> {
  const companyWide = draft.projectIds === null;
  const projects = draft.projectIds !== null && draft.projectIds.length === 0 ? [] : await facts.projects(draft.companyId, draft.projectIds);
  const tells = draft.actions.some((a) => TELLS.has(a.type));
  const emails = draft.actions.some((a) => a.type === 'EMAIL_CONTACTS');
  const base = { projects: projects.length, companyWide, tells, emails };
  const sample = withSample ? await sampleOf(projects, facts) : undefined;
  const out = (people: number, contacts: number) => (withSample ? { ...base, people, contacts, sample: sample ?? null } : { ...base, people, contacts });
  if (projects.length === 0) return out(0, 0);

  const ids = new Set<string>();
  const want = { assignees: false, creators: false, watchers: false };
  let runners = false;
  let admins = false;
  for (const a of draft.actions) {
    if (a.type === 'NOTIFY') {
      a.userIds?.forEach((u) => ids.add(u));
      for (const g of a.groups ?? []) {
        if (g === 'ASSIGNEES') want.assignees = true;
        if (g === 'CREATOR') want.creators = true;
        if (g === 'WATCHERS') want.watchers = true;
        if (g === 'PROJECT_MANAGERS') runners = true;
        if (g === 'ADMINS') admins = true;
      }
    }
    if (a.type === 'SEND_TEXT') {
      a.userIds?.forEach((u) => ids.add(u));
      if (a.assignees !== false) want.assignees = true;
    }
    // Any comment tells the task's assignees and watchers (comment notices).
    if (a.type === 'ADD_COMMENT') want.assignees = want.watchers = true;
  }
  if (runners) (await facts.runners(projects)).forEach((u) => ids.add(u));
  if (admins) (await facts.admins()).forEach((u) => ids.add(u));
  if (want.assignees || want.creators || want.watchers) {
    const p = await facts.openTaskPeople(projects, want);
    [...p.assignees, ...p.creators, ...p.watchers].forEach((u) => ids.add(u));
  }
  const people = ids.size ? (await facts.activeStaff([...ids])).length : 0;
  const contacts = emails ? await facts.contactEmails(projects) : 0;
  return out(people, contacts);
}

async function sampleOf(projects: string[], facts: ReachFacts): Promise<DraftReach['sample']> {
  if (projects.length === 0) return null;
  const t = await facts.sample(projects);
  if (!t) return null;
  return { key: t.key, title: t.title, project: t.project, days: daysToDue(facts.today(), t.dueDay), hasDue: !!t.dueDay };
}

/** The same facts, each question asked once (the rules list: many rules share projects and groups). */
export function cachedReachFacts(facts: ReachFacts): ReachFacts {
  const memo = new Map<string, Promise<unknown>>();
  const once = <T>(key: string, make: () => Promise<T>): Promise<T> => {
    if (!memo.has(key)) memo.set(key, make());
    return memo.get(key) as Promise<T>;
  };
  const k = (...parts: unknown[]) => JSON.stringify(parts);
  return {
    today: () => facts.today(),
    projects: (c, ids) => once(k('projects', c, ids), () => facts.projects(c, ids)),
    runners: (ps) => once(k('runners', ps), () => facts.runners(ps)),
    admins: () => once(k('admins'), () => facts.admins()),
    openTaskPeople: (ps, want) => once(k('people', ps, want), () => facts.openTaskPeople(ps, want)),
    activeStaff: (ids) => once(k('active', [...ids].sort()), () => facts.activeStaff(ids)),
    contactEmails: (ps) => once(k('contacts', ps), () => facts.contactEmails(ps)),
    sample: (ps) => once(k('sample', ps), () => facts.sample(ps)),
  };
}

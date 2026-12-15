/**
 * AI for projects · the weekly early-warning notice (switch, off by default): on the company's week-start day, from
 * 08:00 company time, each project's managers get one bell notice per active project that has early warnings — in
 * their own language. Sent once a week: the week is kept (a plain stored value, never exposed by the settings API),
 * and a server that is busy at 08:00 sends it at its next look that day.
 */
import { todayKey } from '../../lib/due-date';
import { shiftDay, weekdayOf, zonedClock } from '../../lib/working-days';
import { earlyWarnings } from './early-warnings';
import type { AiProjectsSource } from './ai-projects-source';
import { weeklyNotice, type Lang } from './lang';

export const WEEKLY_NOTICE_TYPE = 'PROJECT_EARLY_WARNING';
export const WEEKLY_MARK_KEY = 'aiProjects.weeklyNoticeSentWeek';
const SEND_FROM_MINUTES = 8 * 60;

export interface WeeklyNoticeDeps {
  source: AiProjectsSource;
  enabled(): Promise<boolean>;
  weekStart(): Promise<number>;
  dailyLimit(): Promise<number>;
  /** The week last sent (a day key), and keep a new one. */
  mark: { get(): Promise<string | null>; set(week: string): Promise<void> };
  notify(n: { userId: string; type: string; title: string; body: string; entityType: string; entityId: string; projectId: string }): Promise<unknown>;
  timeZone: string;
  now?: () => Date;
}

export function createWeeklyRiskNotice(deps: WeeklyNoticeDeps) {
  const now = () => deps.now?.() ?? new Date();

  /** One look: sends this week's notices when it's time and they weren't sent. Returns how many were sent. */
  async function tick(): Promise<number> {
    if (!(await deps.enabled())) return 0;
    const at = now();
    const today = todayKey(deps.timeZone, at);
    const start = await deps.weekStart();
    if (weekdayOf(today) !== start || zonedClock(at, deps.timeZone).minutes < SEND_FROM_MINUTES) return 0;
    if ((await deps.mark.get()) === today) return 0;
    await deps.mark.set(today);
    const limit = (await deps.dailyLimit()) * 10;
    let sent = 0;
    for (const projectId of await deps.source.liveProjectIds()) {
      const facts = await deps.source.project(projectId, at, deps.timeZone);
      if (!facts) continue;
      const people = await deps.source.people([...new Set([...facts.teamIds, ...facts.managerIds, ...facts.tasks.flatMap((t) => t.assigneeIds)])]);
      const names = new Map(people.map((p) => [p.id, p.name]));
      const team = people.filter((p) => facts.teamIds.includes(p.id)).map((p) => p.id);
      const counts = await deps.source.openDueCounts(team, at, new Date(`${shiftDay(today, 14)}T00:00:00Z`));
      // Each recipient's language (owner, 16 Dec 2026): the warnings worded once per language.
      const warningsIn = (lang: Lang) =>
        earlyWarnings(
          { projectStatus: facts.status, idleDays: facts.idleDays, managerIds: facts.managerIds, tasks: facts.tasks, loads: team.map((u) => ({ userId: u, due: counts.get(u) ?? 0, limit })) },
          (id) => names.get(id) ?? 'Someone',
          lang,
        );
      const byLang = new Map<Lang, ReturnType<typeof earlyWarnings>>();
      const inLang = (lang: Lang) => byLang.get(lang) ?? (byLang.set(lang, warningsIn(lang)), byLang.get(lang)!);
      if (!inLang('en').length) continue;
      const langs = new Map(people.map((p) => [p.id, p.lang]));
      for (const userId of facts.managerIds) {
        if (!langs.has(userId)) continue;
        const lang = langs.get(userId)!;
        const warnings = inLang(lang);
        const n = weeklyNotice(lang, { project: facts.name, count: warnings.length, top: warnings[0]!.title });
        await deps.notify({ userId, type: WEEKLY_NOTICE_TYPE, title: n.title, body: n.body, entityType: 'project', entityId: projectId, projectId });
        sent++;
      }
    }
    return sent;
  }

  let timer: ReturnType<typeof setInterval> | null = null;
  return {
    tick,
    start(everyMs = 15 * 60_000, onError: (err: unknown) => void = () => undefined) {
      if (timer) return;
      timer = setInterval(() => void tick().catch(onError), everyMs);
      timer.unref?.();
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}

import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { LEARNING_KEY, learning, type LearningView } from '../../api/learning';
import { plural, t } from '../../lib/i18n';
import { shortDayName } from '../../lib/notify-kinds';
import { ProgressRing } from './ProgressRing';
import { TOUCH_MIN, TickIcon } from './training-ui';

export const LEARNING_SETTINGS_LINK = '/settings#learning-reminders';
export const wholeMinutes = (seconds: number): number => Math.floor(Math.max(0, seconds) / 60);

export function useLearningGoal(enabled = true) {
  return useQuery({ queryKey: LEARNING_KEY, queryFn: () => learning.view(), enabled, staleTime: 30_000, retry: false });
}

/** One day of the week: met (a tick), some learning (a dot), none. */
function DayMark({ d, today }: { d: LearningView['week'][number]; today: string }) {
  const name = shortDayName(new Date(`${d.day}T12:00:00Z`).getUTCDay());
  const words = d.met ? t('goal met') : d.learned ? t('some learning') : d.day > today ? t('still to come') : d.working ? t('no learning') : t('day off');
  return (
    <li className="flex min-w-0 flex-1 flex-col items-center gap-1" aria-label={t('{day}: {words}', { day: name, words })}>
      <span
        aria-hidden="true"
        className={`grid h-7 w-7 place-items-center rounded-full border text-xs font-bold ${
          d.met ? 'border-success bg-success-soft text-success' : d.learned ? 'border-brand/40 bg-brand/10 text-brand' : d.working ? 'border-line-2 bg-surface text-ink-2' : 'border-dashed border-line bg-ground text-ink-2'
        }`}
      >
        {d.met ? <TickIcon /> : d.learned ? <span className="h-2 w-2 rounded-full bg-brand" /> : null}
      </span>
      <span aria-hidden="true" className={`text-xs ${d.day === today ? 'font-bold text-ink' : 'text-ink-2'}`}>
        {name}
      </span>
    </li>
  );
}

/**
 * My learning → Today (owner, 26 Dec 2026): minutes learned of the daily goal, this week's days and the streak. Hidden
 * with nothing unfinished to learn, the goal turned off, or the feature off. (Continue is on the dashboard right under it.)
 */
export function LearningToday({ today }: { today: string }) {
  const v = useLearningGoal().data;
  if (!v?.on || v.goalMinutes === null || v.courses.length === 0) return null;
  const minutes = wholeMinutes(v.today.seconds);
  const left = Math.max(1, Math.ceil((v.goalMinutes * 60 - v.today.seconds) / 60));
  return (
    <section aria-labelledby="learning-today" className="card card-pad flex flex-wrap items-center gap-x-6 gap-y-4">
      <div className="flex min-w-0 flex-[1_1_18rem] items-center gap-4">
        <ProgressRing done={Math.min(minutes, v.goalMinutes)} total={v.goalMinutes} size={72} text={String(minutes)} label={t('{done} of {goal} minutes learned today', { done: minutes, goal: v.goalMinutes })} />
        <div className="min-w-0">
          <h2 id="learning-today" className="font-display text-base font-bold text-ink">
            {t('Today')}
          </h2>
          <p className="text-sm text-ink">{t('{done} of {goal} minutes', { done: minutes, goal: v.goalMinutes })}</p>
          <p className={`text-sm ${v.today.met ? 'font-semibold text-success' : 'text-ink-2'}`}>
            {v.today.met ? t('Goal reached. Well done.') : plural(left, { one: '{count} minute to go', other: '{count} minutes to go' })}
          </p>
        </div>
      </div>
      <div className="min-w-0 flex-[1_1_17rem]">
        <ul aria-label={t('This week')} className="flex max-w-md gap-1">
          {v.week.map((d) => (
            <DayMark key={d.day} d={d} today={today} />
          ))}
        </ul>
      </div>
      <div className="flex flex-[1_1_12rem] flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className="text-sm text-ink-2">
          {v.streak > 0 ? <span className="font-semibold text-ink">{plural(v.streak, { one: '{count} working day in a row', other: '{count} working days in a row' })}</span> : t('Meet the goal today to start a streak.')}
        </p>
        <Link to={LEARNING_SETTINGS_LINK} className={`inline-flex items-center text-sm font-semibold text-brand hover:underline ${TOUCH_MIN}`}>
          {t('Goal and reminders')}
        </Link>
      </div>
    </section>
  );
}

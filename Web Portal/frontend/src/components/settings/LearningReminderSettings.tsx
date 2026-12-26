import { useId, type ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { FREQUENCIES, GOAL_CHOICES, LEARNING_KEY, learning, type Frequency, type GoalMinutes, type LearningPrefs, type LearningView } from '../../api/learning';
import { msg, plural, t } from '../../lib/i18n';
import { SettingCardTitle } from '../settings-hub/SettingCardTitle';
import { LoadError } from '../ui/LoadError';
import { Toggle } from '../ui/Toggle';
import { fieldClass } from '../ui/Field';
import { useLearningGoal } from '../training/LearningToday';
import { trainingProblem } from '../training/training-ui';

export const FREQUENCY_WORDS: Record<Frequency, { label: string; about: string }> = {
  SMART: { label: msg('Smart'), about: msg('After 2 working days without learning, then every 3; once a week if you stay away.') },
  DAILY: { label: msg('Every working day'), about: msg('Only on days when the goal isn’t met yet.') },
  WEEKLY: { label: msg('Once a week'), about: msg('On the first working day of the week.') },
  OFF: { label: msg('Off'), about: msg('No reminders to go on with a course.') },
};
/** Every half hour (and the saved time, if it is another). */
export const timeChoices = (now: string): string[] => [...new Set([...Array.from({ length: 48 }, (_, i) => `${String(i >> 1).padStart(2, '0')}:${i % 2 ? '30' : '00'}`), now])].sort();

/** One setting: its words, then its control (under the words when there is no room; a switch, without `htmlFor`, always beside them). */
export function SettingRow({ label, htmlFor, about, children }: { label: string; htmlFor?: string; about?: ReactNode; children: ReactNode }) {
  return (
    <div className={`flex items-center justify-between gap-x-4 gap-y-2 py-3 ${htmlFor ? 'flex-wrap' : ''}`}>
      <div className="min-w-0 flex-[1_1_14rem]">
        {htmlFor ? (
          <label htmlFor={htmlFor} className="text-sm font-medium text-ink">
            {label}
          </label>
        ) : (
          <div className="text-sm font-medium text-ink">{label}</div>
        )}
        {about ? <div className="text-xs text-ink-2">{about}</div> : null}
      </div>
      <div className={htmlFor ? 'w-full flex-none sm:w-56' : 'flex-none'}>{children}</div>
    </div>
  );
}

/**
 * Settings → Notifications → Learning reminders (owner, 26 Dec 2026): the person's own daily goal, how often and when
 * they are reminded, well-done messages, and one course's reminders stopped. "As the site" follows the administrator's
 * default. Bell, push and email are in "What reaches you" (Learning goals and reminders).
 */
export function LearningReminderSettings() {
  const ids = { goal: useId(), often: useId(), time: useId() };
  const qc = useQueryClient();
  const q = useLearningGoal();
  const done = { onSuccess: (v: LearningView) => qc.setQueryData(LEARNING_KEY, v) };
  const save = useMutation({ mutationFn: (p: LearningPrefs) => learning.save(p), ...done });
  const mute = useMutation({ mutationFn: (m: { id: string; muted: boolean }) => learning.mute(m.id, m.muted), ...done });
  const v = q.data;
  const busy = save.isPending || mute.isPending;
  const problem = save.error ?? mute.error;
  const set = (p: LearningPrefs) => {
    mute.reset();
    save.mutate(p);
  };
  const frequency = (f: Frequency) => t(FREQUENCY_WORDS[f].label);
  return (
    <section id="learning-reminders" className="card card-pad h-full min-w-0 scroll-mt-36 lg:scroll-mt-20" aria-labelledby="learning-reminders-heading">
      <SettingCardTitle id="learning-reminders-heading" icon="learn" chip={v && !v.on ? { text: t('Off for everyone'), tone: 'warning' } : null}>
        {t('Learning reminders')}
      </SettingCardTitle>
      <p className="mb-2 text-sm text-ink-2">{t('A small daily goal and a nudge to finish the courses you were given or started. At most one message a day, and none on days off, in quiet hours or during Pause.')}</p>
      {problem ? (
        <p role="alert" className="mb-2 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          {trainingProblem(problem, t('Couldn’t save that change. Please try again.'))}
        </p>
      ) : null}
      {q.isError ? (
        <LoadError what={t('your learning goal')} onRetry={() => void q.refetch()} />
      ) : !v ? (
        <div className="skeleton h-40 rounded-xl" role="status" aria-label={t('Loading your learning goal')} />
      ) : !v.on ? (
        <p className="rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning">{t('Your administrator has turned learning goals and reminders off.')}</p>
      ) : (
        <>
          <div className="divide-y divide-line border-t border-line">
            <SettingRow label={t('Daily goal')} htmlFor={ids.goal} about={t('Minutes of learning on a working day.')}>
              <select
                id={ids.goal}
                className={fieldClass(false, 'w-full')}
                disabled={busy}
                value={v.own.goalOff ? 'off' : (v.own.goalMinutes ?? '')}
                onChange={(e) => set(e.target.value === 'off' ? { goalOff: true } : { goalOff: false, goalMinutes: e.target.value ? (Number(e.target.value) as GoalMinutes) : null })}
              >
                <option value="">{t('As the site ({choice})', { choice: plural(v.defaults.goalMinutes, { one: '{count} minute', other: '{count} minutes' }) })}</option>
                {GOAL_CHOICES.map((g) => (
                  <option key={g} value={g}>
                    {plural(g, { one: '{count} minute', other: '{count} minutes' })}
                  </option>
                ))}
                <option value="off">{t('No goal')}</option>
              </select>
            </SettingRow>
            <SettingRow label={t('Remind me')} htmlFor={ids.often} about={t(FREQUENCY_WORDS[v.frequency].about)}>
              <select id={ids.often} className={fieldClass(false, 'w-full')} disabled={busy} value={v.own.frequency ?? ''} onChange={(e) => set({ frequency: (e.target.value || null) as Frequency | null })}>
                <option value="">{t('As the site ({choice})', { choice: frequency(v.defaults.frequency) })}</option>
                {FREQUENCIES.map((f) => (
                  <option key={f} value={f}>
                    {frequency(f)}
                  </option>
                ))}
              </select>
            </SettingRow>
            {v.frequency !== 'OFF' ? (
              <SettingRow label={t('Reminder time')} htmlFor={ids.time} about={v.timeIsQuiet ? <span className="font-medium text-warning">{t('This time is in your quiet hours, so no reminder can come. Choose another time.')}</span> : t('Company time.')}>
                <select id={ids.time} className={fieldClass(false, 'w-full')} disabled={busy} value={v.own.remindAt ?? ''} onChange={(e) => set({ remindAt: e.target.value || null })}>
                  <option value="">{t('As the site ({choice})', { choice: v.defaults.remindAt })}</option>
                  {timeChoices(v.own.remindAt ?? v.defaults.remindAt).map((x) => (
                    <option key={x} value={x}>
                      {x}
                    </option>
                  ))}
                </select>
              </SettingRow>
            ) : null}
            <SettingRow label={t('Well-done messages')} about={t('At a quarter, half and three quarters of a course, and after 5, 10 and 20 working days in a row.')}>
              <Toggle on={v.wellDone} onChange={() => set({ wellDone: !v.wellDone })} label={t('Well-done messages')} disabled={busy} />
            </SettingRow>
          </div>
          {v.courses.length ? (
            <div className="border-t border-line pt-3">
              <h3 className="text-sm font-medium text-ink">{t('Your unfinished courses')}</h3>
              <ul className="divide-y divide-line">
                {v.courses.map((c) => (
                  <li key={c.id} className="flex items-center justify-between gap-4 py-2.5">
                    <span className="min-w-0">
                      <span dir="auto" className="block text-sm text-ink [overflow-wrap:anywhere]">
                        {c.title}
                      </span>
                      <span className="block text-xs text-ink-2">{c.muted ? t('Reminders stopped for this course') : t('Reminders on')}</span>
                    </span>
                    <Toggle
                      on={!c.muted}
                      onChange={() => {
                        save.reset();
                        mute.mutate({ id: c.id, muted: !c.muted });
                      }}
                      label={t('Reminders for {course}', { course: c.title })}
                      disabled={busy}
                    />
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <p className="mt-3 border-t border-line pt-3 text-xs text-ink-2">{t('Who can see your learning minutes: you, and the people who can already see you in Learning Hub reports (administrators, your Training managers and the managers of your projects).')}</p>
        </>
      )}
    </section>
  );
}

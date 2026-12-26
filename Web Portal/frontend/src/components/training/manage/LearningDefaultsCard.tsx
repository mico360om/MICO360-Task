import { useId } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FREQUENCIES, GOAL_CHOICES, LEARNING_KEY, LEARNING_SETTINGS_KEY, learning, type Frequency, type GoalMinutes, type LearningSettings } from '../../../api/learning';
import { plural, t } from '../../../lib/i18n';
import { SettingCardTitle } from '../../settings-hub/SettingCardTitle';
import { FREQUENCY_WORDS, SettingRow, timeChoices } from '../../settings/LearningReminderSettings';
import { LoadError } from '../../ui/LoadError';
import { Toggle } from '../../ui/Toggle';
import { fieldClass } from '../../ui/Field';
import { Notice, problemText } from './manage-ui';

/** System Settings → Learning goals and reminders (administrators): on or off, and the site's defaults. A person's own choice stays. */
export function LearningDefaultsCard() {
  const ids = { title: useId(), goal: useId(), often: useId(), time: useId() };
  const qc = useQueryClient();
  const q = useQuery({ queryKey: LEARNING_SETTINGS_KEY, queryFn: () => learning.settings() });
  const save = useMutation({
    mutationFn: (s: Partial<LearningSettings>) => learning.saveSettings(s),
    onSuccess: (s) => {
      qc.setQueryData(LEARNING_SETTINGS_KEY, s);
      void qc.invalidateQueries({ queryKey: LEARNING_KEY });
    },
  });
  // An answer that can't be read shows the card's own problem; it never takes System Settings down.
  const s = q.data && FREQUENCY_WORDS[q.data.frequency] ? q.data : undefined;
  const off = save.isPending || !s?.on;
  return (
    <section aria-labelledby={ids.title} className="card card-pad h-full min-w-0">
      <SettingCardTitle id={ids.title} icon="learn">
        {t('Learning goals and reminders')}
      </SettingCardTitle>
      <p className="mb-2 text-sm text-ink-2">{t('For staff with a course they were given or started and haven’t finished. Each person can choose their own goal, how often and when; changing these never changes a person’s own choice.')}</p>
      {save.isError ? (
        <div className="mb-2">
          <Notice>{t('Couldn’t save that change. {problem}', { problem: problemText(save.error) })}</Notice>
        </div>
      ) : null}
      {q.isError || (q.data && !s) ? (
        <LoadError what={t('the learning goal')} onRetry={() => void q.refetch()} />
      ) : !s ? (
        <div className="skeleton h-40 rounded-xl" role="status" aria-label={t('Loading the learning goal')} />
      ) : (
        <div className="divide-y divide-line border-t border-line">
          <SettingRow label={t('Goals and reminders')} about={s.on ? t('On for everyone they are for.') : t('Off: no goals, no learning time and no reminders.')}>
            <Toggle on={s.on} onChange={() => save.mutate({ on: !s.on })} label={t('Learning goals and reminders')} disabled={save.isPending} />
          </SettingRow>
          <SettingRow label={t('Daily goal')} htmlFor={ids.goal}>
            <select id={ids.goal} className={fieldClass(false, 'w-full')} disabled={off} value={s.goalMinutes} onChange={(e) => save.mutate({ goalMinutes: Number(e.target.value) as GoalMinutes })}>
              {GOAL_CHOICES.map((g) => (
                <option key={g} value={g}>
                  {plural(g, { one: '{count} minute', other: '{count} minutes' })}
                </option>
              ))}
            </select>
          </SettingRow>
          <SettingRow label={t('How often')} htmlFor={ids.often} about={t(FREQUENCY_WORDS[s.frequency].about)}>
            <select id={ids.often} className={fieldClass(false, 'w-full')} disabled={off} value={s.frequency} onChange={(e) => save.mutate({ frequency: e.target.value as Frequency })}>
              {FREQUENCIES.map((f) => (
                <option key={f} value={f}>
                  {t(FREQUENCY_WORDS[f].label)}
                </option>
              ))}
            </select>
          </SettingRow>
          <SettingRow label={t('Reminder time')} htmlFor={ids.time} about={t('Company time.')}>
            <select id={ids.time} className={fieldClass(false, 'w-full')} disabled={off} value={s.remindAt} onChange={(e) => save.mutate({ remindAt: e.target.value })}>
              {timeChoices(s.remindAt).map((x) => (
                <option key={x} value={x}>
                  {x}
                </option>
              ))}
            </select>
          </SettingRow>
        </div>
      )}
    </section>
  );
}

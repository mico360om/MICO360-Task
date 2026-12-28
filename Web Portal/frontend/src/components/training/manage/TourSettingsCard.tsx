import { useId } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { TrainingSettings } from '../../../api/training';
import { LoadError } from '../../ui/LoadError';
import { Toggle } from '../../ui/Toggle';
import { Notice, problemText } from './manage-ui';
import { manageKeys, tc } from './manage-queries';
import { SettingCardTitle } from '../../settings-hub/SettingCardTitle';
import { t } from '../../../lib/i18n';

/**
 * System Settings → Learning Hub (administrators; owner 17, moved here from Manage on 12 Nov — R8): the first-time
 * tour, on or off per company. New accounts whose primary company has it off don't see it on their own; anyone can
 * still see it again from "Tour of the site".
 */
export function TourSettingsCard() {
  const headingId = useId();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: manageKeys.settings, queryFn: () => tc().settings() });
  const save = useMutation({
    mutationFn: (change: { tourOff?: string[]; mandatoryEmails?: boolean }) => tc().saveSettings(change),
    onSuccess: (next) => qc.setQueryData<TrainingSettings>(manageKeys.settings, next),
  });
  const s = q.data;
  const companies = Array.isArray(s?.companies) ? s.companies : [];
  const savedOff = Array.isArray(s?.tourOff) ? s.tourOff : [];
  const offNow = (save.isPending ? save.variables?.tourOff : null) ?? savedOff;
  const emailsNow = (save.isPending ? save.variables?.mandatoryEmails : undefined) ?? s?.mandatoryEmails ?? true;

  return (
    <section aria-labelledby={headingId} className="card card-pad h-full min-w-0">
      <SettingCardTitle id={headingId} icon="learn">
        {t('Learning Hub')}</SettingCardTitle>
      {s && typeof s.mandatoryEmails === 'boolean' ? (
        <div className="mb-4 flex items-center justify-between gap-4 border-b border-line pb-4">
          <div className="min-w-0">
            <p className="text-sm font-medium text-ink">{t('Emails about mandatory courses')}</p>
            <p className="text-sm text-ink-2">{t('People get an email, besides the notification, when a mandatory course is due soon or late. Each person can turn their own off.')}</p>
          </div>
          <Toggle
            on={emailsNow}
            label={t('Emails about mandatory courses')}
            disabled={save.isPending}
            onChange={() => {
              save.reset();
              save.mutate({ mandatoryEmails: !emailsNow });
            }}
          />
        </div>
      ) : null}
      <p className="mb-3 text-sm text-ink-2">
        {t('New accounts see a short tour of the site the first time they sign in (staff: six steps; clients: three). They can skip it and see it again from “Tour of the site” (staff: in the account menu). Switch it off for a company whose people don’t need it.')}</p>
      {save.isError ? (
        <div className="mb-3">
          <Notice>{t('Couldn’t save that change. {problem}', { problem: problemText(save.error) })}</Notice>
        </div>
      ) : null}
      {q.isError ? (
        <LoadError what={t('the tour setting')} onRetry={() => void q.refetch()} />
      ) : !s ? (
        <div className="skeleton h-24 rounded-xl" role="status" aria-label={t('Loading the tour setting')} />
      ) : companies.length === 0 ? (
        <p className="text-sm text-ink-2">{t('No companies yet.')}</p>
      ) : (
        <ul className="divide-y divide-line rounded-lg border border-line">
          {companies.map((c) => {
            const on = !offNow.includes(c.id);
            return (
              <li key={c.id} className="flex items-center justify-between gap-4 px-3 py-2.5">
                <div className="min-w-0">
                  <span dir="auto" className="block text-sm font-medium text-ink [overflow-wrap:anywhere]">
                    {c.name}
                  </span>
                  <span className="block text-xs text-ink-2">{on ? t('Tour shown to new accounts') : t('Tour off')}</span>
                </div>
                <Toggle
                  on={on}
                  label={t('First-time tour: {company}', { company: c.name })}
                  disabled={save.isPending}
                  onChange={() => {
                    save.reset();
                    save.mutate({ tourOff: savedOff.includes(c.id) ? savedOff.filter((x) => x !== c.id) : [...savedOff, c.id] });
                  }}
                />
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

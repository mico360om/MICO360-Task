import { useId } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { smsApi, type SmsKindSettings } from '../../api/sms';
import { ApiError } from '../../lib/api-client';
import { LoadError } from '../ui/LoadError';
import { Toggle } from '../ui/Toggle';
import { fieldClass } from '../ui/Field';
import { msg, plural, t } from '../../lib/i18n';

export const SMS_KINDS_KEY = ['sms', 'kinds'] as const;

type KindKey = Exclude<keyof SmsKindSettings, 'approvalHours'>;

/** The new kinds (owner, 12 Dec 2026; automatic rules 16 Dec 2026), each with one line saying what it sends. Super Urgent stays as it is. */
export const SMS_KIND_ROWS: { key: KindKey; name: string; line: string }[] = [
  { key: 'meeting', name: msg('Meeting starting soon'), line: msg('15 minutes before a meeting, to the organizer and everyone who accepted. Sent even in quiet hours.') },
  { key: 'signIn', name: msg('Sign-in code'), line: msg('People with two-step sign-in can get their code by SMS. If SMS isn’t working, the code goes by email.') },
  { key: 'approval', name: msg('Approval waiting too long'), line: msg('One SMS to the people who can approve a task or a room booking that has waited too long.') },
  { key: 'urgentOverdue', name: msg('Urgent task overdue'), line: msg('One SMS to each person on an Urgent task the morning after it was due.') },
  { key: 'system', name: msg('System alerts'), line: msg('Admins only: a failed backup, a job failing again and again, a restart after a crash, or the SMS phone offline. At most 5 a day.') },
  { key: 'rule', name: msg('Automatic rules'), line: msg('The text an automatic rule’s “Send SMS / WhatsApp” action sends to the people it names. At most 10 a day per person.') },
];

const words = (e: unknown) => (e instanceof ApiError && e.status < 500 && e.message ? e.message : t('Couldn’t save it. Please try again.'));

/** System Settings → SMS → "What sends an SMS": one switch per kind, and when to remind approvers. */
export function SmsKindsCard() {
  const api = smsApi(apiClient);
  const qc = useQueryClient();
  const hoursId = useId();
  const q = useQuery({ queryKey: SMS_KINDS_KEY, queryFn: () => api.kinds() });
  const save = useMutation({ mutationFn: (v: SmsKindSettings) => api.saveKinds(v), onSuccess: (v) => qc.setQueryData(SMS_KINDS_KEY, v) });
  const v = q.data;
  const change = (patch: Partial<SmsKindSettings>) => v && save.mutate({ ...v, ...patch });
  return (
    <section className="card card-pad" aria-labelledby="sms-kinds-heading" data-sms-kinds>
      <h2 id="sms-kinds-heading" className="eyebrow mb-1">{t('What sends an SMS')}</h2>
      <p className="mb-3 text-sm text-ink-2">{t('Super Urgent tasks always send. Turn on the others you want. People can still turn each one off for themselves.')}</p>
      {q.isError ? (
        <LoadError what={t('the SMS kinds')} onRetry={() => void q.refetch()} />
      ) : !v ? (
        <p className="text-sm text-ink-2">{t('Loading…')}</p>
      ) : (
        <ul className="grid gap-3">
          {SMS_KIND_ROWS.map((row) => (
            <li key={row.key} className="grid gap-2" data-sms-kind={row.key}>
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-ink">{t(row.name)}</p>
                  <p id={`${hoursId}-${row.key}`} className="text-xs text-ink-2">{t(row.line)}</p>
                </div>
                <Toggle on={v[row.key]} onChange={() => change({ [row.key]: !v[row.key] })} label={t(row.name)} disabled={save.isPending} describedBy={`${hoursId}-${row.key}`} />
              </div>
              {row.key === 'approval' ? (
                <label className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="text-ink">{t('Remind the approver by SMS after')}</span>
                  <select className={fieldClass(false, 'w-auto')} value={v.approvalHours} onChange={(e) => change({ approvalHours: Number(e.target.value) as SmsKindSettings['approvalHours'] })} disabled={save.isPending}>
                    {[4, 8, 24, 48].map((h) => (
                      <option key={h} value={h}>{plural(h, { one: '{count} working hour', other: '{count} working hours' })}</option>
                    ))}
                  </select>
                </label>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      <p className="mt-3 text-xs text-ink-2">{t('For the site being completely down, use an outside uptime monitor.')}</p>
      {save.isError ? <p role="alert" className="mt-2 text-sm text-danger">{words(save.error)}</p> : null}
    </section>
  );
}

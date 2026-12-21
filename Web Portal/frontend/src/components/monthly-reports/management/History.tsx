import { Link } from 'react-router-dom';
import type { ManagementReportDetail, ManagementReportMeta, ManagementSend } from '../../../api/monthly-reports';
import { dateTimeText } from '../../../lib/i18n/day-words-l10n';
import { plural, t } from '../../../lib/i18n';
import { reasonWord, stateTone, stateWord, viaWord } from '../../../lib/management-reports';
import { Badge, type BadgeTone } from '../../ui/Badge';
import { LoadError } from '../../ui/LoadError';

type Person = NonNullable<ManagementSend['people']>[number];
const RESULT = (p: Person): { word: string; tone: BadgeTone } =>
  p.result === 'SENT' ? { word: t('Sent'), tone: 'success' } : p.result === 'SKIPPED' ? { word: t('Not sent'), tone: 'warning' } : p.result === 'FAILED' ? { word: t('Failed'), tone: 'danger' } : { word: t('Not confirmed'), tone: 'warning' };

/** Every sending of this version: when, by whom, and what happened to each person (administrators). */
export function SendHistory({ d, timeZone }: { d: ManagementReportDetail; timeZone: string }) {
  return (
    <section className="card card-pad" aria-labelledby="mr-sends" data-sends>
      <h2 id="mr-sends" className="mb-2 font-display text-base font-semibold text-ink">{t('Distribution history')}</h2>
      {d.sends.length ? (
        <>
          <ul className="flex flex-col gap-3 text-sm">
            {d.sends.map((s, n) => (
              <li key={n} className="text-ink" data-send>
                <p className="font-medium">{dateTimeText(s.sentAt, timeZone)}</p>
                <p className="text-xs text-ink-2">
                  {s.auto ? t('Automatic') : <bdi>{s.by ?? t('Removed person')}</bdi>} · {plural(s.recipients, { one: '{count} person', other: '{count} people' })} · {t('Version {version}', { version: s.version })}
                </p>
                {s.people?.length ? (
                  <details className="mt-1" data-send-people>
                    <summary className="cursor-pointer text-xs font-medium text-brand touch-wide:py-3">{t('Who received it')}</summary>
                    <ul className="mt-1.5 divide-y divide-line rounded-lg border border-line">
                      {s.people.map((p, i) => {
                        const r = RESULT(p);
                        return (
                          <li key={i} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 px-2.5 py-2 text-xs">
                            <span className="min-w-0 flex-1 basis-32">
                              <bdi className="block font-medium text-ink [overflow-wrap:anywhere]">{p.name || p.email}</bdi>
                              {p.name && p.email ? <span className="block text-ink-2 [overflow-wrap:anywhere]" dir="ltr">{p.email}</span> : null}
                              <span className="block text-ink-2">{p.role === 'CC' ? t('CC') : t('To')} · {viaWord(p.via)}{p.reason ? ` · ${reasonWord(p.reason)}` : ''}</span>
                            </span>
                            <Badge tone={r.tone}>{r.word}</Badge>
                          </li>
                        );
                      })}
                    </ul>
                  </details>
                ) : null}
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-ink-2">{t('“Sent” means our email service accepted it. It doesn’t prove the email was opened.')}</p>
        </>
      ) : (
        <p className="text-sm text-ink-2">{t('This version hasn’t been sent yet.')}</p>
      )}
    </section>
  );
}

/** Every version of this company and month, newest first: who prepared and approved it. */
export function VersionList({ id, versions, loading, failed, onRetry, timeZone }: { id: string; versions: ManagementReportMeta[]; loading: boolean; failed: boolean; onRetry: () => void; timeZone: string }) {
  return (
    <section className="card card-pad" aria-labelledby="mr-versions" data-versions>
      <h2 id="mr-versions" className="mb-2 font-display text-base font-semibold text-ink">{t('Versions')}</h2>
      {failed ? <LoadError what={t('the versions')} onRetry={onRetry} /> : null}
      {loading ? <div className="skeleton h-16 rounded-lg" aria-hidden="true" /> : null}
      <ul className="flex flex-col gap-1">
        {versions.map((v) => (
          <li key={v.id}>
            <Link to={`/management-reports/${encodeURIComponent(v.id)}`} aria-current={v.id === id ? 'page' : undefined} className={`block rounded-lg px-2 py-2 text-sm hover:bg-ground ${v.id === id ? 'bg-ground' : ''}`}>
              <span className="flex flex-wrap items-center gap-2">
                <span className={v.id === id ? 'font-semibold text-ink' : 'text-ink'}>{t('Version {version}', { version: v.version })}</span>
                <Badge tone={stateTone(v.state)}>{stateWord(v.state)}</Badge>
              </span>
              <span className="mt-0.5 block text-xs text-ink-2">
                {dateTimeText(v.builtAt, timeZone)} · {v.builtAuto ? t('Automatic') : <bdi>{v.builtBy ?? t('Removed person')}</bdi>}
                {v.aiMarked ? ` · ${t('Prepared with AI')}` : ''}
              </span>
              {v.approvedAt ? <span className="block text-xs text-ink-2">{t('Approved by {name} on {when}.', { name: v.approvedBy ?? t('Removed person'), when: dateTimeText(v.approvedAt, timeZone) })}</span> : null}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

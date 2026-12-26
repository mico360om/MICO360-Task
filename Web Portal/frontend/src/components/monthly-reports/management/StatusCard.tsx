import type { ReactNode } from 'react';
import type { ManagementReportDetail } from '../../../api/monthly-reports';
import { dateTimeText, dayText } from '../../../lib/i18n/day-words-l10n';
import { plural, t } from '../../../lib/i18n';
import { preparedWithAi, stateTone, stateWord } from '../../../lib/management-reports';
import { Badge } from '../../ui/Badge';

/** Where this version stands: draft, approved and locked, or sent; who prepared and approved it; and what to do next. */
export function StatusCard({ d, timeZone, actions }: { d: ManagementReportDetail; timeZone: string; actions?: ReactNode }) {
  const c = d.content;
  // Administrators approve; a company Manager runs the report and asks them to (26 Dec 2026).
  const runs = d.can.build;
  const waits = runs && !d.approvedAt;
  const asked = waits ? d.approvalAsked : null;
  const next = !runs
    ? null
    : waits && !d.can.approve
      ? asked
        ? t('Waiting for an administrator to approve it. You will get a notice, and then it can be sent.')
        : t('Check the report, then ask for approval. Once an administrator approves it, it is locked and you can send it.')
    : waits
      ? d.state === 'LEGACY'
        ? t('This report was made before approvals. Approve it before sending it again.')
        : t('Check the report, then approve it. Approving locks it, and it can then be sent to management.')
      : t('Approved and locked. To change something, build a new version: it starts as a draft.');
  return (
    <section className={`card card-pad ${waits ? 'border-warning/40' : ''}`} aria-labelledby="mr-cover" data-cover data-state={d.state}>
      <h2 id="mr-cover" className="sr-only">{t('Status')}</h2>
      <div className="flex flex-wrap items-start gap-x-6 gap-y-3">
        <div className="min-w-0 flex-1 basis-72">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={stateTone(d.state)} dot>{stateWord(d.state)}</Badge>
            <Badge tone="neutral">{t('Version {version}', { version: d.version })}</Badge>
            <Badge tone={c.cover.missing ? 'neutral' : 'success'}>{t('{approved} of {total} reports approved', { approved: c.cover.approved, total: c.cover.reports })}</Badge>
            {c.cover.missing ? <Badge tone="warning">{plural(c.cover.missing, { one: '{count} report missing', other: '{count} reports missing' })}</Badge> : null}
            {preparedWithAi(d) ? <Badge tone="brand">{t('Prepared with AI')}</Badge> : null}
          </div>
          {next ? <p className="mt-2 text-sm font-medium text-ink" data-next-step>{next}</p> : null}
          {asked ? <p className="mt-1.5 text-sm text-ink-2" data-approval-asked>{t('{name} asked for approval on {when}.', { name: asked.by, when: dateTimeText(asked.at, timeZone) })}</p> : null}
          <p className="mt-1.5 text-sm text-ink-2">
            {d.builtAuto
              ? t('Prepared automatically on {when}.', { when: dateTimeText(d.builtAt, timeZone) })
              : t('Prepared by {name} on {when}.', { name: d.builtBy ?? t('Removed person'), when: dateTimeText(d.builtAt, timeZone) })}{' '}
            {t('Figures as at {date}.', { date: dayText(c.cover.builtOn) })}
          </p>
          {d.approvedAt ? <p className="text-sm text-ink-2" data-approved-by>{t('Approved by {name} on {when}.', { name: d.approvedBy ?? t('Removed person'), when: dateTimeText(d.approvedAt, timeZone) })}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2 max-sm:w-full max-sm:[&>*]:flex-1">{actions}</div> : null}
      </div>
    </section>
  );
}

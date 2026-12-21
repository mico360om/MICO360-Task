import type { DistributionPlan, PlanPerson } from '../../../api/monthly-reports';
import { plural, t } from '../../../lib/i18n';
import { reasonWord, viaWord } from '../../../lib/management-reports';
import { Badge } from '../../ui/Badge';

const Role = ({ role }: { role: 'TO' | 'CC' }) => <Badge tone={role === 'CC' ? 'info' : 'neutral'}>{role === 'CC' ? t('CC') : t('To')}</Badge>;

function Row({ p, skipped }: { p: PlanPerson; skipped?: boolean }) {
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm" {...(skipped ? { 'data-skipped': p.email } : { 'data-recipient': p.email })}>
      <Role role={p.role} />
      <span className="min-w-0 flex-1 basis-40">
        <bdi className="block font-medium text-ink [overflow-wrap:anywhere]">{p.name || p.email}</bdi>
        {p.name && p.email ? <span className="block text-xs text-ink-2 [overflow-wrap:anywhere]" dir="ltr">{p.email}</span> : null}
        {!p.userId ? <span className="block text-xs text-ink-2">{t('Outside address')}</span> : null}
      </span>
      <span className="text-xs font-medium text-ink-2">{skipped || p.via === 'NONE' ? (p.reason ? reasonWord(p.reason) : t('Notice only')) : viaWord(p.via)}</span>
    </li>
  );
}

/** Who a report goes to, exactly as the server will send it: each person, their address and what they get; then who is left out and why. */
export function PlanList({ plan }: { plan: DistributionPlan }) {
  return (
    <div className="flex flex-col gap-4" data-plan={plan.key}>
      {plan.tooLarge ? <p role="note" className="rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-sm text-ink">{t('The PDF is too large to attach. Staff still get a sign-in link; outside addresses get nothing and are recorded as “Not sent: file too large”.')}</p> : null}
      <section aria-label={t('Who receives it')}>
        <h3 className="mb-1.5 text-sm font-semibold text-ink">{plural(plan.people.length, { one: '{count} person receives it', other: '{count} people receive it' })}</h3>
        {plan.people.length ? (
          <ul className="divide-y divide-line rounded-xl border border-line">{plan.people.map((p, i) => <Row key={i} p={p} />)}</ul>
        ) : (
          <p className="rounded-lg bg-ground px-3 py-2 text-sm text-ink-2">{t('Nobody is on the distribution list yet.')}</p>
        )}
      </section>
      {plan.skipped.length ? (
        <section aria-label={t('Left out')}>
          <h3 className="mb-1.5 text-sm font-semibold text-ink">{plural(plan.skipped.length, { one: '{count} person is left out', other: '{count} people are left out' })}</h3>
          <ul className="divide-y divide-line rounded-xl border border-dashed border-line">{plan.skipped.map((p, i) => <Row key={i} p={p} skipped />)}</ul>
        </section>
      ) : null}
      <p className="text-xs text-ink-2">{t('Everyone gets their own email: nobody sees another person’s address.')}</p>
    </div>
  );
}

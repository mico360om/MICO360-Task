import type { ReactNode } from 'react';
import type { HealthRag } from '../../api/monthly-reports';
import { OVERDUE_CLASS, healthClass } from '../../lib/colour-classes';
import { t } from '../../lib/i18n';

const CHIP = 'inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-xs font-semibold';

/** "Overdue" in the one overdue colour (lib/colour-classes): a report still owed after its due day. */
export function OverdueChip() {
  return <span className={`${CHIP} ${OVERDUE_CLASS.chip}`} data-overdue>{t('Overdue')}</span>;
}

/** A project's health in the health colours, with a dot: On track, At risk, Off track. */
export function HealthChip({ rag, children }: { rag: HealthRag; children: ReactNode }) {
  const tone = healthClass(rag);
  return (
    <span className={`${CHIP} ${tone?.chip ?? 'bg-ground text-ink-2'}`} data-health={rag}>
      <span className={`h-1.5 w-1.5 flex-none rounded-full ${tone?.dot ?? 'bg-ink-3'}`} aria-hidden="true" />
      {children}
    </span>
  );
}

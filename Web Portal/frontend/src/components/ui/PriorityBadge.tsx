import { PRIORITY_CLASS } from '../../lib/colour-classes';
import { msg, t } from '../../lib/i18n';

export type Priority = 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT' | 'SUPER_URGENT';

const LABEL: Record<Priority, string> = { LOW: msg('Low'), NORMAL: msg('Normal'), HIGH: msg('High'), URGENT: msg('Urgent'), SUPER_URGENT: msg('Super Urgent') };

/**
 * Lucide's "zap" (ISC licence), drawn here: the site has no icon package and none is added for one icon.
 * Super Urgent's mark (owner, 11 Dec 2026).
 */
export function ZapIcon({ size = 12, className }: { size?: number; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z" />
    </svg>
  );
}

/**
 * A priority pill in the one colour scheme (1.23.8, lib/colour-classes): Super Urgent filled red with a bolt ·
 * Urgent red · High orange · Normal blue-grey · Low grey — the word always on it (never colour alone), light and dark.
 */
export function PriorityBadge({ priority }: { priority: Priority }) {
  const superUrgent = priority === 'SUPER_URGENT';
  return (
    <span
      data-priority={priority}
      className={`${superUrgent ? 'inline-flex items-center gap-1' : 'inline-block'} rounded-md px-2 py-0.5 text-xs font-semibold ${(PRIORITY_CLASS[priority] ?? PRIORITY_CLASS.NORMAL).chip}`}
    >
      {superUrgent ? <ZapIcon /> : null}
      {LABEL[priority] ? t(LABEL[priority]) : priority}
    </span>
  );
}

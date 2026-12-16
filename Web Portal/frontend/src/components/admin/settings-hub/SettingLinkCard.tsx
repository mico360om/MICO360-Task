import { Link } from 'react-router-dom';
import type { SettingEntry } from './catalog';
import { t } from '../../../lib/i18n';
import { SettingCardTitle, type SettingChip } from '../../settings-hub/SettingCardTitle';

/**
 * A System Settings card that opens a settings page: icon, title, chip, one plain line, and its link. The link
 * covers the whole card (a stretched ::after), so the card is one big target — its words stay the link's name.
 */
export function SettingLinkCard({ entry, chip }: { entry: SettingEntry; chip?: SettingChip | null }) {
  const headingId = `setting-${entry.id}-heading`;
  return (
    <section
      aria-labelledby={headingId}
      className="card relative flex h-full flex-col p-4 transition-colors hover:border-brand/40 has-[a:focus-visible]:ring-2 has-[a:focus-visible]:ring-[rgb(var(--c-brand-text))] has-[a:focus-visible]:ring-offset-2 has-[a:focus-visible]:ring-offset-ground"
    >
      <SettingCardTitle id={headingId} icon={entry.icon} chip={chip}>
        {t(entry.title)}
      </SettingCardTitle>
      <p className="mb-3 text-sm text-ink-2">{t(entry.description)}</p>
      <Link
        to={entry.href!}
        className="mt-auto inline-flex min-h-8 items-center gap-1 self-start text-sm font-semibold text-brand outline-none after:absolute after:inset-0 after:rounded-[inherit] after:content-[''] hover:underline touch-wide:min-h-11"
      >
        {t(entry.linkLabel ?? '')}
        <span aria-hidden="true" className="inline-block rtl:-scale-x-100">→</span>
      </Link>
    </section>
  );
}

import type { ReactNode, Ref } from 'react';
import { Badge, type BadgeTone } from '../ui/Badge';
import { SettingIcon, type SettingIconName as IconName } from './SettingIcon';

export interface SettingChip {
  text: string;
  tone: BadgeTone;
}

/**
 * A settings hub card's title row (System Settings; the personal Settings page since 14 Dec 2026) (owner, 12 Dec 2026 redesign): the icon, the title (an h3 under its category's
 * h2), and a status chip when the page knows the state. `action` sits at the row's end (a card's own button).
 */
export function SettingCardTitle({
  id,
  icon,
  children,
  chip,
  action,
  headingRef,
  focusable = false,
  level: Heading = 'h3',
}: {
  id: string;
  icon: IconName;
  children: ReactNode;
  chip?: SettingChip | null;
  action?: ReactNode;
  headingRef?: Ref<HTMLHeadingElement>;
  /** The heading takes the keyboard when the page sends people to it (Backups, Daily email). */
  focusable?: boolean;
  /** h2 where the card sits straight under the page's title (no section heading between them). */
  level?: 'h2' | 'h3';
}) {
  return (
    <div className="mb-2 flex flex-wrap items-start gap-x-3 gap-y-2">
      <SettingIcon name={icon} />
      <div className="flex min-h-9 min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
        <Heading ref={headingRef} id={id} tabIndex={focusable ? -1 : undefined} className="font-display text-base font-semibold text-ink outline-none">
          {children}
        </Heading>
        {chip ? (
          <Badge tone={chip.tone} dot>
            {chip.text}
          </Badge>
        ) : null}
      </div>
      {action ? <div className="flex-none">{action}</div> : null}
    </div>
  );
}

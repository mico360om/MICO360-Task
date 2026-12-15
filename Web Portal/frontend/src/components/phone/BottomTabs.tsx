import type { ReactNode } from 'react';
import { NavLink } from 'react-router-dom';
import { NAV_ICONS } from '../Sidebar';
import { chatBadgeText, chatNavLabel } from '../../lib/chat-badge';
import { plural, t } from '../../lib/i18n';

export interface BottomTabsProps {
  /** Unread chat messages (the side menu's Chat count). */
  chatUnread: number;
  /** Tasks due now — overdue and today (lib/phone.ts myTasksDue). */
  tasksDue: number;
  /** Whether the More menu is open. */
  moreOpen: boolean;
  onMore: () => void;
}

const HOME_ICON = <path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />;
const MORE_ICON = <path d="M4 7h16M4 12h16M4 17h16" />;

function TabIcon({ children }: { children: ReactNode }) {
  return (
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}

function Badge({ text }: { text: string }) {
  return (
    <span data-tab-badge aria-hidden="true" className="absolute -top-1 start-[calc(50%+0.4rem)] grid h-4 min-w-4 place-items-center rounded-full bg-brand px-1 text-[10px] font-bold leading-none text-white ring-2 ring-surface">
      {text}
    </span>
  );
}

const tabClass = 'tab-chrome group relative flex h-14 min-w-0 flex-col items-center justify-center gap-0.5 text-[11px] font-medium leading-none outline-none';
const pill = (on: boolean) => `relative grid h-7 w-14 place-items-center rounded-full transition-colors ${on ? 'bg-brand/10 text-brand' : 'text-ink-2'}`;
const word = (on: boolean) => `max-w-full truncate px-0.5 ${on ? 'font-semibold text-brand' : 'text-ink-2'}`;

/**
 * The phone's tab bar (owner 15 Dec 2026: a real app on a phone): Home, My Tasks, Meetings, Chat and More — the
 * rest of the menu in a sheet. Fixed to the bottom of the screen, above the home bar (safe area); hidden while a
 * keyboard is open (index.css) and from the md width, where the side menu is.
 */
export function BottomTabs({ chatUnread, tasksDue, moreOpen, onMore }: BottomTabsProps) {
  const due = tasksDue > 0 ? (tasksDue > 99 ? '99+' : String(tasksDue)) : null;
  const chat = chatBadgeText(chatUnread);
  const tabs: { to: string; label: string; name: string; icon: ReactNode; badge: string | null; end?: boolean }[] = [
    { to: '/dashboard', label: t('Home'), name: t('Home'), icon: HOME_ICON, badge: null },
    { to: '/my-tasks', label: t('My Tasks'), name: due ? plural(tasksDue, { one: 'My Tasks, {count} due now', other: 'My Tasks, {count} due now' }) : t('My Tasks'), icon: NAV_ICONS.tasks, badge: due },
    { to: '/meetings', label: t('Meetings'), name: t('Meetings'), icon: NAV_ICONS.meetings, badge: null },
    { to: '/chat', label: t('Chat'), name: chatNavLabel(chatUnread), icon: NAV_ICONS.chat, badge: chat },
  ];
  return (
    <nav
      aria-label={t('Quick menu')}
      data-bottom-tabs
      className="phone-chrome fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-line bg-surface/95 pb-[env(safe-area-inset-bottom)] shadow-[0_-1px_12px_rgb(0_0_0/0.04)] backdrop-blur md:hidden"
    >
      {tabs.map((tab) => (
        <NavLink key={tab.to} to={tab.to} end={tab.end} aria-label={tab.name} className={tabClass}>
          {({ isActive }) => (
            <>
              <span className={`${pill(isActive)} group-focus-visible:ring-2 group-focus-visible:ring-brand`}>
                <TabIcon>{tab.icon}</TabIcon>
                {tab.badge ? <Badge text={tab.badge} /> : null}
              </span>
              <span className={word(isActive)}>{tab.label}</span>
            </>
          )}
        </NavLink>
      ))}
      <button type="button" onClick={onMore} aria-label={t('More')} aria-haspopup="dialog" aria-expanded={moreOpen} data-tour="menu" className={tabClass}>
        <span className={`${pill(moreOpen)} group-focus-visible:ring-2 group-focus-visible:ring-brand`}>
          <TabIcon>{MORE_ICON}</TabIcon>
        </span>
        <span className={word(moreOpen)}>{t('More')}</span>
      </button>
    </nav>
  );
}

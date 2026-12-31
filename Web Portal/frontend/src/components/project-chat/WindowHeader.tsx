import { useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { ConversationPrefs } from '../../api/chat';
import type { ProjectLook } from '../ProjectAvatar';
import { ChannelTile } from '../chat/parts';
import { Menu } from '../chat/Popover';
import { BellIcon, BellOffIcon, CloseIcon, SearchIcon, StarIcon, UsersIcon } from '../chat/icons';
import { TOUCH_SQUARE } from '../../lib/touch';
import { t } from '../../lib/i18n';

const Line = ({ children }: { children: ReactNode }) => (
  <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
);
const button = `grid h-9 w-9 flex-none place-items-center rounded-lg text-ink-2 transition-colors hover:bg-ground hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 ${TOUCH_SQUARE}`;

/** The top of the project chat window: the project, a ⋮ menu (once the chat is open), open in Chat, minimise and close. */
export function WindowHeader({ project, subtitle, prefs, openHref, onMinimize, onClose, onSearch, onMembers, onToggleMute, onToggleFavorite, onMove }: {
  project: ProjectLook;
  subtitle?: string;
  prefs?: ConversationPrefs;
  /** The same conversation on the Chat page. */
  openHref: string;
  onMinimize?: () => void;
  onClose: () => void;
  onSearch?: () => void;
  onMembers?: () => void;
  onToggleMute?: () => void;
  onToggleFavorite?: () => void;
  /** To the window's other bottom corner (what it covers there comes free). */
  onMove?: () => void;
}) {
  const moreRef = useRef<HTMLButtonElement>(null);
  const [more, setMore] = useState(false);
  return (
    <header className="flex flex-none items-center gap-2 border-b border-line bg-surface py-2 pe-1.5 ps-3">
      <ChannelTile project={project} />
      <div className="min-w-0 flex-1">
        <h2 title={project.name} className="truncate text-start font-display text-[0.9375rem] font-bold leading-tight text-ink"><bdi>{project.name}</bdi></h2>
        <p className="flex min-w-0 items-center gap-1.5 text-xs text-ink-2">
          <span className="truncate">{subtitle ?? t('Project channel')}</span>
          {prefs?.muted ? <span className="inline-flex flex-none items-center gap-0.5"><BellOffIcon size={12} /> {t('Muted')}</span> : null}
        </p>
      </div>
      <div className="flex flex-none items-center">
        {prefs && onSearch && onMembers && onToggleMute && onToggleFavorite ? (
          <button ref={moreRef} type="button" onClick={() => setMore((v) => !v)} aria-haspopup="menu" aria-expanded={more} aria-label={t('More chat options')} title={t('More chat options')} className={button}>
            <Line><circle cx="12" cy="5" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="12" cy="19" r="1" /></Line>
          </button>
        ) : null}
        <Link to={openHref} aria-label={t('Open in Chat')} title={t('Open in Chat')} className={button}>
          <Line><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" /></Line>
        </Link>
        {onMinimize ? (
          <button type="button" onClick={onMinimize} aria-label={t('Minimise chat')} title={t('Minimise chat')} className={button}><Line><path d="M5 18h14" /></Line></button>
        ) : null}
        <button type="button" onClick={onClose} aria-label={t('Close chat')} title={t('Close chat')} className={button}><CloseIcon size={17} /></button>
      </div>
      {more && prefs && onSearch && onMembers && onToggleMute && onToggleFavorite ? (
        <Menu
          anchor={moreRef.current}
          label={t('More chat options')}
          onClose={() => setMore(false)}
          items={[
            { label: t('Search in conversation'), icon: <SearchIcon size={16} />, onSelect: onSearch },
            { label: t('Members'), icon: <UsersIcon size={16} />, onSelect: onMembers },
            { label: prefs.muted ? t('Turn notifications on') : t('Mute notifications'), icon: prefs.muted ? <BellIcon size={16} /> : <BellOffIcon size={16} />, onSelect: onToggleMute },
            { label: prefs.favorite ? t('Remove from favorites') : t('Add to favorites'), icon: <StarIcon size={16} filled={prefs.favorite} />, onSelect: onToggleFavorite },
            ...(onMove ? [{ label: t('Move to the other side'), icon: <Line><path d="M4 9h15M15 5l4 4-4 4M20 17H5M9 13l-4 4 4 4" /></Line>, onSelect: onMove }] : []),
          ]}
        />
      ) : null}
    </header>
  );
}

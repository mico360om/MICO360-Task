import { Suspense, lazy, useCallback, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import type { ConversationSummary } from '../../api/chat';
import { ProjectAvatar, type ProjectLook } from '../ProjectAvatar';
import { NeedsInternet } from '../offline/NeedsInternet';
import { CloseIcon, MessageIcon } from '../chat/icons';
import { WindowHeader } from './WindowHeader';
import { useDialog } from '../../hooks/useDialog';
import { chatBadgeCount, chatBadgeText } from '../../lib/chat-badge';
import { chatInboxQuery } from '../../lib/chat-inbox-query';
import { subscribeViewing, viewingConversation } from '../../lib/chat-sound';
import { useIsPhone } from '../../lib/phone';
import { TOUCH_SQUARE } from '../../lib/touch';
import { readUserValue, writeUserValue } from '../../lib/user-storage';
import { loadWithRecovery } from '../../lib/update-recovery';
import { useAuthStore } from '../../stores/auth-store';
import { plural, t } from '../../lib/i18n';

// The Chat page itself (one chat, two places); loaded when first opened.
const ChatPage = lazy(loadWithRecovery(() => import('../../pages/ChatPage').then((m) => ({ default: m.ChatPage }))));

/** Per person, on this device: the bottom corner the window sits in ('start'; else the end). */
const SIDE_PREF = 'projectChat.side';

type ChatProject = ProjectLook & { id: string };

/** Unread messages in this project's channel, by the Chat menu's rule (none while muted, archived or open here). */
function useProjectUnread(projectId: string): number {
  const viewing = useSyncExternalStore(subscribeViewing, viewingConversation, viewingConversation);
  const select = useCallback(
    (inbox: ConversationSummary[]) => chatBadgeCount(Array.isArray(inbox) ? inbox.filter((s) => s.conversation?.projectId === projectId) : [], { viewing }),
    [projectId, viewing],
  );
  return useQuery({ ...chatInboxQuery, select }).data ?? 0;
}

/**
 * Project chat window (owner, 31 Dec 2026): "Chat" on one project's Kanban board and on its page. It opens the
 * project's own channel — the same conversation as on the Chat page — in a window over the page, which stays usable
 * behind it; on a phone it fills the screen. It stays open when the board changes project, and shows that one's chat.
 */
export function ProjectChatButton({ project }: { project: ChatProject }) {
  const [state, setState] = useState<'closed' | 'open' | 'min'>('closed');
  const userId = useAuthStore((s) => s.user?.id);
  const [side, setSide] = useState(() => readUserValue(userId, SIDE_PREF));
  // Beside the side menu (Sidebar's widths), never over it.
  const corner = side === 'start' ? 'start-20 lg:start-64 rail:start-20' : 'end-4';
  const move = () => {
    const next = side === 'start' ? null : 'start';
    setSide(next);
    writeUserValue(userId, SIDE_PREF, next);
  };
  const phone = useIsPhone();
  const unread = useProjectUnread(project.id);
  const count = chatBadgeText(unread);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const barRef = useRef<HTMLButtonElement>(null);
  const close = () => {
    setState('closed');
    buttonRef.current?.focus({ preventScroll: true });
  };
  const minimize = () => {
    setState('min');
    // The bar is drawn with this change: the focus goes to it (what was focused is hidden now).
    setTimeout(() => barRef.current?.focus({ preventScroll: true }), 0);
  };
  // Turned to the phone layout while minimised: there is no bar there, so the chat shows.
  const away = state === 'min' && !phone;
  const chat = (
    <Suspense
      fallback={
        <div className="flex h-full flex-col bg-surface">
          <WindowHeader project={project} openHref="/chat" onMinimize={phone ? undefined : minimize} onClose={close} />
          <p role="status" className="grid flex-1 place-items-center text-sm text-ink-2">{t('Opening the chat…')}</p>
        </div>
      }
    >
      <ChatPage key={userId} inWindow={{ project, away, onMinimize: phone ? undefined : minimize, onMove: phone ? undefined : move, onClose: close }} />
    </Suspense>
  );
  const label = t('Chat: {name}', { name: project.name });
  const words = unread > 0 ? plural(unread, { one: 'Project chat, {count} unread message', other: 'Project chat, {count} unread messages' }) : t('Project chat');

  return (
    <>
      <NeedsInternet>
        <button
          ref={buttonRef}
          type="button"
          onClick={() => (state === 'open' ? close() : setState('open'))}
          aria-haspopup="dialog"
          aria-expanded={state === 'open'}
          aria-label={words}
          title={t('Chat with everyone on this project')}
          className={`relative inline-flex h-10 flex-none items-center justify-center gap-1.5 rounded-xl border px-3 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 ${TOUCH_SQUARE} ${state === 'closed' ? 'border-line bg-surface text-ink hover:border-brand hover:text-brand' : 'border-brand/40 bg-brand/10 text-brand'}`}
        >
          <MessageIcon size={16} />
          <span className="max-sm:sr-only">{t('Chat')}</span>
          {count ? <Count>{count}</Count> : null}
        </button>
      </NeedsInternet>
      {state === 'closed'
        ? null
        : createPortal(
            phone ? (
              <PhoneFrame label={label} onClose={close}>{chat}</PhoneFrame>
            ) : (
              <>
                <div
                  role="dialog"
                  aria-modal="false"
                  aria-label={label}
                  data-project-chat
                  // Hidden, not removed, while minimised: an upload goes on and the place in the messages is kept.
                  className={`fixed bottom-4 ${corner} z-[36] h-[min(38rem,calc(var(--visible-height)-5.5rem))] w-[min(26rem,calc(100vw-2rem))] overflow-hidden rounded-2xl border border-line bg-surface shadow-lift ${away ? 'invisible' : 'animate-scale-in'}`}
                >
                  {chat}
                </div>
                {away ? (
                  <div data-project-chat-bar className={`fixed bottom-4 ${corner} z-[36] flex max-w-[min(20rem,calc(100vw-2rem))] items-center rounded-2xl border border-line bg-surface shadow-lift`}>
                    <button ref={barRef} type="button" onClick={() => setState('open')} aria-label={`${t('Open the chat again')}: ${project.name}${unread > 0 ? `. ${words}` : ''}`} className="flex min-h-11 min-w-0 items-center gap-2 rounded-s-2xl py-2 pe-2 ps-3 text-sm font-semibold text-ink hover:bg-ground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40">
                      <ProjectAvatar project={project} size="sm" />
                      <bdi className="truncate">{project.name}</bdi>
                      {count ? <Count>{count}</Count> : null}
                    </button>
                    <button type="button" onClick={close} aria-label={t('Close chat')} title={t('Close chat')} className="grid h-11 w-11 flex-none place-items-center rounded-e-2xl text-ink-2 hover:bg-ground hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40">
                      <CloseIcon size={16} />
                    </button>
                  </div>
                ) : null}
              </>
            ),
            document.body,
          )}
    </>
  );
}

const Count = ({ children }: { children: ReactNode }) => (
  <span aria-hidden="true" data-unread className="grid h-5 min-w-5 flex-none place-items-center rounded-full bg-brand px-1.5 text-[11px] font-bold tabular-nums text-white">{children}</span>
);

/** On a phone the chat is the whole screen, above any keyboard; closing it leaves the page where it was. */
function PhoneFrame({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
  const ref = useDialog(onClose, { initialFocus: 'container' });
  return (
    <div ref={ref} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} data-project-chat className="fixed inset-x-0 top-0 z-[36] h-[var(--visible-height)] bg-surface pt-[env(safe-area-inset-top)] outline-none">
      {children}
    </div>
  );
}

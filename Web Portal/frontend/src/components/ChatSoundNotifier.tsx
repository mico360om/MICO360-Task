import { useEffect, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../api/client';
import { projectsApi } from '../api/projects';
import { useAuthStore } from '../stores/auth-store';
import { useChatRealtime, type ChatEventPayload } from '../lib/useChatRealtime';
import { playChime, isChatMuted, primeAudio } from '../lib/notificationSound';
import { NOTIFICATIONS_KEY, UNREAD_COUNT_KEY } from '../api/notifications';
import { chatApi, type ConversationSummary } from '../api/chat';
import { claimChime, shouldChime, viewingConversation } from '../lib/chat-sound';
import { CHAT_INBOX_KEY, chatInboxQuery, refreshInboxSoon } from '../lib/chat-inbox-query';
import { needsDeliveryAck } from '../lib/chat-model';

/** How long after a message the bell is refreshed: time for the server to store its notification, and one refresh for a burst. */
const BELL_REFRESH_DELAY_MS = 1200;
/** How long a channel message's chime may wait for the conversation list to count it (row 20). */
const CHIME_WAIT_MS = 10_000;

/**
 * App-wide chat sound notifier (renders nothing). Subscribes to chat realtime events and plays
 * a chime for incoming messages from other people — on any page — unless the user has muted it.
 * It also refreshes the notification bell right after such a message, instead of leaving it to the
 * bell's 30-second poll. Mounted once in the app shell.
 *
 * It keeps the conversation list loaded on every page too: that is where your per-conversation
 * mute lives, how this app tells the server a direct message has reached it (its sender then
 * sees "Delivered" instead of "Sent"), and what the Chat menu's unread badge counts — so it is
 * refreshed when a message arrives, when you read somewhere else, and after a reconnect.
 */
export function ChatSoundNotifier() {
  const myId = useAuthStore((s) => s.user?.id);
  const qc = useQueryClient();
  const bellTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (bellTimer.current) clearTimeout(bellTimer.current); }, []);
  const projectsQ = useQuery({ queryKey: ['projects'], queryFn: () => projectsApi(apiClient).list() });
  // Defensive: never let an unexpected projects payload crash the app shell.
  const projectIds = Array.isArray(projectsQ.data) ? projectsQ.data.map((p) => p.id) : [];
  const inboxQ = useQuery({ ...chatInboxQuery, enabled: !!myId });
  /** Row 20: messages in a channel whose chime waits for the list to count them (by message id). */
  const waitingChimes = useRef(new Map<string, { conversationId: string; until: number }>());

  // Report each newly received direct message once (a failed report is tried again next time).
  const acked = useRef(new Set<string>());
  useEffect(() => {
    if (!myId || !Array.isArray(inboxQ.data)) return;
    for (const s of inboxQ.data) {
      if (!needsDeliveryAck(s, myId)) continue;
      const key = `${s.conversation.id}:${s.lastMessage!.id}`;
      if (acked.current.has(key)) continue;
      acked.current.add(key);
      void chatApi(apiClient).markDelivered(s.conversation.id).catch(() => acked.current.delete(key));
    }
  }, [inboxQ.data, myId]);

  // Browsers block audio until a user gesture — resume the audio context on first interaction.
  useEffect(() => {
    const onGesture = () => primeAudio();
    window.addEventListener('pointerdown', onGesture, { once: true });
    window.addEventListener('keydown', onGesture, { once: true });
    return () => {
      window.removeEventListener('pointerdown', onGesture);
      window.removeEventListener('keydown', onGesture);
    };
  }, []);

  const refreshInbox = () => void qc.invalidateQueries({ queryKey: CHAT_INBOX_KEY });
  useChatRealtime(projectIds, (event: string, payload: ChatEventPayload) => {
    // You read a conversation in another tab or on your phone: its unread count (and the Chat
    // menu's badge) goes down here too. Others reading a channel you share changes nothing for you,
    // and a conversation this page is reading was already refreshed by the Chat page.
    if (event === 'chat:read') {
      if ((payload as { userId?: string }).userId === myId && payload.conversationId !== viewingConversation()) refreshInbox();
      return;
    }
    // A deleted message (an unread one stops counting), or you muted or archived a conversation elsewhere.
    if (event === 'chat:message:deleted' || event === 'chat:prefs') {
      refreshInbox();
      return;
    }
    // Taken off a project: its channel leaves your list, and this socket stops following it.
    if (event === 'project:removed') {
      refreshInbox();
      void qc.invalidateQueries({ queryKey: ['projects'] });
      return;
    }
    if (event !== 'chat:message') return;
    const message = (payload as { message?: { id?: string; userId?: string } }).message;
    const authorId = message?.userId;
    if (!authorId || authorId === myId) return; // nothing to announce for your own messages
    // Unread counts, a conversation that is new to this person, and the delivery report above — once
    // per burst of messages (review #35: a busy project channel made every online member refetch it each time).
    refreshInboxSoon(qc);
    // A direct message or a mention has just created a notification: show it now (once per burst).
    if (!bellTimer.current) {
      bellTimer.current = setTimeout(() => {
        bellTimer.current = null;
        void qc.invalidateQueries({ queryKey: UNREAD_COUNT_KEY });
        void qc.invalidateQueries({ queryKey: NOTIFICATIONS_KEY });
      }, BELL_REFRESH_DELAY_MS);
    }
    const inbox = qc.getQueryData<ConversationSummary[]>(['chat', 'conversations']);
    const mutedIds = new Set((Array.isArray(inbox) ? inbox : []).filter((s) => s.prefs?.muted).map((s) => s.conversation.id));
    const chime = shouldChime({
      authorId,
      myId,
      conversationId: payload.conversationId,
      soundOff: isChatMuted(),
      mutedIds,
      viewing: viewingConversation(),
      pageVisible: typeof document === 'undefined' || document.visibilityState !== 'hidden',
    });
    if (!chime) return;
    const messageId = message?.id ?? `${payload.conversationId}:${Date.now()}`;
    // 1.34.1 (review 7 Dec 2026, row 20): only for a conversation that counts as unread for this person (the
    // Chat badge's own rule). An administrator gets every project channel's messages, but one whose team they
    // aren't on never counts (its unread stays 0). A direct chat always counts; a channel already showing
    // unread counts now; one not listed yet (new to this person) chimes as before. Any other channel waits for
    // the list being read again above, and chimes once it counts the message.
    const summary = (Array.isArray(inbox) ? inbox : []).find((s) => s.conversation.id === payload.conversationId);
    if (summary && summary.conversation.kind === 'PROJECT' && !(summary.unread > 0)) {
      waitingChimes.current.set(messageId, { conversationId: summary.conversation.id, until: Date.now() + CHIME_WAIT_MS });
      return;
    }
    // One chime per message: a repeated event, or the same message in another tab, stays quiet.
    if (claimChime(messageId)) playChime();
  }, refreshInbox); // after a dropped connection: messages may have arrived meanwhile

  // Row 20: the channels waiting to be counted, once the list has been read again.
  useEffect(() => {
    const list = Array.isArray(inboxQ.data) ? inboxQ.data : [];
    const now = Date.now();
    for (const [messageId, w] of waitingChimes.current) {
      const s = list.find((x) => x.conversation.id === w.conversationId);
      if (s && s.unread > 0) {
        waitingChimes.current.delete(messageId);
        const quiet = isChatMuted() || s.prefs?.muted || (w.conversationId === viewingConversation() && document.visibilityState !== 'hidden');
        if (!quiet && claimChime(messageId)) playChime();
      } else if (now > w.until) {
        waitingChimes.current.delete(messageId);
      }
    }
  }, [inboxQ.data]);

  return null;
}

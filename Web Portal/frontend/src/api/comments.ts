import type { ApiClient } from '../lib/api-client';
import { noteMergedWrite } from '../lib/merged-write';

export interface ApiComment {
  id: string;
  taskId: string;
  userId: string;
  body: string;
  /** When its text was last changed (null if never). */
  editedAt?: string | null;
  /** Offline app: written (or changed) without a connection and not sent yet — "Waiting to send" (never from the server). */
  offlinePending?: boolean;
  createdAt: string;
  /** The comment this one replies to (null or absent for a top-level comment). */
  parentId?: string | null;
  /** 1.23: written by a client in the Client portal (the team sees it marked "Client"). */
  fromClient?: boolean;
  /** 1.23: a team reply to a client's comment that the client sees ("Visible to client"). */
  clientVisible?: boolean;
  /** 1.23: a client's comment names its writer (clients aren't in the people directory). */
  clientAuthor?: { name: string; organisation: string | null } | null;
  /** Automatic rules (15 Dec 2026): added by this rule — shown as "Automatic rule: <name>". */
  byRule?: string | null;
  /** Comment to task (25 Dec 2026): the tasks made from it that the reader can open, oldest first (absent: none). */
  tasks?: { id: string; key: string }[];
}

/** A reply: the comment it answers, and (a client's comment only) whether the client sees it — and is emailed. */
export interface CommentReply {
  parentId: string;
  clientVisible?: boolean;
}

/** Someone an @mention in a task's comments would notify. */
export interface ApiMentionable {
  id: string;
  username: string;
  firstName: string | null;
  lastName: string | null;
  avatarUrl: string | null;
}

export function commentsApi(client: ApiClient) {
  return {
    list: (taskId: string) => client.get<{ data: ApiComment[] }>(`/tasks/${taskId}/comments`).then((r) => r.data),
    /** The people who can be @mentioned in this task's comments (its project's members and admins). */
    mentionable: (taskId: string) => client.get<{ data: ApiMentionable[] }>(`/tasks/${taskId}/mentionable`).then((r) => r.data),
    /**
     * A new comment, or a reply to one (`clientVisible` only on a reply to a client's comment: the server refuses it elsewhere).
     * `clientId` (offline app): sent as X-Client-Id, so a try whose answer was lost and the queued copy make one comment.
     */
    add: (taskId: string, body: string, reply?: CommentReply, clientId?: string) =>
      client
        .post<{ data: ApiComment }>(
          `/tasks/${taskId}/comments`,
          reply ? { body, parentId: reply.parentId, ...(reply.clientVisible ? { clientVisible: true } : {}) } : { body },
          clientId ? { headers: { 'X-Client-Id': clientId } } : undefined,
        )
        .then((r) => (noteMergedWrite(r), r.data)),
    /** Change the text of your own comment. */
    update: (commentId: string, body: string) => client.put<{ data: ApiComment }>(`/comments/${commentId}`, { body }).then((r) => r.data),
    /** Delete your own comment (an admin may delete anyone's). */
    remove: (commentId: string) => client.del<unknown>(`/comments/${commentId}`),
  };
}

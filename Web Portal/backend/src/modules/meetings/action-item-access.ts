import type { ActionItemRecord } from './action-item-repository';

/** Does the person reach this meeting. */
type MeetingCheck = (userId: string, roles: string[], meetingId: string) => Promise<boolean>;

export interface ActionItemUpdateRuleDeps {
  /**
   * The meeting's full view. It may throw for an invitee from another company (the route's 403
   * INVITEE_ONLY): the rule passes that on, so callers that want a plain no catch it. Absent: everyone.
   */
  canViewMeeting?: MeetingCheck;
  /** companies: the creator / assignee still reaches the item's meeting. Absent: yes. */
  ownItemOpen?: MeetingCheck;
}

export type ActionItemUpdateRule = (actor: { id: string; roles: string[] }, item: ActionItemRecord) => Promise<boolean>;

/**
 * Security review (Dec 2026): who may change an action item — one rule for PATCH /action-items/:id and for
 * the older items a completed copy closes (ticked done there, or its board task done).
 * Its creator or assignee while its meeting is still theirs to reach, an administrator, or anyone with
 * the full view of its meeting (an item of no meeting: only its own people).
 */
export function createActionItemUpdateRule(deps: ActionItemUpdateRuleDeps): ActionItemUpdateRule {
  const yes = (check: MeetingCheck | undefined, userId: string, roles: string[], meetingId: string) =>
    check ? check(userId, roles, meetingId) : Promise.resolve(true);
  return async (actor, item) => {
    const roles = actor.roles ?? [];
    const admin = roles.includes('ADMIN');
    if (item.createdById === actor.id || item.assigneeId === actor.id || admin) {
      return admin || !item.meetingId || yes(deps.ownItemOpen, actor.id, roles, item.meetingId);
    }
    return item.meetingId ? yes(deps.canViewMeeting, actor.id, roles, item.meetingId) : false;
  };
}

export interface OwnItemOpenDeps {
  viewOf?: (userId: string, roles: string[], meetingId: string) => Promise<'full' | 'invitee' | null>;
  getMeeting: (meetingId: string) => Promise<{ projectId: string | null; companyId?: string | null } | null>;
  companyProjectIds: (viewer: { id: string; roles: string[] }, pick: null) => Promise<string[] | null>;
  activeCompanyIds: (userId: string) => Promise<string[]>;
}

/**
 * companies: may the creator / assignee still work on their own item of this meeting — they are one of its
 * people, or it is in one of their active companies (whether or not they are on its project's team).
 */
export function createOwnItemOpen(deps: OwnItemOpenDeps): MeetingCheck {
  return async (userId, roles, meetingId) => {
    if (deps.viewOf && (await deps.viewOf(userId, roles, meetingId)) !== null) return true;
    const m = await deps.getMeeting(meetingId).catch(() => null);
    if (!m) return false;
    if (m.projectId) return ((await deps.companyProjectIds({ id: userId, roles }, null)) ?? [m.projectId]).includes(m.projectId);
    const companyId = m.companyId ?? null;
    return !companyId || (await deps.activeCompanyIds(userId)).includes(companyId);
  };
}

/** What a meeting's History keeps of an action item's change ("action.changed"). */
export function actionHistoryValue(a: ActionItemRecord) {
  return { description: a.description, assigneeId: a.assigneeId ?? null, dueDate: a.dueDate ? new Date(a.dueDate).toISOString() : null, priority: a.priority ?? null, status: a.status };
}

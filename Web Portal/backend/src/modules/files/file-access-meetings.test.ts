import { describe, it, expect, beforeEach } from 'vitest';
import { createFileAccess, type FileRowsStore } from './file-access';

// Files on meetings (owner, 12 Dec 2026): a file on a meeting's note is protected like a task's or a chat's file —
// it opens only through a signed link, for someone who can see that meeting now (anyone who can see the meeting may
// view and download it).
const meetingFiles = new Map<string, string[]>(); // key → meeting ids
const store: FileRowsStore = {
  async rowsOf(key) {
    return { taskIds: [], chats: [], meetingIds: [...(meetingFiles.get(key) ?? [])] };
  },
  async isPublicPicture() {
    return false;
  },
  async taskIsLive() {
    return true;
  },
};

let viewers: Map<string, Set<string>>; // meeting → people who see it
let checks = 0;
let access: ReturnType<typeof createFileAccess>;

beforeEach(() => {
  meetingFiles.clear();
  checks = 0;
  viewers = new Map([['m1', new Set(['amal'])]]);
  access = createFileAccess({
    store,
    canViewTask: async () => false,
    canSeeConversation: async () => false,
    canViewMeeting: async (userId, roles, meetingId) => {
      checks++;
      return roles.includes('ADMIN') || (viewers.get(meetingId)?.has(userId) ?? false);
    },
  });
});

const amal = { id: 'amal', roles: ['EMPLOYEE'] };
const basim = { id: 'basim', roles: ['EMPLOYEE'] };

describe('a meeting file', () => {
  it('is protected, with the meetings that keep it', async () => {
    meetingFiles.set('plan.pdf', ['m1']);
    expect(await access.classify('plan.pdf')).toEqual({ kind: 'protected', taskIds: [], chats: [], meetingIds: ['m1'] });
  });

  it('opens for someone who can see the meeting, not for anyone else', async () => {
    meetingFiles.set('plan.pdf', ['m1']);
    const kind = await access.classify('plan.pdf');
    expect(await access.mayOpen(amal, kind)).toBe(true);
    expect(await access.mayOpen(basim, kind)).toBe(false);
  });

  it('remembers a yes for a moment (one check for a page of pictures), and asks a no again', async () => {
    meetingFiles.set('a.png', ['m1']);
    const kind = await access.classify('a.png');
    await access.mayOpen(amal, kind);
    await access.mayOpen(amal, kind);
    expect(checks).toBe(1);
    await access.mayOpen(basim, kind);
    await access.mayOpen(basim, kind);
    expect(checks).toBe(3);
  });

  it('without a meeting rule nobody opens it', async () => {
    meetingFiles.set('plan.pdf', ['m1']);
    const strict = createFileAccess({ store, canViewTask: async () => true, canSeeConversation: async () => true });
    expect(await strict.mayOpen({ id: 'root', roles: ['ADMIN'] }, await strict.classify('plan.pdf'))).toBe(false);
  });
});

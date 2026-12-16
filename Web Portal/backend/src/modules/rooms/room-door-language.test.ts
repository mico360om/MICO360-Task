import { describe, it, expect } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { createDoor } from './room-door';
import type { Rooms } from './rooms';

// Owner, 16 Dec 2026 ("give option to change the language directly from the room display screen"): a tap on the
// door changes the ROOM's Screen language for good — its own room only, kept in the audit log with the screen's
// name, and the room's other screens are told.

function world(start: string = 'en') {
  const rooms = new Map([
    ['r1', { id: 'r1', name: 'Big Hall', doorLanguage: start }],
    ['r2', { id: 'r2', name: 'Small Hall', doorLanguage: 'en' }],
  ]);
  const audit: Array<Record<string, unknown>> = [];
  const updates: Array<{ id: string; doorLanguage: string }> = [];
  const changed: string[][] = [];
  const prisma = {
    room: {
      async findUnique({ where }: { where: { id: string } }) {
        const r = rooms.get(where.id);
        return r ? { ...r } : null;
      },
      async update({ where, data }: { where: { id: string }; data: { doorLanguage: string } }) {
        rooms.get(where.id)!.doorLanguage = data.doorLanguage;
        updates.push({ id: where.id, doorLanguage: data.doorLanguage });
        return rooms.get(where.id);
      },
    },
    auditLog: {
      async create({ data }: { data: Record<string, unknown> }) {
        audit.push(data);
        return data;
      },
    },
  } as unknown as PrismaClient;
  const door = createDoor({ prisma, rooms: {} as Rooms, pinKey: 'k', appUrl: 'http://x', onRoomChanged: (ids) => changed.push(ids) });
  const north = { id: 't1', roomId: 'r1', name: 'North door', createdById: 'adm' };
  return { door, rooms, audit, updates, changed, north };
}

describe('the door screen changes its room’s language', () => {
  it('sets rooms.doorLanguage, keeps an audit line naming the screen and tells the room’s screens', async () => {
    const w = world('en');
    expect(await w.door.setLanguage(w.north, { language: 'ar', roomId: 'r1' })).toEqual({ language: 'ar' });
    expect(w.rooms.get('r1')!.doorLanguage).toBe('ar');
    expect(w.audit).toEqual([
      {
        userId: null,
        action: 'door.language',
        module: 'rooms',
        entityId: 'r1',
        oldValue: { room: 'Big Hall', language: 'English' },
        newValue: { room: 'Big Hall', language: 'Arabic', changedFrom: 'door screen', screen: 'North door' },
      },
    ]);
    expect(w.changed).toEqual([['r1']]);
    // And back again: a second line.
    await w.door.setLanguage(w.north, { language: 'en' });
    expect(w.rooms.get('r1')!.doorLanguage).toBe('en');
    expect(w.audit).toHaveLength(2);
    expect(w.audit[1]!.newValue).toMatchObject({ language: 'English', screen: 'North door' });
  });

  it('the same language again changes nothing (no audit line, no live message)', async () => {
    const w = world('ar');
    expect(await w.door.setLanguage(w.north, { language: 'ar' })).toEqual({ language: 'ar' });
    expect(w.updates).toEqual([]);
    expect(w.audit).toEqual([]);
    expect(w.changed).toEqual([]);
  });

  it('another room is refused (403) and nothing changes', async () => {
    const w = world('en');
    await expect(w.door.setLanguage(w.north, { language: 'ar', roomId: 'r2' })).rejects.toMatchObject({ status: 403 });
    expect(w.rooms.get('r1')!.doorLanguage).toBe('en');
    expect(w.rooms.get('r2')!.doorLanguage).toBe('en');
    expect(w.audit).toEqual([]);
  });

  it('only English or Arabic (400)', async () => {
    const w = world('en');
    await expect(w.door.setLanguage(w.north, { language: 'fr' })).rejects.toMatchObject({ status: 400 });
    await expect(w.door.setLanguage(w.north, { language: '' })).rejects.toMatchObject({ status: 400 });
    expect(w.updates).toEqual([]);
  });

  it('a room that no longer exists: 404', async () => {
    const w = world('en');
    await expect(w.door.setLanguage({ ...w.north, roomId: 'gone' }, { language: 'ar' })).rejects.toMatchObject({ status: 404 });
  });
});

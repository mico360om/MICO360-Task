import { describe, expect, it } from 'vitest';
import { dropOfflineUser, listOfflineUsers, memoryOfflineStore, openOfflineStore, type OfflineStore } from './db';
import { fakeIdb } from '../../test/fake-idb';

let lastIdb: IDBFactory;
const factories: [string, () => Promise<OfflineStore>][] = [
  ['memory', async () => memoryOfflineStore()],
  ['indexeddb', async () => {
    lastIdb = fakeIdb();
    return (await openOfflineStore('u1', lastIdb))!;
  }],
];

describe.each(factories)('offline store contract (%s)', (_n, make) => {
  it('puts, gets, lists, deletes and clears', async () => {
    const s = await make();
    expect(await s.get('queries', 'a')).toBeUndefined();
    await s.put('queries', 'a', { n: 1 });
    await s.put('queries', 'b', { n: 2 });
    expect(await s.get('queries', 'a')).toEqual({ n: 1 });
    expect(await s.all('queries')).toHaveLength(2);
    expect(await s.all('outbox')).toEqual([]);
    await s.del('queries', 'a');
    expect(await s.get('queries', 'a')).toBeUndefined();
    await s.put('meta', 'k', 'v');
    await s.clear('queries');
    expect(await s.all('queries')).toEqual([]);
    expect(await s.get('meta', 'k')).toBe('v');
  });

  it('drop empties everything', async () => {
    const s = await make();
    await s.put('blobs', 'x', 1);
    await s.drop();
    if (_n === 'memory') expect(await s.all('blobs')).toEqual([]);
    else expect(await (await openOfflineStore('u1', lastIdb))!.get('blobs', 'x')).toBeUndefined();
  });
});

describe('openOfflineStore', () => {
  it('open failure falls back to online-only', async () => {
    expect(await openOfflineStore('u1', fakeIdb({ failOpen: true }))).toBeNull();
    const throwing = { open: () => { throw new Error('private mode'); } } as unknown as IDBFactory;
    expect(await openOfflineStore('u1', throwing)).toBeNull();
  });

  it('an empty user id gives no store', async () => {
    expect(await openOfflineStore('', fakeIdb())).toBeNull();
  });

  it('is null when there is no indexedDB', async () => {
    expect(await openOfflineStore('u1', undefined)).toBeNull();
  });

  it('keeps each person in a separate database and indexes them', async () => {
    const idb = fakeIdb();
    const a = (await openOfflineStore('a', idb))!;
    const b = (await openOfflineStore('b', idb))!;
    await a.put('meta', 'k', 'A');
    expect(await b.get('meta', 'k')).toBeUndefined();
    expect((await listOfflineUsers(idb)).sort()).toEqual(['a', 'b']);
  });

  it('dropOfflineUser and drop remove the database and its index entry', async () => {
    const idb = fakeIdb();
    const a = (await openOfflineStore('a', idb))!;
    await a.put('meta', 'k', 1);
    await openOfflineStore('b', idb);
    await dropOfflineUser('a', idb);
    expect(await listOfflineUsers(idb)).toEqual(['b']);
    const again = (await openOfflineStore('a', idb))!;
    expect(await again.get('meta', 'k')).toBeUndefined();
    await again.drop();
    expect(await listOfflineUsers(idb)).toEqual(['b']);
  });

  it("a wipe closes the same person's other open tabs instead of hanging", async () => {
    const idb = fakeIdb();
    await openOfflineStore('a', idb);
    const tab2 = (await openOfflineStore('a', idb))!;
    await tab2.put('meta', 'k', 1);
    await expect(dropOfflineUser('a', idb, 50)).resolves.toBe('dropped');
    expect(await listOfflineUsers(idb)).toEqual([]);
  });

  it('a wipe blocked by a stubborn connection gives up with "blocked" and never hangs', async () => {
    const idb = fakeIdb();
    await openOfflineStore('a', idb);
    await new Promise<void>((res) => {
      const r = idb.open('mico360-offline:a', 1);
      r.onsuccess = () => res(); // never closes, ignores versionchange
    });
    await expect(dropOfflineUser('a', idb, 50)).resolves.toBe('blocked');
  });
});

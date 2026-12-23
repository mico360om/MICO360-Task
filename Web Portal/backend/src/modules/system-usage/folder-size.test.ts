import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cached, folderBytes, foldersBytes } from './folder-size';

let root: string;
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'usage-'));
  await mkdir(join(root, 'uploads', 'pics'), { recursive: true });
  await mkdir(join(root, 'uploads', 'backups'), { recursive: true });
  await mkdir(join(root, 'training'), { recursive: true });
  await writeFile(join(root, 'uploads', 'a.bin'), Buffer.alloc(100));
  await writeFile(join(root, 'uploads', 'pics', 'b.bin'), Buffer.alloc(50));
  await writeFile(join(root, 'uploads', 'backups', 'c.bin'), Buffer.alloc(1000));
  await writeFile(join(root, 'training', 'd.bin'), Buffer.alloc(7));
  await writeFile(join(root, 'app.js'), Buffer.alloc(3));
});
afterAll(() => rm(root, { recursive: true, force: true }));

describe('folder sizes', () => {
  it('adds every file below a folder', async () => {
    expect(await folderBytes(join(root, 'uploads'))).toBe(1150);
    expect(await folderBytes(root)).toBe(1160);
  });
  it('leaves out skipped folders, and a missing folder counts 0', async () => {
    expect(await folderBytes(join(root, 'uploads'), [join(root, 'uploads', 'backups')])).toBe(150);
    expect(await folderBytes(root, [join(root, 'uploads'), join(root, 'training')])).toBe(3);
    expect(await folderBytes(join(root, 'nope'))).toBe(0);
  });
  it('never counts a folder twice when one is inside another or listed twice', async () => {
    expect(await foldersBytes([join(root, 'uploads'), join(root, 'uploads', 'pics'), join(root, 'training'), join(root, 'training')])).toBe(1157);
  });
});

describe('kept counts', () => {
  it('counts once for a while, shares a running count, and counts again later', async () => {
    let t = 0;
    let n = 0;
    const get = cached(async () => ++n, 1000, () => t);
    expect(await Promise.all([get(), get()])).toEqual([1, 1]);
    t = 999;
    expect(await get()).toBe(1);
    t = 1001;
    expect(await get()).toBe(2);
  });
  it('a failed count is not kept', async () => {
    let fail = true;
    const get = cached(async () => { if (fail) throw new Error('x'); return 5; }, 1000);
    await expect(get()).rejects.toThrow();
    fail = false;
    expect(await get()).toBe(5);
  });
  it('in the background: a slow count never makes anyone wait once there is a value to show', async () => {
    let t = 0;
    let n = 0;
    let release: (() => void) | null = null;
    const read = () => new Promise<number>((res) => { n++; const v = n * 10; release = () => res(v); });
    const get = cached(read, 1000, () => t, { background: true, whileCold: async () => 7 });
    // Never counted: the last saved value is shown while the count runs.
    expect(await get()).toBe(7);
    expect(await get()).toBe(7);
    expect(n).toBe(1);
    release!();
    await new Promise((r) => setTimeout(r, 0));
    expect(await get()).toBe(10);
    // Out of date: the old value at once, the new one after the count.
    t = 5000;
    expect(await get()).toBe(10);
    expect(n).toBe(2);
    release!();
    await new Promise((r) => setTimeout(r, 0));
    expect(await get()).toBe(20);
  });
  it('in the background with nothing saved yet, the first person waits for the count', async () => {
    const get = cached(async () => 3, 1000, () => 0, { background: true, whileCold: async () => null });
    expect(await get()).toBe(3);
  });
  it('a background count that fails keeps the old value', async () => {
    let t = 0;
    let fail = false;
    const get = cached(async () => { if (fail) throw new Error('x'); return 4; }, 1000, () => t, { background: true });
    expect(await get()).toBe(4);
    fail = true;
    t = 5000;
    expect(await get()).toBe(4);
    await new Promise((r) => setTimeout(r, 0));
    expect(await get()).toBe(4);
  });
});

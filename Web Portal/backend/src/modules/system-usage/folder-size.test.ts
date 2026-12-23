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
});

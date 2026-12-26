import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { link as realLink, rename as realRename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { linePeeker, verifyArchive, writeBackupArchive } from './backup-archive';
import { fakeSqlRunner } from './backup-fakes';
import { createFileRestore, liveFilePath, type CopyFilesPage, type CopyFilesQuery, type FileRestore, type FileRestoreOptions } from './restore-files';
import { tarBufferEntry, TAR_END } from './tar';

// Backups, part 2 (25 Dec 2026): the files inside a copy and putting back only chosen ones — with real files and a
// real (locked) copy, the database a stand-in.
const KEY = 'a backup key, long enough 123';
let work: string;
let uploads: string;
let training: string;
let copy: string;
const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
const put = (dir: string, rel: string, data: string | Buffer) => {
  const p = join(dir, ...rel.split('/'));
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, data);
  return p;
};
function tree(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string) => {
    if (!existsSync(d)) return;
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out[relative(dir, p).split('\\').join('/')] = sha(readFileSync(p));
    }
  };
  walk(dir);
  return out;
}
const live = () => ({ uploads: tree(uploads), training: tree(training) });
const asideRoot = () => join(work, 'data', '.restored-aside');

const BIG = randomBytes(200_000);
const NAMES = fakeSqlRunner([
  { name: 'task_attachments', columns: [{ name: 'id', type: 'varchar' }, { name: 'filename', type: 'varchar' }, { name: 'storageKey', type: 'varchar' }], primaryKey: ['id'], rows: [['1', 'Contoso drawing.pdf', 'shared/a.pdf'], ['2', 'مخطط فابريكام.png', 'b.png'], ['3', 'Moved plan.txt', 'shared/moved.txt']] },
  { name: 'file_key_aliases', columns: [{ name: 'id', type: 'varchar' }, { name: 'area', type: 'varchar' }, { name: 'oldKey', type: 'varchar' }, { name: 'newKey', type: 'varchar' }], primaryKey: ['id'], rows: [['1', 'uploads', 'old-moved.txt', 'shared/moved.txt']] },
  { name: 'training_files', columns: [{ name: 'id', type: 'varchar' }, { name: 'name', type: 'varchar' }, { name: 'storageKey', type: 'varchar' }], primaryKey: ['id'], rows: [['1', 'Safety lesson.pdf', 'lesson.pdf']] },
]);

async function makeCopy(name = 'copy.tar.gz.enc', key: string | null = KEY): Promise<string> {
  const outFile = join(work, 'backups', name);
  mkdirSync(dirname(outFile), { recursive: true });
  await writeBackupArchive({ sql: NAMES, uploadDir: uploads, outFile, workDir: join(work, 'backups', '.work'), appVersion: '1.0.0', trigger: 'manual', encryptionKey: key ?? undefined, extraDirs: [{ dir: training, name: 'training-files' }] });
  return outFile;
}
const make = (extra: Partial<FileRestoreOptions> = {}) => createFileRestore({ uploadDir: uploads, extraDirs: [{ dir: training, name: 'training-files' }], encryptionKey: KEY, freeSpace: async () => null, ...extra });
async function listed(files: FileRestore, query: CopyFilesQuery = {}, path = copy): Promise<Extract<CopyFilesPage, { state: 'ready' }>> {
  await files.list({ path }, query);
  await files.listIdle();
  const { page } = await files.list({ path }, query);
  if (page.state !== 'ready') throw new Error('still reading');
  return page;
}
/** prepare + apply + clear, as the job does it. */
async function restore(files: FileRestore, chosen: string[], id = 'r1') {
  const plan = await files.prepare(copy, chosen, id);
  const counts = await files.apply(plan, () => undefined);
  await files.clear(plan.folders, id);
  return { plan, counts };
}

beforeEach(async () => {
  work = mkdtempSync(join(tmpdir(), 'mico-restore-files-'));
  uploads = join(work, 'data', 'uploads');
  training = join(work, 'data', 'training-files');
  put(uploads, 'shared/a.pdf', 'the drawing as it was');
  put(uploads, 'b.png', BIG);
  put(uploads, 'shared/moved.txt', 'moved');
  put(uploads, 'old-moved.txt', 'moved');
  put(uploads, 'same.txt', 'never changed');
  put(training, 'lesson.pdf', 'the lesson as it was');
  copy = await makeCopy();
});
afterEach(() => rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));

describe('the names in a copy, as places on this server', () => {
  it.each(['../x', 'a/../../x', '/etc/passwd', 'C:/x', 'a\\..\\x', '..\\x', '', 'a//b', './a', 'a/.', 'a\0b'])('refuses %j on every server', (rel) => {
    for (const platform of ['linux', 'win32'] as const) expect(liveFilePath('/data/uploads', rel, platform)).toBeNull();
  });
  it.each(['file.txt:stream', 'a/con', 'NUL.txt', 'a/com1.log', 'dot.', 'space ', 'a?b', 'a|b', 'dir./x'])('refuses %j on Windows (it would be another file there)', (rel) => {
    expect(liveFilePath('/data/uploads', rel, 'win32')).toBeNull();
    expect(liveFilePath('/data/uploads', rel, 'linux')).not.toBeNull();
  });
  it('an ordinary name, with folders, dots and Arabic, is inside the folder', () => {
    expect(liveFilePath(uploads, 'shared/2026/12/مخطط v1..2.pdf')).toBe(join(uploads, 'shared', '2026', '12', 'مخطط v1..2.pdf'));
  });
});

describe('the lines of a table, seen while it is checked', () => {
  it('are whole however the pieces are cut (also inside a letter), and U+2028 does not split one', () => {
    const text = Buffer.from('["مخطط"]\n["a\u2028b"]\n["c"]\n');
    for (const size of [1, 2, 3, 7, 100]) {
      const lines: string[] = [];
      const peek = linePeeker((l) => lines.push(l));
      for (let i = 0; i < text.length; i += size) peek(text.subarray(i, i + size));
      expect(lines).toEqual(['["مخطط"]', '["a\u2028b"]', '["c"]']);
    }
  });
});

describe('the list of files in a copy', () => {
  it('is read once in the background, then answers every page and search from memory', async () => {
    const files = make();
    const at = new Date('2026-12-20T02:00:00Z');
    utimesSync(copy, at, at);
    expect(await files.list({ path: copy })).toEqual({ page: { state: 'reading' }, started: true });
    expect((await files.list({ path: copy })).started).toBe(false);
    await files.listIdle();
    // The copy's bytes are ruined behind its back with the same size and time: a second read would fail.
    writeFileSync(copy, Buffer.alloc(statSync(copy).size));
    utimesSync(copy, at, at);
    const { page, started } = await files.list({ path: copy }, { pageSize: 2 });
    expect(started).toBe(false);
    expect(page).toMatchObject({ state: 'ready', total: 6, page: 1, pages: 3, pageSize: 2 });
    const last = (await files.list({ path: copy }, { pageSize: 2, page: 99 })).page;
    expect(last).toMatchObject({ page: 3, pages: 3 });
  });

  it('gives the original name where the copy knows it, the size, and missing / different / same now', async () => {
    unlinkSync(join(uploads, 'shared', 'a.pdf'));
    const changed = Buffer.from(BIG);
    changed[1000]! ^= 1; // the same size, other bytes
    writeFileSync(join(uploads, 'b.png'), changed);
    writeFileSync(join(training, 'lesson.pdf'), 'longer than the lesson as it was');
    const { items } = await listed(make());
    expect(Object.fromEntries(items.map((i) => [i.entry, [i.name, i.size, i.now]]))).toEqual({
      'files/shared/a.pdf': ['Contoso drawing.pdf', 21, 'missing'],
      'files/b.png': ['مخطط فابريكام.png', 200_000, 'different'],
      'files/shared/moved.txt': ['Moved plan.txt', 5, 'same'],
      'files/old-moved.txt': ['Moved plan.txt', 5, 'same'],
      'files/same.txt': [null, 13, 'same'],
      'training-files/lesson.pdf': ['Safety lesson.pdf', 20, 'different'],
    });
  });

  it('pictures are listed by whose they are, not by their stored code', async () => {
    put(uploads, 'k1.webp', 'face');
    put(uploads, 'k2.png', 'project');
    put(uploads, 'k3.jpg', 'room');
    const col = (...names: string[]) => names.map((name) => ({ name, type: 'varchar' }));
    const outFile = join(work, 'backups', 'pictures.tar.gz.enc');
    mkdirSync(dirname(outFile), { recursive: true });
    const sql = fakeSqlRunner([
      { name: 'users', columns: col('id', 'firstName', 'lastName', 'avatarUrl'), primaryKey: ['id'], rows: [['1', 'Nadia', 'Rahman', '/uploads/k1.webp'], ['2', 'Omar', 'Said', null]] },
      { name: 'projects', columns: col('id', 'name', 'imageUrl'), primaryKey: ['id'], rows: [['1', 'مشروع فابريكام', '/uploads/k2.png']] },
      { name: 'room_photos', columns: col('id', 'url'), primaryKey: ['id'], rows: [['1', '/uploads/k3.jpg']] },
    ]);
    await writeBackupArchive({ sql, uploadDir: uploads, outFile, workDir: join(work, 'backups', '.work'), appVersion: '1.0.0', trigger: 'manual', encryptionKey: KEY, extraDirs: [{ dir: training, name: 'training-files' }] });
    const { items } = await listed(make(), {}, outFile);
    const names = Object.fromEntries(items.map((i) => [i.entry, i.name]));
    expect(names).toMatchObject({ 'files/k1.webp': 'Nadia Rahman - photo.webp', 'files/k2.png': 'مشروع فابريكام - project picture.png', 'files/k3.jpg': 'Room photo.jpg' });
  });

  it('searches names and paths (Arabic too), and shows only the missing ones', async () => {
    const files = make();
    expect((await listed(files, { q: 'CONTOSO pdf' })).items.map((i) => i.entry)).toEqual(['files/shared/a.pdf']);
    expect((await listed(files, { q: 'فابريكام' })).items.map((i) => i.entry)).toEqual(['files/b.png']);
    expect((await listed(files, { q: 'training-files/' })).total).toBe(1);
    expect((await listed(files, { q: 'northwind' })).total).toBe(0);
    expect((await listed(files, { show: 'missing' })).total).toBe(0);
    unlinkSync(join(uploads, 'same.txt'));
    expect((await listed(files, { show: 'missing' })).items.map((i) => i.entry)).toEqual(['files/same.txt']);
  });

  it('a live file that changes after it was compared is compared again', async () => {
    const files = make();
    expect((await listed(files, { q: 'same.txt' })).items[0]!.now).toBe('same');
    writeFileSync(join(uploads, 'same.txt'), 'NEVER changed');
    expect((await listed(files, { q: 'same.txt' })).items[0]!.now).toBe('different');
  });

  it('a wrong key, a damaged copy and a copy that is gone are said in plain words, and can be tried again', async () => {
    const wrong = make({ encryptionKey: 'some other key, long enough' });
    await wrong.list({ path: copy });
    await wrong.listIdle();
    await expect(wrong.list({ path: copy })).rejects.toMatchObject({ code: 'BACKUP_KEY', status: 409 });
    expect((await wrong.list({ path: copy })).page.state).toBe('reading');
    await wrong.listIdle();

    const bytes = readFileSync(copy);
    bytes[Math.floor(bytes.length / 2)]! ^= 0xff;
    const bad = join(work, 'backups', 'bad.tar.gz.enc');
    writeFileSync(bad, bytes);
    const files = make();
    await files.list({ path: bad });
    await files.listIdle();
    await expect(files.list({ path: bad })).rejects.toMatchObject({ code: 'BACKUP_DAMAGED', status: 409 });
    await expect(files.list({ path: join(work, 'gone') })).rejects.toMatchObject({ status: 404 });
  });
});

describe('putting back chosen files', () => {
  it('a missing file is put back, a different one is set aside then replaced, a same one is skipped; nothing else is touched', async () => {
    const before = live();
    unlinkSync(join(uploads, 'shared', 'a.pdf'));
    writeFileSync(join(training, 'lesson.pdf'), 'today’s lesson');
    put(uploads, 'uploaded-today.txt', 'new today');
    writeFileSync(join(uploads, 'b.png'), 'also changed, not chosen');
    const files = make();
    const { plan, counts } = await restore(files, ['files/shared/a.pdf', 'training-files/lesson.pdf', 'files/same.txt']);
    expect(counts).toEqual({ added: 1, replaced: 1, same: 0 });
    expect(plan).toMatchObject({ same: 1, names: ['Contoso drawing.pdf', 'Safety lesson.pdf', 'same.txt'] });
    expect(live()).toEqual({
      uploads: { ...before.uploads, 'uploaded-today.txt': sha('new today'), 'b.png': sha('also changed, not chosen') },
      training: before.training,
    });
    // Only today's replaced file is kept aside, as it was; no temporary file is left.
    expect(tree(asideRoot())).toEqual({ 'r1/training-files/lesson.pdf': sha('today’s lesson') });
    expect(await files.asideOf(plan.folders)).toEqual([{ dir: training, aside: join(asideRoot(), 'r1', 'training-files') }]);
  });

  it('the live name is never empty and never holds half a file while it is replaced', async () => {
    writeFileSync(join(uploads, 'b.png'), 'today');
    const seen: string[] = [];
    const files = make({
      fs: {
        link: async (a, b) => {
          await realLink(a, b);
          seen.push(sha(readFileSync(join(uploads, 'b.png'))));
        },
        rename: async (a, b) => {
          seen.push(sha(readFileSync(join(uploads, 'b.png'))));
          await realRename(a, b);
          seen.push(sha(readFileSync(join(uploads, 'b.png'))));
        },
      },
    });
    await restore(files, ['files/b.png']);
    expect(seen).toEqual([sha('today'), sha('today'), sha(BIG)]);
  });

  it('a name that is not in the copy’s own list is refused, whatever it looks like', async () => {
    const before = live();
    const files = make();
    for (const bad of ['files/../../secret', 'files/nope.txt', '../backups/x', 'manifest.json', 'database/users.jsonl', 'shared/a.pdf', 'files/shared\\a.pdf']) {
      await expect(files.prepare(copy, ['files/same.txt', bad], 'r1')).rejects.toThrow('One of the chosen files is not in this copy.');
      await files.clear(null, 'r1');
    }
    expect(live()).toEqual(before);
    expect(existsSync(asideRoot())).toBe(false);
  });

  it('a copy made to escape the folder can’t: its names are refused even though they are in its list', async () => {
    const data = Buffer.from('evil');
    const evil = '../../escaped.txt';
    const manifest = { format: 'mico360-tasks-backup', formatVersion: 1, createdAt: new Date().toISOString(), trigger: 'manual', appVersion: '1', migrations: [], latestMigration: null, database: { server: '', tables: [] }, files: { count: 1, bytes: 4, skipped: [], extra: ['other-folder'] }, notIncluded: [] };
    // The writer refuses such a name, so the header is patched: same length, checksum made again.
    const safe = `files/${'a'.repeat(evil.length)}`;
    const entry = Buffer.from(tarBufferEntry(safe, data));
    entry.write(`files/${evil}`, 0, 'ascii');
    entry.write('        ', 148, 'ascii');
    entry.write(`${entry.subarray(0, 512).reduce((n, b) => n + b, 0).toString(8).padStart(6, '0')}\0 `, 148, 'ascii');
    const index = [{ path: evil, size: 4, sha256: sha(data) }, { path: 'other-folder/x', root: 'other-folder', size: 4, sha256: sha(data) }];
    const path = join(work, 'backups', 'evil.tar.gz');
    writeFileSync(path, gzipSync(Buffer.concat([tarBufferEntry('manifest.json', Buffer.from(JSON.stringify(manifest))), entry, tarBufferEntry('other-folder/x', data), tarBufferEntry('files-index.json', Buffer.from(JSON.stringify(index))), TAR_END])));
    expect((await verifyArchive(path)).index).toHaveLength(2); // the copy itself passes its check
    const files = make();
    expect((await listed(files, {}, path)).items.map((i) => i.now)).toEqual(['blocked', 'blocked']);
    for (const name of [`files/${evil}`, 'other-folder/x']) await expect(files.prepare(path, [name], 'r1')).rejects.toThrow(/can’t be put back/);
    expect(existsSync(join(work, 'escaped.txt'))).toBe(false);
  });

  it('a link in the way is never followed', async () => {
    const outside = join(work, 'outside');
    mkdirSync(outside);
    put(outside, 'a.pdf', 'outside the uploads');
    rmSync(join(uploads, 'shared'), { recursive: true });
    symlinkSync(outside, join(uploads, 'shared'), 'junction');
    const files = make();
    expect((await listed(files, { q: 'a.pdf' })).items[0]!.now).toBe('blocked');
    await expect(files.prepare(copy, ['files/shared/a.pdf'], 'r1')).rejects.toThrow(/can’t be put back/);
    expect(tree(outside)).toEqual({ 'a.pdf': sha('outside the uploads') });
  });

  it('a folder where the file should be is refused, not replaced', async () => {
    unlinkSync(join(uploads, 'same.txt'));
    put(uploads, 'same.txt/inside.txt', 'x');
    await expect(make().prepare(copy, ['files/same.txt'], 'r1')).rejects.toThrow(/can’t be put back/);
  });

  it('too little disk space, a wrong key and a damaged copy: refused with nothing changed', async () => {
    unlinkSync(join(uploads, 'b.png'));
    const before = live();
    await expect(make({ freeSpace: async () => 1000 }).prepare(copy, ['files/b.png'], 'r1')).rejects.toThrow(/There isn’t enough free disk space/);
    await expect(make({ encryptionKey: 'some other key, long enough' }).prepare(copy, ['files/b.png'], 'r1')).rejects.toThrow(/key/);
    await expect(make({ encryptionKey: undefined }).prepare(copy, ['files/b.png'], 'r1')).rejects.toThrow(/key/);
    // One flipped byte in a file inside an unlocked copy: found by the checksum, before anything is written.
    put(uploads, 'b.png', BIG);
    copy = await makeCopy('plain.tar.gz', null);
    const tar = gunzipSync(readFileSync(copy));
    tar[tar.indexOf(BIG.subarray(0, 64)) + 100]! ^= 1;
    writeFileSync(copy, gzipSync(tar));
    unlinkSync(join(uploads, 'b.png'));
    await expect(make().prepare(copy, ['files/b.png'], 'r1')).rejects.toThrow(/does not match its checksum/);
    expect(live()).toEqual(before);
  });

  it('on a disk without second names (hard links) it copies instead, with the same result', async () => {
    unlinkSync(join(uploads, 'shared', 'a.pdf'));
    writeFileSync(join(uploads, 'b.png'), 'today');
    const noLinks = Object.assign(new Error('not supported'), { code: 'EPERM' });
    const { counts } = await restore(make({ fs: { link: async () => Promise.reject(noLinks) } }), ['files/shared/a.pdf', 'files/b.png']);
    expect(counts).toEqual({ added: 1, replaced: 1, same: 0 });
    expect(live().uploads['b.png']).toBe(sha(BIG));
    expect(tree(asideRoot())).toEqual({ 'r1/uploads/b.png': sha('today') });
  });

  it('a file that appears at the name while the restore runs is set aside, not lost', async () => {
    unlinkSync(join(uploads, 'same.txt'));
    const files = make();
    const plan = await files.prepare(copy, ['files/same.txt'], 'r1');
    put(uploads, 'same.txt', 'uploaded meanwhile');
    expect(await files.apply(plan, () => undefined)).toEqual({ added: 0, replaced: 1, same: 0 });
    expect(live().uploads['same.txt']).toBe(sha('never changed'));
    expect(readFileSync(join(asideRoot(), 'r1', 'uploads', 'same.txt'), 'utf8')).toBe('uploaded meanwhile');
  });
  it('… also when it appears in the very moment the file is put there', async () => {
    unlinkSync(join(uploads, 'same.txt'));
    let once = true;
    const files = make({
      fs: {
        link: async (a, b) => {
          if (once) put(uploads, 'same.txt', 'uploaded meanwhile');
          once = false;
          await realLink(a, b);
        },
      },
    });
    const { counts } = await restore(files, ['files/same.txt']);
    expect(counts).toEqual({ added: 0, replaced: 1, same: 0 });
    expect(readFileSync(join(asideRoot(), 'r1', 'uploads', 'same.txt'), 'utf8')).toBe('uploaded meanwhile');
  });
});

describe('undoing', () => {
  const CHOSEN = ['files/shared/a.pdf', 'files/b.png', 'files/same.txt', 'training-files/lesson.pdf'];
  /** A missing file, two different ones and (same.txt) one that comes back while the restore runs. */
  async function half(stopAt: number) {
    unlinkSync(join(uploads, 'shared', 'a.pdf'));
    unlinkSync(join(uploads, 'same.txt'));
    writeFileSync(join(uploads, 'b.png'), 'today’s picture');
    writeFileSync(join(training, 'lesson.pdf'), 'today’s lesson');
    let steps = 0;
    const count = () => {
      if (steps++ === stopAt) throw Object.assign(new Error('the disk failed'), { code: 'EIO' });
    };
    const files = make({
      fs: {
        // EIO on a link falls back to a copy; so the copy and the rename fail as well from then on.
        link: async (a, b) => (count(), realLink(a, b)),
        rename: async (a, b) => (count(), realRename(a, b)),
        copyFile: async () => Promise.reject(Object.assign(new Error('the disk failed'), { code: 'EIO' })),
      },
    });
    const plan = await files.prepare(copy, CHOSEN, 'r1');
    put(uploads, 'same.txt', 'never changed'); // someone puts the same file back
    return { files, plan, before: live() };
  }

  it.each([0, 1, 2, 3, 4])('a disk that fails at step %i: every file is as it was, the one others put back too', async (stopAt) => {
    const { files, plan, before } = await half(stopAt);
    let failed: unknown = null;
    await files.apply(plan, () => undefined).catch((err: unknown) => (failed = err));
    if (stopAt > 0) expect(failed).toBeTruthy(); // (step 0, a new file's link, has another way: a rename)
    const other = make(); // as after a restart: nothing is remembered
    await other.undo(plan);
    await other.undo(plan); // and again: nothing more
    expect(live()).toEqual(before);
    await other.clear(plan.folders, 'r1', { aside: true });
    expect(existsSync(asideRoot())).toBe(false);
  });

  it('a file that does not read back as the copy’s fails the restore, and today’s file comes back', async () => {
    writeFileSync(join(uploads, 'b.png'), 'today');
    const before = live();
    const files = make({
      fs: {
        rename: async (a, b) => {
          await realRename(a, b);
          if (String(b).endsWith('b.png')) writeFileSync(b, 'garbage from a failing disk');
        },
      },
    });
    const plan = await files.prepare(copy, ['files/b.png'], 'r1');
    await expect(files.apply(plan, () => undefined)).rejects.toThrow('A restored file does not match the copy.');
    await make().undo(plan);
    expect(live()).toEqual(before);
  });

  it('stopped between the two names of a new file (both names are the same file): taken away again', async () => {
    unlinkSync(join(uploads, 'shared', 'a.pdf'));
    const before = live();
    const files = make();
    const plan = await files.prepare(copy, ['files/shared/a.pdf'], 'r1');
    linkSync(join(plan.folders[0]!.staging, '0'), join(uploads, 'shared', 'a.pdf'));
    await files.undo(plan);
    expect(live()).toEqual(before);
  });

  it('without its temporary files it changes nothing and says which files', async () => {
    unlinkSync(join(uploads, 'shared', 'a.pdf'));
    const files = make();
    const plan = await files.prepare(copy, ['files/shared/a.pdf'], 'r1');
    await files.apply(plan, () => undefined);
    await files.clear(plan.folders, 'r1');
    await expect(files.undo(plan)).rejects.toThrow('These files could not be put back as they were: a.pdf');
    expect(statSync(join(uploads, 'shared', 'a.pdf')).size).toBe(21);
  });
});

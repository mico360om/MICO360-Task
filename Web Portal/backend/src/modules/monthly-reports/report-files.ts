import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { extensionForMime } from '../../lib/upload-safety';

/**
 * Monthly reports (design §7, "Files"): the files attached to a report's FILE fields live in a private folder
 * beside the uploads — never under UPLOAD_DIR or WEB_ROOT, which the website serves to anyone — and are read only
 * through the report routes, after the report's own access check (404 for anyone else). The folder is in the
 * backups (backup-wiring, `monthly-report-files`). Uploads are checked like the Training Center's documents.
 */

export const MONTHLY_REPORT_FILES_NAME = 'monthly-report-files';

/** '.pdf' and so on (always one of ours; '.bin' when the type has none). */
const extOf = (mimeType: string): string => {
  const ext = extensionForMime(mimeType).toLowerCase();
  return /^\.[a-z0-9]{1,8}$/.test(ext) ? ext : '.bin';
};

/** Is `child` the folder `parent` or inside it? Whole folder names; case-insensitive on Windows (as training-files.ts). */
function isInside(child: string, parent: string): boolean {
  const norm = (p: string) => (process.platform === 'win32' ? resolve(p).toLowerCase() : resolve(p));
  const rel = relative(norm(parent), norm(child));
  if (rel === '') return true;
  if (isAbsolute(rel)) return false;
  return rel.split(/[\\/]/)[0] !== '..';
}

/** MONTHLY_REPORT_FILES_DIR, else `monthly-report-files` beside UPLOAD_DIR; never inside the uploads or the web app folder. */
export function monthlyReportFilesDirFor(env: { UPLOAD_DIR: string; MONTHLY_REPORT_FILES_DIR?: string; WEB_ROOT?: string }, cwd: string): string {
  const uploads = resolve(cwd, env.UPLOAD_DIR);
  const own = env.MONTHLY_REPORT_FILES_DIR?.trim();
  const dir = own ? resolve(cwd, own) : join(dirname(uploads), MONTHLY_REPORT_FILES_NAME);
  if (isInside(dir, uploads)) {
    throw new Error('MONTHLY_REPORT_FILES_DIR is inside the uploads folder, which the website serves to anyone. Choose a private folder outside it.');
  }
  const web = env.WEB_ROOT?.trim();
  if (web && isInside(dir, resolve(cwd, web))) {
    throw new Error('The monthly report files folder is inside the web app folder (WEB_ROOT), which the website serves to anyone. Set MONTHLY_REPORT_FILES_DIR to a private folder outside it.');
  }
  return dir;
}

/** reports/<YYYY>/<MM>/<uuid>.<ext> — the only keys this store makes or reads (nothing can leave the folder). */
const KEY = /^reports\/\d{4}\/\d{2}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[a-z0-9]{1,8}$/;

export function isReportFileKey(key: unknown): key is string {
  return typeof key === 'string' && KEY.test(key);
}

export interface ReportFileStore {
  /** Writes the bytes under a new random key (extension from the checked type); returns the key. */
  save(content: Buffer, mimeType: string): Promise<string>;
  read(key: string): Promise<Buffer>;
  remove(key: string): Promise<void>;
  readonly dir: string;
}

export function createReportFileStore(dir: string, now: () => Date = () => new Date()): ReportFileStore {
  const pathOf = (key: string) => join(dir, ...key.split('/'));
  return {
    dir,
    async save(content, mimeType) {
      const at = now();
      const key = `reports/${at.getUTCFullYear()}/${String(at.getUTCMonth() + 1).padStart(2, '0')}/${randomUUID()}${extOf(mimeType)}`;
      if (!isReportFileKey(key)) throw new Error('Not a monthly report file key.');
      await mkdir(dirname(pathOf(key)), { recursive: true });
      await writeFile(pathOf(key), content);
      return key;
    },
    async read(key) {
      if (!isReportFileKey(key)) throw new Error('Not a monthly report file key.');
      return readFile(pathOf(key));
    },
    async remove(key) {
      if (!isReportFileKey(key)) return;
      await rm(pathOf(key), { force: true });
    },
  };
}

/** A memory store for tests (same keys). */
export function createMemoryReportFileStore(): ReportFileStore & { files: Map<string, Buffer> } {
  const files = new Map<string, Buffer>();
  let n = 0;
  return {
    dir: '(memory)',
    files,
    async save(content, mimeType) {
      const key = `reports/2026/12/00000000-0000-4000-8000-${String(++n).padStart(12, '0')}${extOf(mimeType)}`;
      files.set(key, Buffer.from(content));
      return key;
    },
    async read(key) {
      const b = files.get(key);
      if (!b) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
      return b;
    },
    async remove(key) {
      files.delete(key);
    },
  };
}

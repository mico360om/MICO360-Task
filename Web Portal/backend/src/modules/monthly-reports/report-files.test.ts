import { describe, expect, it } from 'vitest';
import { mkdtempSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createReportFileStore, isPdfCacheKey, isReportFileKey, monthlyReportFilesDirFor, pdfCacheKey } from './report-files';
import { backupExtraDirs } from '../backups/backup-wiring';

describe('monthly report files folder', () => {
  it('is beside the uploads folder unless MONTHLY_REPORT_FILES_DIR says otherwise', () => {
    const cwd = resolve('/srv/app');
    expect(monthlyReportFilesDirFor({ UPLOAD_DIR: 'uploads', MONTHLY_REPORT_FILES_DIR: '' }, cwd)).toBe(resolve('/srv/app/monthly-report-files'));
    expect(monthlyReportFilesDirFor({ UPLOAD_DIR: '../data/uploads' }, cwd)).toBe(resolve('/srv/data/monthly-report-files'));
    expect(monthlyReportFilesDirFor({ UPLOAD_DIR: 'uploads', MONTHLY_REPORT_FILES_DIR: ' /private/mr ' }, cwd)).toBe(resolve('/private/mr'));
  });

  it('is never inside the uploads folder or the web app folder (both served to anyone)', () => {
    const cwd = resolve('/srv/app');
    expect(() => monthlyReportFilesDirFor({ UPLOAD_DIR: 'uploads', MONTHLY_REPORT_FILES_DIR: 'uploads/mr' }, cwd)).toThrow(/uploads/);
    expect(() => monthlyReportFilesDirFor({ UPLOAD_DIR: '../data/uploads', MONTHLY_REPORT_FILES_DIR: 'web/mr', WEB_ROOT: 'web' }, cwd)).toThrow(/web app/);
    expect(monthlyReportFilesDirFor({ UPLOAD_DIR: 'uploads', MONTHLY_REPORT_FILES_DIR: 'uploads-private' }, cwd)).toBe(resolve('/srv/app/uploads-private'));
  });

  it('every backup copies it as monthly-report-files, beside the training files', () => {
    const cwd = resolve('/srv/app');
    const dirs = backupExtraDirs({ UPLOAD_DIR: 'uploads', TRAINING_FILES_DIR: '', MONTHLY_REPORT_FILES_DIR: '', WEB_ROOT: '' }, cwd);
    expect(dirs).toEqual([
      { dir: resolve('/srv/app/training-files'), name: 'training-files' },
      { dir: resolve('/srv/app/monthly-report-files'), name: 'monthly-report-files' },
    ]);
  });
});

describe('monthly report file store', () => {
  it('writes under a random reports/<YYYY>/<MM>/ key, reads it back and removes it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mr-files-'));
    const store = createReportFileStore(dir, () => new Date('2027-03-04T08:00:00Z'));
    const key = await store.save(Buffer.from('%PDF-1.7\n'), 'application/pdf');
    expect(key).toMatch(/^reports\/2027\/03\/[0-9a-f-]{36}\.pdf$/);
    expect(readdirSync(join(dir, 'reports', '2027', '03'))).toHaveLength(1);
    expect((await store.read(key)).toString()).toBe('%PDF-1.7\n');
    await store.remove(key);
    expect(existsSync(join(dir, ...key.split('/')))).toBe(false);
  });

  it('never reads a key it did not make (nothing can leave the folder)', async () => {
    const store = createReportFileStore(mkdtempSync(join(tmpdir(), 'mr-files-')));
    for (const bad of ['../secret.txt', 'reports/2027/03/../../x.pdf', 'shared/2027/03/u/task-files/a.pdf', '']) {
      expect(isReportFileKey(bad)).toBe(false);
      await expect(store.read(bad)).rejects.toThrow(/key/);
    }
  });
});

describe('the cached PDFs of consolidated reports (pdf/<id>-<fingerprint>.pdf)', () => {
  it('writes, reads and removes a PDF under pdf/ in the private folder only', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mr-files-'));
    const store = createReportFileStore(dir);
    const key = pdfCacheKey('cm1abc', '0123456789abcdef');
    expect(key).toBe('pdf/cm1abc-0123456789abcdef.pdf');
    expect(isPdfCacheKey(key)).toBe(true);
    await store.put(key, Buffer.from('%PDF-1.7\n'));
    expect(readdirSync(join(dir, 'pdf'))).toEqual(['cm1abc-0123456789abcdef.pdf']);
    expect((await store.read(key)).toString()).toBe('%PDF-1.7\n');
    await store.remove(key);
    expect(existsSync(join(dir, 'pdf', 'cm1abc-0123456789abcdef.pdf'))).toBe(false);
  });

  it('never takes a PDF key that could leave the folder', async () => {
    const store = createReportFileStore(mkdtempSync(join(tmpdir(), 'mr-files-')));
    for (const bad of ['pdf/../x.pdf', 'pdf/a/b-0123456789abcdef.pdf', 'pdf/cm1-xyz.pdf', 'pdf/cm1-0123456789abcdef.txt', '/pdf/cm1-0123456789abcdef.pdf']) {
      expect(isPdfCacheKey(bad), bad).toBe(false);
      await expect(store.put(bad, Buffer.from('x'))).rejects.toThrow(/key/);
      await expect(store.read(bad)).rejects.toThrow(/key/);
    }
    expect(() => pdfCacheKey('../x', '0123456789abcdef')).toThrow(/key/);
  });
});

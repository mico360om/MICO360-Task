import { afterEach, describe, expect, it } from 'vitest';
import { exportLangOf, requestLang, setExportLangSource, userExportLang, words } from './export-i18n';
import { formatDateTime, formatDay, printedLine, priorityLabel } from './export-format';
import { buildXlsx } from './xlsx-writer';
import { PdfDocument } from './pdf-document';
import { inflateRawSync } from 'node:zlib';

/** The text of one file inside a zip (stored or deflated). */
function zipEntry(zip: Buffer, name: string): string {
  let at = 0;
  while (at < zip.length - 30 && zip.readUInt32LE(at) === 0x04034b50) {
    const method = zip.readUInt16LE(at + 8);
    const size = zip.readUInt32LE(at + 18);
    const nameLen = zip.readUInt16LE(at + 26);
    const extra = zip.readUInt16LE(at + 28);
    const file = zip.subarray(at + 30, at + 30 + nameLen).toString('utf8');
    const data = zip.subarray(at + 30 + nameLen + extra, at + 30 + nameLen + extra + size);
    if (file === name) return (method === 8 ? inflateRawSync(data) : data).toString('utf8');
    at += 30 + nameLen + extra + size;
  }
  throw new Error(`${name} not in the zip`);
}

describe('Arabic exports: the language of a download', () => {
  afterEach(() => setExportLangSource(null));

  it('is Arabic only for an Arabic account; anything else, signed out or a failure is English', async () => {
    expect(exportLangOf('ar')).toBe('ar');
    expect(exportLangOf('en')).toBe('en');
    expect(exportLangOf(null)).toBe('en');
    expect(await requestLang({ user: { id: 'u1' } })).toBe('en'); // no source set (tests)
    setExportLangSource(async (id) => (id === 'u1' ? 'ar' : 'en'));
    expect(await requestLang({ user: { id: 'u1' } })).toBe('ar');
    expect(await requestLang({ user: { id: 'u2' } })).toBe('en');
    expect(await requestLang({})).toBe('en');
    setExportLangSource(async () => {
      throw new Error('database down');
    });
    expect(await requestLang({ user: { id: 'u1' } })).toBe('en');
    const prisma = { user: { findUnique: async () => ({ locale: 'ar' }) } };
    expect(await userExportLang(prisma, 'u1')).toBe('ar');
    expect(await userExportLang(prisma, null)).toBe('en');
  });

  it('says the words in Arabic, with Arabic plural forms, and English as written', () => {
    expect(words('en').t('Page {page} of {pages}', { page: 1, pages: 2 })).toBe('Page 1 of 2');
    expect(words('ar').t('Page {page} of {pages}', { page: 1, pages: 2 })).toBe('صفحة 1 من 2');
    expect(words('ar').plural(2, { one: '{count} file', other: '{count} files' })).toBe('ملفان');
    expect(words('ar').plural(5, { one: '{count} file', other: '{count} files' })).toBe('5 ملفات');
  });

  it('formats days, times and printed lines in Arabic with Western digits; English is unchanged', () => {
    expect(formatDay('2026-12-16')).toBe('16 Dec 2026');
    expect(formatDay('2026-12-16', { weekday: true }, 'ar')).toBe('الأربعاء 16 ديسمبر 2026');
    const at = new Date('2026-12-16T09:30:00Z');
    expect(formatDateTime(at, 'Asia/Muscat', 'ar')).toBe('16 ديسمبر 2026، 13:30');
    expect(printedLine(at, 'Asia/Muscat', 'Sara Ahmed', undefined, 'ar')).toBe('طُبع في 16 ديسمبر 2026، 13:30 بواسطة Sara Ahmed');
    expect(priorityLabel('SUPER_URGENT', 'ar')).toBe('عاجلة جدًا');
    expect(priorityLabel('SUPER_URGENT')).toBe('Super Urgent');
  });

  it('sets an Arabic workbook right to left; an English one stays left to right', () => {
    const sheet = { name: 'Tasks', columns: [{ header: 'Task' }], rows: [['NWT-1']] };
    const ar = zipEntry(buildXlsx([sheet], { title: 'x', lang: 'ar' }, new Date('2026-12-16T00:00:00Z')), 'xl/worksheets/sheet1.xml');
    const en = zipEntry(buildXlsx([sheet], { title: 'x' }, new Date('2026-12-16T00:00:00Z')), 'xl/worksheets/sheet1.xml');
    expect(ar).toContain('rightToLeft="1"');
    expect(en).not.toContain('rightToLeft');
  });

  it('builds an Arabic PDF (mirrored, the Arabic font embedded) and an English one without it', () => {
    const make = (lang?: 'ar') => {
      const doc = new PdfDocument({ title: 'Test', footer: { company: 'Contoso', printed: 'Printed' }, ...(lang ? { lang } : {}) });
      doc.heading(lang ? 'المهام' : 'Tasks');
      doc.table([{ header: 'Task' }, { header: 'Title' }], [['NWT-1', 'Order the steel']]);
      return doc.build().toString('latin1');
    };
    const ar = make('ar');
    const en = make();
    expect(ar.startsWith('%PDF')).toBe(true);
    expect(ar).toContain('IBMPlexSansArabic');
    expect(en).not.toContain('IBMPlexSansArabic');
  });
});

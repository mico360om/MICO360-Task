import { describe, expect, it } from 'vitest';
import { inspectXlsx } from '../../lib/xlsx-inspect';
import { smsKindWords, smsLogXlsx, smsStatusWords } from './sms-log-export';

describe('SMS log export in Arabic (the downloader’s language)', () => {
  it('headers and fixed words in Arabic, the sheet right to left; English unchanged', () => {
    const x = inspectXlsx(smsLogXlsx({ rows: [], names: new Map(), tasks: new Map(), timeZone: 'Asia/Muscat', notes: [], lang: 'ar' }));
    expect(x.sheets).toEqual(['سجل الرسائل النصية']);
    expect(x.parts.get('xl/worksheets/sheet1.xml')).toContain('rightToLeft="1"');
    expect(x.text[0]).toContain('الرسالة');
    expect(smsStatusWords('DELIVERED', 'ar')).toBe('سُلّمت');
    expect(smsKindWords({ kind: 'BEFORE', beforeMinutes: 120 }, 'ar')).toBe('قبل الاستحقاق بـ2 س');
    expect(smsKindWords({ kind: 'BEFORE', beforeMinutes: 120 })).toBe('2 h before due');
    expect(smsStatusWords('DELIVERED')).toBe('Delivered');
  });
});

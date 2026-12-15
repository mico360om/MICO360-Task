import { describe, expect, it } from 'vitest';
import { hasWords, isMostlyArabic, readTranslation, sourceHash, targetFor, translationPrompt, translationSource, TRANSLATE_MAX_CHARS } from './translation';

describe('translation helpers', () => {
  it('translates into the other language: Arabic → English, anything else → Arabic', () => {
    expect(targetFor('الرجاء إرسال الفاتورة اليوم')).toBe('en');
    expect(targetFor('Please send the invoice today')).toBe('ar');
    expect(targetFor('Please send الفاتورة today')).toBe('ar');
    expect(targetFor('مرحبا Omar')).toBe('en');
    expect(targetFor('Hello', 'en')).toBe('en');
  });

  it('reads the share of Arabic letters, digits and marks aside', () => {
    expect(isMostlyArabic('123 456')).toBe(false);
    expect(isMostlyArabic('١٢٣ موافق')).toBe(true);
  });

  it('keys the cache on the text as it is sent: line ends and outer spaces do not make a new translation', () => {
    expect(sourceHash('  Hello\r\nthere ')).toBe(sourceHash('Hello\nthere'));
    expect(sourceHash('Hello')).not.toBe(sourceHash('hello'));
    expect(sourceHash('x')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('cuts a long text to the limit', () => {
    expect(translationSource('a'.repeat(TRANSLATE_MAX_CHARS + 50))).toHaveLength(TRANSLATE_MAX_CHARS);
  });

  it('knows when there is nothing to translate', () => {
    expect(hasWords('👍 123')).toBe(false);
    expect(hasWords('ok')).toBe(true);
  });

  it('asks for the named language and JSON, and treats names and numbers as fixed', () => {
    const p = translationPrompt('Pay 120.500 OMR to Contoso', 'ar');
    expect(p.system).toMatch(/into Arabic/);
    expect(p.system).toMatch(/JSON/);
    expect(p.prompt).toContain('Pay 120.500 OMR to Contoso');
  });

  it('reads the answer: JSON, fenced JSON, or plain text; empty is nothing', () => {
    expect(readTranslation('{"text":"مرحبا"}')).toBe('مرحبا');
    expect(readTranslation('```json\n{"text": "Hello\\r\\nthere"}\n```')).toBe('Hello\nthere');
    expect(readTranslation('Hello there')).toBe('Hello there');
    expect(readTranslation('{"text":"  "}')).toBeNull();
    expect(readTranslation('{"other":1}')).toBeNull();
  });
});

describe('Arabic is Modern Standard Arabic with Western digits', () => {
  it('says so when translating into Arabic only', () => {
    expect(translationPrompt('Hello', 'ar').system).toMatch(/Modern Standard Arabic.*Western digits/);
    expect(translationPrompt('مرحبا', 'en').system).not.toMatch(/Modern Standard Arabic/);
  });
});

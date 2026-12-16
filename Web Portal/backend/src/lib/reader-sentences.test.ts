import { describe, expect, it } from 'vitest';
import type { FastifyRequest } from 'fastify';
import { dayWordsIn, readerLang, sentenceIn, sentencesIn } from './reader-sentences';

describe('server sentences for their reader (Arabic version, stage E)', () => {
  it('the reader’s language: the page’s first, then the person’s, else English', async () => {
    const req = (headers: Record<string, string>, user?: { id: string }) => ({ headers, user }) as unknown as FastifyRequest;
    expect(await readerLang(req({ 'x-lang': 'ar' }), async () => 'en')).toBe('ar');
    expect(await readerLang(req({}, { id: 'u1' }), async () => 'ar')).toBe('ar');
    expect(await readerLang(req({}, { id: 'u1' }))).toBe('en');
    expect(await readerLang(req({}, { id: 'u1' }), async () => Promise.reject(new Error('down')))).toBe('en');
  });

  it('days in a language', () => {
    expect(dayWordsIn('4 Oct', 'ar')).toBe('4 أكتوبر');
    expect(dayWordsIn('4 Oct 2026', 'ar')).toBe('4 أكتوبر 2026');
    expect(dayWordsIn('2026-10-04', 'ar')).toBe('4 أكتوبر 2026');
    expect(dayWordsIn('4 Oct', 'en')).toBe('4 Oct');
    expect(dayWordsIn('soon', 'ar')).toBe('soon');
  });

  it('a sentence and sentences run together; English and unknown ones as they are', () => {
    expect(sentenceIn('Nothing in the project has changed since 20 Nov.', 'ar')).toBe('لم يتغير شيء في المشروع منذ 20 نوفمبر.');
    expect(sentenceIn('Nothing in the project has changed since 20 Nov.', 'en')).toBe('Nothing in the project has changed since 20 Nov.');
    expect(sentencesIn('Added a comment. Zebra crossing.', 'ar')).toBe('أُضيف تعليق. Zebra crossing.');
    expect(sentencesIn('Zebra crossing.', 'ar')).toBe('Zebra crossing.');
    expect(sentenceIn('Notified A and B.', 'ar', (name, v) => (name === 'people' ? v.toUpperCase() : undefined))).toBe('أُرسل إشعار إلى A AND B.');
  });
});

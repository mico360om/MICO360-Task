import { describe, it, expect } from 'vitest';
import Fastify from 'fastify';
import { acceptLanguage, createUserLangLookup, translateErrorAnswers } from './request-lang';
import { NotFoundError } from './http-errors';

describe('the language a request is answered in', () => {
  it('reads Accept-Language', () => {
    expect(acceptLanguage('ar-OM,ar;q=0.9,en;q=0.8')).toBe('ar');
    expect(acceptLanguage('en-GB')).toBe('en');
    expect(acceptLanguage('fr-FR')).toBeNull();
    expect(acceptLanguage(undefined)).toBeNull();
  });

  it('keeps a person’s language a few seconds, and forgets it on request', async () => {
    let reads = 0;
    let now = 0;
    const lookup = createUserLangLookup(async () => (++reads, 'ar'), 1000, () => now);
    expect(await lookup('u1')).toBe('ar');
    expect(await lookup('u1')).toBe('ar');
    expect(reads).toBe(1);
    lookup.forget('u1');
    await lookup('u1');
    expect(reads).toBe(2);
    now = 5000;
    await lookup('u1');
    expect(reads).toBe(3);
  });

  it('error answers: the page’s X-Lang, the person’s own, the browser’s, else English; the code never changes', async () => {
    const app = Fastify();
    translateErrorAnswers(app, async (id) => (id === 'arabic' ? 'ar' : 'en'));
    app.addHook('preHandler', async (req) => {
      const who = req.headers['x-user'];
      if (typeof who === 'string') req.user = { id: who, roles: [] };
    });
    app.setErrorHandler((err, _req, reply) => {
      const e = err as NotFoundError;
      return reply.status(e.status ?? 500).send({ error: { code: e.code, message: e.message } });
    });
    app.get('/x', async () => {
      throw new NotFoundError('Task not found.');
    });
    const ask = async (headers: Record<string, string>) => (await app.inject({ method: 'GET', url: '/x', headers })).json().error;
    expect(await ask({})).toEqual({ code: 'NOT_FOUND', message: 'Task not found.' });
    expect(await ask({ 'x-lang': 'ar' })).toEqual({ code: 'NOT_FOUND', message: 'المهمة غير موجودة.' });
    expect((await ask({ 'x-user': 'arabic' })).message).toBe('المهمة غير موجودة.');
    expect((await ask({ 'x-user': 'arabic', 'x-lang': 'en' })).message).toBe('Task not found.');
    expect((await ask({ 'x-user': 'english', 'accept-language': 'ar' })).message).toBe('Task not found.');
    expect((await ask({ 'accept-language': 'ar-OM,ar;q=0.9' })).message).toBe('المهمة غير موجودة.');
    await app.close();
  });
});

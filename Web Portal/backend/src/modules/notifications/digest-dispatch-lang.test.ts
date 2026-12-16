import { describe, it, expect } from 'vitest';
import { sendDigests } from './digest-dispatch';
import { translateText } from '../../lib/server-i18n';

// Arabic version (Dec 2026): the morning digest's list in the person's language; its title stays English (a catalog
// pattern each reader sees in their own language).
const digest = { userId: 'u1', overdue: [{ key: 'P1-1', title: 'Pour slab', dueDate: '2026-11-12' }], dueToday: [{ key: 'P1-2', title: 'Order steel', dueDate: '2026-11-13' }] };

async function run(langOf?: (id: string) => Promise<'en' | 'ar'>) {
  const sent: { title: string; body: string }[] = [];
  await sendDigests([digest], {
    day: '2026-11-13',
    prefsOf: () => null,
    store: { has: async () => false, add: async () => {} },
    notify: async (n) => void sent.push({ title: n.title, body: n.body }),
    ...(langOf ? { langOf } : {}),
  });
  return sent[0]!;
}

describe('the morning digest in the reader’s language', () => {
  it('an Arabic reader: the list in Arabic (titles as written), the title an English pattern drawn in Arabic', async () => {
    const n = await run(async () => 'ar');
    expect(n.title).toBe('Your daily digest — 1 overdue · 1 due today');
    expect(translateText(n.title, 'ar')).toBe('ملخصك اليومي — متأخرة: 1 · تستحق اليوم: 1');
    expect(n.body).toBe('• P1-1 Pour slab (متأخرة، كانت تستحق 12 نوفمبر 2026)\n• P1-2 Order steel (تستحق اليوم)');
  });

  it('English (or no language lookup, or one that fails): exactly as before', async () => {
    const before = '• P1-1 Pour slab (overdue, due 2026-11-12)\n• P1-2 Order steel (due today)';
    expect((await run()).body).toBe(before);
    expect((await run(async () => 'en')).body).toBe(before);
    expect((await run(() => Promise.reject(new Error('db')))).body).toBe(before);
  });
});

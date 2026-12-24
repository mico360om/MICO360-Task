import { describe, it, expect } from 'vitest';
import { READY_KEYS, readyTemplate } from './ready-templates';
import { goesToOf } from './section-targets';
import { checkAnswers, missingRequired, parseSections, type TemplateField } from './template-rules';

const LANGS = ['en', 'ar'] as const;
const ARABIC = /[\u0600-\u06FF]/;

/** An answer of the right kind for a field. */
const answer = (f: TemplateField): unknown => {
  switch (f.type) {
    case 'SHORT_TEXT':
      return 'Contoso';
    case 'LONG_TEXT':
      return '<p>Done.</p>';
    case 'DATE':
      return '2027-04-10';
    case 'YES_NO':
      return true;
    case 'CHOICE':
      return f.options![0];
    case 'MULTI_CHOICE':
      return [f.options![0]];
    case 'RATING':
      return 4;
    case 'TABLE':
      return [Object.fromEntries(f.columns!.map((c) => [c.id, c.type === 'number' ? 1 : 'x']))];
    case 'MATRIX':
      return Object.fromEntries(f.rows!.map((r) => [r.id, Object.fromEntries(f.columns!.map((c) => [c.id, { rating: 'AMBER', yesno: false, number: 0, text: 'R' }[c.type]]))]));
    case 'FILE':
      return ['file1'];
    default:
      return 3;
  }
};

describe('the ready-made templates (24 × 2 languages)', () => {
  for (const key of READY_KEYS) {
    for (const lang of LANGS) {
      const r = readyTemplate(key, lang);
      const fields = r.sections.flatMap((s) => s.fields);
      describe(`${key} (${lang})`, () => {
        it('passes the template rules and keeps every part', () => {
          expect(parseSections(r.sections)).toEqual({ ok: true, sections: r.sections });
          expect(r.sections.length).toBeGreaterThanOrEqual(4);
          expect(r.sections.length).toBeLessThanOrEqual(7);
        });
        it('can be submitted: the required questions can be answered, and only they are needed', () => {
          const all = Object.fromEntries(fields.filter((f) => f.type !== 'AUTO').map((f) => [f.id, answer(f)]));
          expect(checkAnswers(r.sections, all)).toMatchObject({ ok: true });
          expect(missingRequired(r.sections, all)).toEqual([]);
          const needed = Object.fromEntries(fields.filter((f) => f.required).map((f) => [f.id, answer(f)]));
          expect(missingRequired(r.sections, needed)).toEqual([]);
          expect(missingRequired(r.sections, {}).length).toBeGreaterThanOrEqual(3);
        });
        it('is complete: help on every question, every section goes somewhere, decisions included', () => {
          for (const f of fields) if (f.type !== 'AUTO') expect(f.help, f.id).toBeTruthy();
          for (const s of r.sections) expect(goesToOf(s), s.id).not.toBeNull();
          expect(r.sections.some((s) => goesToOf(s) === 'decisions')).toBe(true);
          expect(r.sections.some((s) => goesToOf(s) === 'plans')).toBe(true);
        });
        it('is written in its own language', () => {
          const words = [r.name, r.about, ...r.sections.map((s) => s.title), ...fields.flatMap((f) => [f.label, f.help ?? r.name, ...(f.options ?? []), ...(f.columns ?? []).map((c) => c.label), ...(f.rows ?? []).map((x) => x.label)])];
          for (const w of words) expect(ARABIC.test(w), w).toBe(lang === 'ar');
        });
      });
    }
    it(`${key}: both languages have the same ids and rules`, () => {
      const bare = (lang: 'en' | 'ar') =>
        readyTemplate(key, lang).sections.map((s) => [s.id, s.goesTo, s.fields.map((f) => [f.id, f.type, f.required, f.target, f.better, f.options?.length, f.columns?.map((c) => [c.id, c.type]), f.rows?.map((x) => x.id), f.block])]);
      expect(bare('ar')).toEqual(bare('en'));
    });
  }
});

// Owner, 25 Dec 2026: "improve existing" — more to say, never more that must be said, and the old months still compare.
describe('the first fifteen, improved', () => {
  const REQUIRED: Record<string, number> = { hr: 8, finance: 7, it: 8, operations: 6, projects: 7, hse: 6, management: 5, procurement: 6, sales: 6, marketing: 4, customers: 6, quality: 6, engineering: 5, admin: 6, legal: 6 };
  it('ask for no more than before, and every one has the action list and what is done about the risks', () => {
    for (const [key, n] of Object.entries(REQUIRED)) expect(readyTemplate(key as (typeof READY_KEYS)[number], 'en').sections.flatMap((s) => s.fields).filter((f) => f.required).length, key).toBe(n);
    for (const key of READY_KEYS) {
      const ids = readyTemplate(key, 'en').sections.flatMap((s) => s.fields.map((f) => f.id));
      expect(ids, key).toEqual(expect.arrayContaining(['f_plan_actions', 'f_risk_actions', 'f_achievements', 'f_challenges', 'f_decisions', 'f_next-plan']));
    }
  });
});

describe('the matrices', () => {
  const matrices = READY_KEYS.flatMap((key) => readyTemplate(key, 'en').sections.flatMap((s) => s.fields.filter((f) => f.type === 'MATRIX').map((f) => ({ key, label: f.label }))));
  it('come filled in: risk, responsibility and performance, and at least one in every template', () => {
    expect(READY_KEYS).toHaveLength(24);
    expect(matrices.filter((m) => m.label === 'Risk matrix').map((m) => m.key)).toEqual(['operations', 'projects', 'management', 'engineering', 'site', 'branch']);
    expect(matrices.filter((m) => m.label === 'Responsibility matrix').map((m) => m.key)).toEqual(['projects', 'engineering']);
    expect(matrices.filter((m) => m.label === 'Performance matrix').map((m) => m.key)).toEqual(['operations', 'management', 'branch']);
    for (const key of READY_KEYS) expect(matrices.some((m) => m.key === key), key).toBe(true);
  });
});

describe('Goes to', () => {
  it('the standard sections are matched by their ids; a choice wins; anything else goes nowhere', () => {
    expect(['s_achievements', 's_activities', 's_progress', 's_challenges', 's_pending', 's_next-plan', 's_kpis', 's_new'].map((id) => goesToOf({ id }))).toEqual(['achievements', 'operations', 'projects', 'challenges', 'pending', 'plans', null, null]);
    expect(goesToOf({ id: 's_achievements', goesTo: 'hr' })).toBe('hr');
    expect(goesToOf({ id: 's_achievements', goesTo: 'none' })).toBeNull();
  });
  it('is kept by the rules, refused when unknown, and never added to a section without it', () => {
    const plain = { id: 's1', title: 'A', fields: [] };
    const parsed = parseSections([plain]);
    expect(parsed.ok && JSON.stringify(parsed.sections)).toBe(JSON.stringify([plain]));
    expect(parseSections([{ ...plain, goesTo: 'finance' }])).toMatchObject({ ok: true, sections: [{ goesTo: 'finance' }] });
    expect(parseSections([{ ...plain, goesTo: 'summary' }])).toEqual({ ok: false, problem: '“A” goes to a section the management report doesn’t have.' });
  });
});

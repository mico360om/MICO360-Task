import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import type { AuthGuard } from '../../auth/auth-guard';
import type { TrainingLearner } from '../training-learner';
import { registerTrainingRoutes } from '../training-routes';
import { registerPortalTrainingRoutes } from '../portal-training-routes';
import { STARTER_AR } from './starter-ar';
import { STARTER_COURSES, USER_TRAINING_KEY } from './starter-courses';
import { localizeTraining, starterText } from './starter-locale';

/** Every text a learner sees in the built-in courses (the same walk the translation sheet was made from). */
function courseTexts(): string[] {
  const out = new Set<string>();
  const add = (s?: string | null) => {
    if (s) out.add(s);
  };
  for (const c of STARTER_COURSES) {
    add(c.title);
    add(c.summary);
    for (const m of c.modules ?? []) add(m.title);
    for (const r of c.resources ?? []) add(r.name);
    for (const l of c.lessons) {
      add(l.title);
      add(l.body);
      if (l.kind === 'GUIDE')
        for (const s of l.steps) {
          add(s.title);
          add(s.body);
          add(s.alt);
        }
      if (l.kind === 'QUIZ')
        for (const q of l.quiz.questions) {
          add(q.prompt);
          add(q.explanation);
          for (const o of q.options) {
            add(o.text);
            add(o.feedback);
          }
        }
    }
  }
  return [...out];
}

const tags = (s: string) => (s.match(/<\/?[a-z]+>/g) ?? []).join('');
const ARABIC = /[؀-ۿ]/;

describe('the built-in courses in Arabic', () => {
  const texts = courseTexts();

  it('every text a learner sees has Arabic', () => {
    expect(texts.length).toBeGreaterThan(900);
    expect(texts.filter((t) => !(t in STARTER_AR))).toEqual([]);
  });

  it('nothing in the catalog is left over from text the courses no longer have', () => {
    const now = new Set(texts);
    expect(Object.keys(STARTER_AR).filter((k) => !now.has(k))).toEqual([]);
  });

  it('the Arabic keeps the English HTML tags, in order, and is Arabic (brand-only names aside)', () => {
    for (const [en, ar] of Object.entries(STARTER_AR)) {
      expect(tags(ar), en).toBe(tags(en));
      expect(ar.trim(), en).not.toBe('');
      // Only brand and product names stay as they are (MICO AI, PowerPoint, Word).
      expect(ARABIC.test(ar) || ['MICO AI', 'PowerPoint', 'Word'].includes(en), en).toBe(true);
    }
  });

  it('keeps file names, task keys and Ctrl shortcuts as written', () => {
    for (const [en, ar] of Object.entries(STARTER_AR)) {
      for (const k of en.match(/\b[A-Z]{2,}-\d+\b|Ctrl\+\w+|\/door\b/g) ?? []) expect(ar, en).toContain(k);
    }
  });

  it('starterText: Arabic for the exact built-in English; anything else (an edited lesson, English) as it is', () => {
    expect(starterText('MICO360 Tasks User Training', 'ar')).toBe('تدريب مستخدمي MICO360 Tasks');
    expect(starterText('MICO360 Tasks User Training', 'en')).toBe('MICO360 Tasks User Training');
    expect(starterText('MICO360 Tasks User Training (our edit)', 'ar')).toBe('MICO360 Tasks User Training (our edit)');
    expect(starterText('toString', 'ar')).toBe('toString');
    expect(starterText('True', 'ar')).toBe('صح');
    expect(starterText('False', 'ar')).toBe('خطأ');
  });

  it('localizeTraining changes only the text fields of a payload, never ids or dates', () => {
    const at = new Date('2026-12-16T00:00:00Z');
    const payload = { id: 'Getting started', title: 'Getting started', at, items: [{ text: 'True', id: 'True' }], note: 'Getting started' };
    const ar = localizeTraining(payload, 'ar');
    expect(ar).toEqual({ id: 'Getting started', title: 'البداية', at, items: [{ text: 'صح', id: 'True' }], note: 'Getting started' });
    expect(localizeTraining(payload, 'en')).toBe(payload);
  });
});

describe('a learner reading a built-in lesson', () => {
  const lesson = {
    id: 'l1',
    title: 'Find your way around',
    courseTitle: 'MICO360 Tasks User Training',
    steps: [{ id: 's1', title: 'Sign in', body: '<p>Our own words</p>', image: { fileId: 'f1', alt: 'The sign-in page: the Email or username and Password boxes and the Sign in button.' } }],
  };
  const guard = { authenticate: async (req: { user?: unknown }) => void (req.user = { id: 'u1' }) } as unknown as AuthGuard;
  async function app(locale: 'en' | 'ar') {
    const learner = { lesson: async () => lesson, localeOf: async () => locale } as unknown as TrainingLearner;
    const a = Fastify();
    await registerTrainingRoutes(a, { learner, guard });
    await registerPortalTrainingRoutes(a, { learner, guard });
    return a;
  }

  it('gets Arabic with lang=ar (an edited step stays as written)', async () => {
    const a = await app('en');
    const r = await a.inject({ method: 'GET', url: '/training/lessons/l1?lang=ar' });
    const d = r.json().data;
    expect(d.title).toBe('تعرّف على الموقع');
    expect(d.courseTitle).toBe(STARTER_AR['MICO360 Tasks User Training']);
    expect(d.steps[0].title).toBe('تسجيل الدخول');
    expect(d.steps[0].body).toBe('<p>Our own words</p>');
    expect(d.steps[0].image.alt).toMatch(ARABIC);
    expect(d.id).toBe('l1');
  });

  it('without lang follows the account language; lang=en wins over it', async () => {
    const a = await app('ar');
    expect((await a.inject({ method: 'GET', url: '/portal/training/lessons/l1' })).json().data.title).toBe('تعرّف على الموقع');
    expect((await a.inject({ method: 'GET', url: '/training/lessons/l1?lang=en' })).json().data.title).toBe('Find your way around');
  });

  it('the course has a starter key (sanity: the one course is in the catalog)', () => {
    expect(STARTER_COURSES.some((c) => c.key === USER_TRAINING_KEY && c.title in STARTER_AR)).toBe(true);
  });
});

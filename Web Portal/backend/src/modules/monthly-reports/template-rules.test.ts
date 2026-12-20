import { describe, expect, it } from 'vitest';
import { AUTO_BLOCKS, FIELD_TYPES, LIMITS, checkAnswers, defaultSections, missingRequired, newFieldId, parseSections, type TemplateSection } from './template-rules';

const field = (over: Record<string, unknown> = {}) => ({ id: 'f_one', type: 'SHORT_TEXT', label: 'One', required: false, ...over });
const section = (fields: unknown[], over: Record<string, unknown> = {}) => ({ id: 's_one', title: 'Section', fields, ...over });
const problem = (input: unknown) => {
  const r = parseSections(input);
  if (r.ok) throw new Error('expected a refusal');
  return r.problem;
};

describe('constants', () => {
  it('lists the field types and the automatic blocks', () => {
    expect(FIELD_TYPES).toHaveLength(13);
    expect(AUTO_BLOCKS).toEqual(['tasks', 'milestones', 'health', 'risks', 'meetings', 'inspections', 'kpis', 'projectKpis', 'training', 'workload']);
  });
});

describe('parseSections', () => {
  it('takes a plain template and keeps only what each type needs', () => {
    const r = parseSections([section([field(), field({ id: 'f_two', type: 'CHOICE', label: 'Two', options: ['a', 'b'], block: 'tasks', currency: 'usd' }), field({ id: 'f_auto', type: 'AUTO', label: 'Auto', block: 'tasks', options: ['x', 'y'] })])]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.sections[0]!.fields[1]).toEqual({ id: 'f_two', type: 'CHOICE', label: 'Two', required: false, options: ['a', 'b'] });
    expect(r.sections[0]!.fields[2]).toEqual({ id: 'f_auto', type: 'AUTO', label: 'Auto', required: false, block: 'tasks' });
  });
  it('keeps a money field’s currency, target and direction', () => {
    const r = parseSections([section([field({ type: 'MONEY', currency: 'OMR', target: 1500.5, better: 'HIGHER', help: 'Billed' })])]);
    expect(r).toMatchObject({ ok: true });
    if (r.ok) expect(r.sections[0]!.fields[0]).toMatchObject({ currency: 'OMR', target: 1500.5, better: 'HIGHER', help: 'Billed' });
  });
  it('refuses 21 sections, in words', () => {
    const many = Array.from({ length: LIMITS.sections + 1 }, (_, i) => section([field({ id: `f_${i}` })], { id: `s_${i}` }));
    expect(problem(many)).toBe('A template can have at most 20 sections.');
  });
  it('refuses 41 fields in a section and more than 200 in all', () => {
    const fields = (n: number, p: string) => Array.from({ length: n }, (_, i) => field({ id: `${p}${i}` }));
    expect(problem([section(fields(41, 'a'))])).toBe('A section can have at most 40 fields.');
    const secs = Array.from({ length: 6 }, (_, i) => section(fields(40, `x${i}_`), { id: `s_${i}` }));
    expect(problem(secs)).toBe('A template can have at most 200 fields.');
  });
  it('refuses no sections, and sections that are not a list', () => {
    expect(problem([])).toBe('Add at least one section.');
    expect(problem({ nope: 1 })).toBe('The sections must be a list.');
    expect(problem(null)).toBe('The sections must be a list.');
  });
  it('refuses a duplicate id anywhere in the template', () => {
    expect(problem([section([field(), field({ label: 'Again' })])])).toBe('The id “f_one” is used twice. Every section and field needs its own id.');
    expect(problem([section([field({ id: 's_one' })])])).toBe('The id “s_one” is used twice. Every section and field needs its own id.');
    expect(problem([section([field()]), section([field({ id: 'f_x' })])])).toBe('The id “s_one” is used twice. Every section and field needs its own id.');
  });
  it('refuses a bad id', () => {
    expect(problem([section([field({ id: 'Bad Id' })])])).toBe('The id “Bad Id” isn’t allowed. Use 1–40 lowercase letters, digits, “-” or “_”.');
    expect(problem([section([field({ id: 'a'.repeat(41) })])])).toMatch(/isn’t allowed/);
  });
  it('refuses a choice with fewer than two options', () => {
    expect(problem([section([field({ type: 'CHOICE', options: ['only'] })])])).toBe('“One” needs at least 2 options.');
    expect(problem([section([field({ type: 'MULTI_CHOICE' })])])).toBe('“One” needs at least 2 options.');
    expect(problem([section([field({ type: 'CHOICE', options: ['a', 'a'] })])])).toBe('“One” has the same option twice.');
    expect(problem([section([field({ type: 'CHOICE', options: Array.from({ length: 31 }, (_, i) => `o${i}`) })])])).toBe('“One” can have at most 30 options.');
    expect(problem([section([field({ type: 'CHOICE', options: ['a', 'b'.repeat(101)] })])])).toBe('An option in “One” is longer than 100 characters.');
  });
  it('refuses a table without columns or with too many', () => {
    expect(problem([section([field({ type: 'TABLE' })])])).toBe('“One” needs at least 1 column.');
    const cols = Array.from({ length: 9 }, (_, i) => ({ id: `c${i}`, label: `C${i}`, type: 'text' }));
    expect(problem([section([field({ type: 'TABLE', columns: cols })])])).toBe('“One” can have at most 8 columns.');
    expect(problem([section([field({ type: 'TABLE', columns: [{ id: 'c', label: 'C', type: 'text' }, { id: 'c', label: 'D', type: 'number' }] })])])).toBe('“One” has the column id “c” twice.');
    expect(parseSections([section([field({ type: 'TABLE', columns: [{ id: 'c', label: 'C', type: 'number' }] })])])).toMatchObject({ ok: true });
  });
  it('refuses an automatic field without a known block', () => {
    expect(problem([section([field({ type: 'AUTO' })])])).toBe('“One” needs a figures block.');
    expect(problem([section([field({ type: 'AUTO', block: 'weather' })])])).toBe('“One” needs a figures block.');
  });
  it('refuses a bad currency', () => {
    for (const currency of ['US', 'USDX', 'usd', 'U$D', '12A']) {
      expect(problem([section([field({ type: 'MONEY', currency })])]), currency).toBe('“One” needs a 3-letter currency such as OMR or USD.');
    }
  });
  it('refuses long labels and help, and a missing label', () => {
    expect(problem([section([field({ label: 'x'.repeat(201) })])])).toBe('A label can have at most 200 characters.');
    expect(problem([section([field({ help: 'x'.repeat(501) })])])).toBe('Help text can have at most 500 characters.');
    expect(problem([section([field({ label: '  ' })])])).toBe('Every field needs a label.');
    expect(problem([section([field()], { title: '' })])).toBe('Every section needs a title.');
  });
  it('refuses an unknown type and a target that is not a number', () => {
    expect(problem([section([field({ type: 'SIGNATURE' })])])).toBe('“One” has a type this template can’t use.');
    expect(problem([section([field({ type: 'NUMBER', target: 'big' })])])).toBe('“One” has a target that isn’t a number.');
  });
});

describe('defaultSections', () => {
  const ids = (s: TemplateSection[]) => s.flatMap((x) => [x.id, ...x.fields.map((f) => f.id)]);
  it('has the seven standard sections, each with one text field, and passes its own parser', () => {
    for (const lang of ['en', 'ar'] as const) {
      const s = defaultSections(lang);
      expect(s).toHaveLength(7);
      expect(s.every((x) => x.fields.filter((f) => f.type === 'LONG_TEXT').length === 1)).toBe(true);
      expect(s[0]!.fields.find((f) => f.type === 'LONG_TEXT')!.required).toBe(true);
      expect(s.slice(1).flatMap((x) => x.fields).filter((f) => f.required)).toHaveLength(0);
      expect(new Set(ids(s)).size).toBe(ids(s).length);
      expect(parseSections(s)).toEqual({ ok: true, sections: s });
    }
  });
  it('puts the two figures blocks in the KPIs section', () => {
    const kpis = defaultSections('en')[5]!;
    expect(kpis.fields.filter((f) => f.type === 'AUTO').map((f) => f.block)).toEqual(['kpis', 'projectKpis']);
  });
  it('writes the Arabic titles in Arabic and the English ones in English', () => {
    expect(defaultSections('en').map((s) => s.title)).toEqual(['Achievements', 'Activities', 'Progress', 'Challenges', 'Pending matters', 'KPIs', 'Next month’s plan']);
    for (const s of defaultSections('ar')) {
      expect(s.title).toMatch(/^[\u0600-\u06FF ]+$/);
      expect(s.fields.every((f) => /[\u0600-\u06FF]/.test(f.label))).toBe(true);
    }
  });
  it('hands out fresh copies', () => {
    const a = defaultSections('en');
    a[0]!.title = 'Changed';
    expect(defaultSections('en')[0]!.title).toBe('Achievements');
  });
});

describe('newFieldId', () => {
  it('is f_ plus 8 base36 characters, and a valid id', () => {
    const id = newFieldId();
    expect(id).toMatch(/^f_[0-9a-z]{8}$/);
    expect(newFieldId()).not.toBe(id);
    expect(parseSections([section([field({ id })])])).toMatchObject({ ok: true });
  });
});

const doc: TemplateSection[] = (() => {
  const r = parseSections([
    section(
      [
        field({ id: 'st', type: 'SHORT_TEXT', label: 'Short' }),
        field({ id: 'lt', type: 'LONG_TEXT', label: 'Long', required: true }),
        field({ id: 'nu', type: 'NUMBER', label: 'Number' }),
        field({ id: 'mo', type: 'MONEY', label: 'Money', currency: 'OMR' }),
        field({ id: 'pc', type: 'PERCENT', label: 'Percent' }),
        field({ id: 'dt', type: 'DATE', label: 'Date' }),
        field({ id: 'yn', type: 'YES_NO', label: 'Yes or no' }),
        field({ id: 'ch', type: 'CHOICE', label: 'Choice', options: ['red', 'green'] }),
        field({ id: 'mc', type: 'MULTI_CHOICE', label: 'Many', options: ['a', 'b', 'c'] }),
        field({ id: 'ra', type: 'RATING', label: 'Rating' }),
        field({ id: 'fi', type: 'FILE', label: 'Files' }),
        field({ id: 'ta', type: 'TABLE', label: 'Table', columns: [{ id: 'who', label: 'Who', type: 'text' }, { id: 'qty', label: 'Qty', type: 'number' }] }),
        field({ id: 'au', type: 'AUTO', label: 'Auto', block: 'tasks', required: true }),
      ],
      { id: 'sec' },
    ),
  ]);
  if (!r.ok) throw new Error(r.problem);
  return r.sections;
})();
const refusal = (answers: Record<string, unknown>) => {
  const r = checkAnswers(doc, answers);
  if (r.ok) throw new Error('expected a refusal');
  return r.problem;
};

describe('checkAnswers', () => {
  it('keeps good values of every type', () => {
    const answers = { st: 'Hello', lt: '<p>Done <strong>well</strong></p>', nu: 12.5, mo: 0, pc: 80, dt: '2026-12-31', yn: false, ch: 'red', mc: ['a', 'c'], ra: 5, fi: ['file-1', 'file-2'], ta: [{ who: 'Contoso', qty: 3 }, { who: 'Fabrikam', qty: null }] };
    expect(checkAnswers(doc, answers)).toEqual({ ok: true, clean: answers });
  });
  it('drops unknown ids and answers to automatic fields', () => {
    expect(checkAnswers(doc, { st: 'Hi', ghost: 'x', au: 'typed' })).toEqual({ ok: true, clean: { st: 'Hi' } });
  });
  it('treats null as cleared', () => {
    expect(checkAnswers(doc, { st: null, nu: null })).toEqual({ ok: true, clean: {} });
  });
  it('refuses RATING 6 and the other bad ratings, in words', () => {
    expect(refusal({ ra: 6 })).toBe('“Rating” must be a whole number from 1 to 5.');
    for (const bad of [0, 1.5, '3', -1]) expect(refusal({ ra: bad }), String(bad)).toMatch(/“Rating”/);
  });
  it('refuses numbers that are not numbers', () => {
    expect(refusal({ nu: '12' })).toBe('“Number” must be a number.');
    expect(refusal({ mo: Number.NaN })).toBe('“Money” must be a number.');
    expect(refusal({ pc: Infinity })).toBe('“Percent” must be a number.');
  });
  it('refuses a date that is not a real day', () => {
    expect(refusal({ dt: '2026-02-30' })).toBe('“Date” must be a date written YYYY-MM-DD.');
    expect(refusal({ dt: '31/12/2026' })).toBe('“Date” must be a date written YYYY-MM-DD.');
  });
  it('refuses a yes/no that is not true or false', () => {
    expect(refusal({ yn: 'yes' })).toBe('“Yes or no” must be yes or no.');
  });
  it('refuses an option that is not offered', () => {
    expect(refusal({ ch: 'blue' })).toBe('“Choice” must be one of the options.');
    expect(refusal({ mc: ['a', 'z'] })).toBe('“Many” must use only the options offered.');
    expect(refusal({ mc: 'a' })).toBe('“Many” must use only the options offered.');
    expect(checkAnswers(doc, { mc: ['a', 'a'] })).toEqual({ ok: true, clean: { mc: ['a'] } });
  });
  it('refuses text that is too long', () => {
    expect(refusal({ st: 'x'.repeat(501) })).toBe('“Short” can have at most 500 characters.');
    expect(refusal({ lt: `<p>${'x'.repeat(20001)}</p>` })).toBe('“Long” can have at most 20000 characters.');
    expect(refusal({ st: 5 })).toBe('“Short” must be text.');
  });
  it('cleans formatted text of scripts and links that are not safe', () => {
    const r = checkAnswers(doc, { lt: '<p onclick="x()">Hi <script>alert(1)</script><a href="javascript:x()">link</a> <b>bold</b></p>' });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const html = String(r.clean.lt);
    expect(html).not.toMatch(/script|onclick|javascript/i);
    expect(html).toContain('<strong>bold</strong>');
  });
  it('limits files and tables', () => {
    expect(refusal({ fi: Array.from({ length: 11 }, (_, i) => `f${i}`) })).toBe('“Files” can have at most 10 files.');
    expect(refusal({ fi: [1] })).toBe('“Files” must be a list of attached files.');
    expect(refusal({ ta: Array.from({ length: 101 }, () => ({ who: 'x' })) })).toBe('“Table” can have at most 100 rows.');
    expect(refusal({ ta: [{ who: 'x', qty: 'many' }] })).toBe('“Table” row 1: “Qty” must be a number.');
    expect(refusal({ ta: 'x' })).toBe('“Table” must be a list of rows.');
  });
  it('drops unknown table columns', () => {
    expect(checkAnswers(doc, { ta: [{ who: 'Acme', extra: 1 }] })).toEqual({ ok: true, clean: { ta: [{ who: 'Acme' }] } });
  });
});

describe('missingRequired', () => {
  it('lists the labels of required fields still empty, and ignores AUTO fields', () => {
    expect(missingRequired(doc, {})).toEqual(['Long']);
  });
  it('counts empty strings and empty formatted text as missing', () => {
    for (const lt of ['', '   ', '<p></p>', '<p> </p><p></p>', '<p><br></p>', undefined, null]) expect(missingRequired(doc, { lt }), String(lt)).toEqual(['Long']);
    expect(missingRequired(doc, { lt: '<p>Something</p>' })).toEqual([]);
  });
  it('counts zero, false and chosen values as answered', () => {
    const required: TemplateSection[] = [
      { id: 's', title: 'S', fields: [
        { id: 'a', type: 'NUMBER', label: 'A', required: true },
        { id: 'b', type: 'YES_NO', label: 'B', required: true },
        { id: 'c', type: 'MULTI_CHOICE', label: 'C', required: true, options: ['x', 'y'] },
        { id: 'd', type: 'FILE', label: 'D', required: true },
        { id: 'e', type: 'TABLE', label: 'E', required: true, columns: [{ id: 'k', label: 'K', type: 'text' }] },
        { id: 'f', type: 'CHOICE', label: 'F', required: true, options: ['x', 'y'] },
        { id: 'g', type: 'RATING', label: 'G', required: true },
      ] },
    ];
    expect(missingRequired(required, { a: 0, b: false, c: ['x'], d: ['f1'], e: [{ k: 'v' }], f: 'x', g: 3 })).toEqual([]);
    expect(missingRequired(required, { a: null, c: [], d: [], e: [{ k: '' }], f: '' })).toEqual(['A', 'B', 'C', 'D', 'E', 'F', 'G']);
  });
  it('ignores fields that are not required', () => {
    expect(missingRequired(doc, { lt: '<p>x</p>' })).toEqual([]);
  });
});

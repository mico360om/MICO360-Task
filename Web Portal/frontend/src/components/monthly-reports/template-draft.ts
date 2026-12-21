import { TEMPLATE_LIMITS as L, type AutoBlock, type FieldType, type TemplateColumn, type TemplateField, type TemplateSection } from '../../api/monthly-reports';
import { t } from '../../lib/i18n';
import { goesToOf } from '../../lib/report-sections';

/**
 * The template builder's draft: new ids, new fields and sections, moves, and the same checks the server makes
 * (template-rules.ts parseSections), in the same words, so Save is held back before a request is sent.
 */

const ID = /^[a-z0-9_-]{1,40}$/;
const CURRENCY = /^[A-Z]{3}$/;

/** `<prefix>_` + 8 random base36 characters (always a valid id). */
export function newId(prefix: 'f' | 's' | 'c' | 'r'): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  let s = '';
  for (const b of bytes) s += (b % 36).toString(36);
  return `${prefix}_${s}`;
}

export function newField(type: FieldType): TemplateField {
  const f: TemplateField = { id: newId('f'), type, label: '', required: false };
  if (type === 'CHOICE' || type === 'MULTI_CHOICE') f.options = [''];
  if (type === 'TABLE') f.columns = [{ id: newId('c'), label: '', type: 'text' }];
  if (type === 'MATRIX') {
    f.rows = [{ id: newId('r'), label: '' }];
    f.columns = [{ id: newId('c'), label: '', type: 'rating' }];
  }
  if (type === 'AUTO') f.block = 'tasks';
  if (type === 'MONEY') f.currency = 'OMR';
  return f;
}

export const newSection = (): TemplateSection => ({ id: newId('s'), title: '', fields: [] });

/** A copy with new ids (the section's and its fields'), so no id is used twice. It goes where the first one goes. */
export function copySection(s: TemplateSection): TemplateSection {
  return { ...s, id: newId('s'), goesTo: goesToOf(s), fields: s.fields.map(copyField) };
}
export function copyField(f: TemplateField): TemplateField {
  return { ...f, id: newId('f'), ...(f.options ? { options: [...f.options] } : {}), ...(f.columns ? { columns: f.columns.map((c) => ({ ...c, id: newId('c') })) } : {}), ...(f.rows ? { rows: f.rows.map((r) => ({ ...r, id: newId('r') })) } : {}) };
}

/** The list with item `i` moved by `by` (-1 up, +1 down); unchanged at an end. */
export function move<T>(list: readonly T[], i: number, by: -1 | 1): T[] {
  const j = i + by;
  if (i < 0 || i >= list.length || j < 0 || j >= list.length) return [...list];
  const out = [...list];
  [out[i], out[j]] = [out[j]!, out[i]!];
  return out;
}

/** A field changed to another type: the settings that type has are kept, the others dropped. */
export function retype(f: TemplateField, type: FieldType): TemplateField {
  const base = newField(type);
  // An automatic block is filled in by the system: it is never required.
  const out: TemplateField = { id: f.id, type, label: f.label, required: type === 'AUTO' ? false : f.required, ...(f.help ? { help: f.help } : {}) };
  const numeric = type === 'NUMBER' || type === 'MONEY' || type === 'PERCENT';
  if (numeric && f.target !== undefined) out.target = f.target;
  if (numeric && f.better) out.better = f.better;
  if (type === 'MONEY') out.currency = f.currency ?? base.currency;
  if (type === 'CHOICE' || type === 'MULTI_CHOICE') out.options = f.options?.length ? [...f.options] : base.options;
  // A table has no colour or yes/no columns: they become text.
  if (type === 'TABLE') out.columns = f.columns?.length ? f.columns.map((c) => (c.type === 'number' ? c : { ...c, type: 'text' as const })) : base.columns;
  if (type === 'MATRIX') {
    out.columns = f.columns?.length ? f.columns : base.columns;
    out.rows = f.rows?.length ? f.rows : base.rows;
  }
  if (type === 'AUTO') out.block = f.block ?? (base.block as AutoBlock);
  return out;
}

/** What is sent: text trimmed, empty help dropped. */
export function cleanSections(sections: TemplateSection[]): TemplateSection[] {
  return sections.map((s) => ({
    id: s.id,
    title: s.title.trim(),
    ...(s.goesTo ? { goesTo: s.goesTo } : {}),
    fields: s.fields.map((f) => {
      const out: TemplateField = { ...f, label: f.label.trim() };
      const help = f.help?.trim();
      if (help) out.help = help;
      else delete out.help;
      if (out.options) out.options = out.options.map((o) => o.trim());
      if (out.columns) out.columns = out.columns.map((c: TemplateColumn) => ({ ...c, label: c.label.trim() }));
      if (out.rows) out.rows = out.rows.map((r) => ({ ...r, label: r.label.trim() }));
      if (out.currency === '') delete out.currency;
      return out;
    }),
  }));
}

export interface Problem {
  text: string;
  /** The section and field it is about (the builder scrolls to it). */
  sectionId?: string;
  fieldId?: string;
}

/** The first thing wrong with the template, in the server's words; null when it can be saved. */
export function firstProblem(name: string, raw: TemplateSection[]): Problem | null {
  const n = name.trim();
  if (!n) return { text: t('Give the template a name.') };
  if (n.length > L.name) return { text: t('A template name can have at most {n} characters.', { n: L.name }) };
  const sections = cleanSections(raw);
  if (sections.length === 0) return { text: t('Add at least one section.') };
  if (sections.length > L.sections) return { text: t('A template can have at most {n} sections.', { n: L.sections }) };
  let total = 0;
  for (const s of sections) {
    if (s.fields.length > L.fieldsPerSection) return { text: t('A section can have at most {n} fields.', { n: L.fieldsPerSection }), sectionId: s.id };
    total += s.fields.length;
  }
  if (total > L.fields) return { text: t('A template can have at most {n} fields.', { n: L.fields }) };
  const seen = new Set<string>();
  for (const s of sections) {
    if (!ID.test(s.id) || seen.has(s.id)) return { text: t('Two parts of this template have the same id. Delete one and add it again.'), sectionId: s.id };
    seen.add(s.id);
    if (!s.title) return { text: t('Every section needs a title.'), sectionId: s.id };
    if (s.title.length > L.label) return { text: t('A title can have at most {n} characters.', { n: L.label }), sectionId: s.id };
    for (const f of s.fields) {
      const at = { sectionId: s.id, fieldId: f.id };
      if (!ID.test(f.id) || seen.has(f.id)) return { text: t('Two parts of this template have the same id. Delete one and add it again.'), ...at };
      seen.add(f.id);
      if (!f.label) return { text: t('Every field needs a label.'), ...at };
      if (f.label.length > L.label) return { text: t('A label can have at most {n} characters.', { n: L.label }), ...at };
      const name = `“${f.label}”`;
      if ((f.help ?? '').length > L.help) return { text: t('Help text can have at most {n} characters.', { n: L.help }), ...at };
      if ((f.type === 'NUMBER' || f.type === 'MONEY' || f.type === 'PERCENT') && f.target !== undefined && !Number.isFinite(f.target)) return { text: t('{name} has a target that isn’t a number.', { name }), ...at };
      if (f.type === 'MONEY' && f.currency && !CURRENCY.test(f.currency)) return { text: t('{name} needs a 3-letter currency such as OMR or USD.', { name }), ...at };
      if (f.type === 'CHOICE' || f.type === 'MULTI_CHOICE') {
        const options = f.options ?? [];
        if (options.length > L.options) return { text: t('{name} can have at most {n} options.', { name, n: L.options }), ...at };
        if (options.some((o) => !o)) return { text: t('An option in {name} is empty.', { name }), ...at };
        if (options.some((o) => o.length > L.option)) return { text: t('An option in {name} is longer than {n} characters.', { name, n: L.option }), ...at };
        if (new Set(options).size !== options.length) return { text: t('{name} has the same option twice.', { name }), ...at };
        if (options.length < 2) return { text: t('{name} needs at least 2 options.', { name }), ...at };
      }
      if (f.type === 'TABLE' || f.type === 'MATRIX') {
        const columns = f.columns ?? [];
        if (columns.length < 1) return { text: t('{name} needs at least 1 column.', { name }), ...at };
        if (columns.length > L.columns) return { text: t('{name} can have at most {n} columns.', { name, n: L.columns }), ...at };
        if (columns.some((c) => !c.label)) return { text: t('Every column in {name} needs a label.', { name }), ...at };
      }
      if (f.type === 'MATRIX') {
        const rows = f.rows ?? [];
        if (rows.length < 1) return { text: t('{name} needs at least 1 row.', { name }), ...at };
        if (rows.length > L.matrixRows) return { text: t('{name} can have at most {n} rows.', { name, n: L.matrixRows }), ...at };
        if (rows.some((r) => !r.label)) return { text: t('Every row in {name} needs a label.', { name }), ...at };
      }
      if (f.type === 'AUTO' && !f.block) return { text: t('{name} needs a figures block.', { name }), ...at };
    }
  }
  return null;
}

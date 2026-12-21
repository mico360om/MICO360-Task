/**
 * Monthly reports (design §7): what a report template is made of, and the rules that keep it, and the answers
 * written into it, in shape. Pure functions — nothing here reads a database or the clock.
 *
 * A template is a list of sections; a section is a list of fields; every section and field has an id that is
 * unique across the whole template (that id, not the label, is how answers survive a renamed field).
 */
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { GOES_TO, type GoesTo } from './section-targets';
import { isRichEmpty, parseRichHtml, renderRichHtml, richToPlain } from '../../lib/rich-text';

export const FIELD_TYPES = ['SHORT_TEXT', 'LONG_TEXT', 'NUMBER', 'MONEY', 'PERCENT', 'DATE', 'YES_NO', 'CHOICE', 'MULTI_CHOICE', 'RATING', 'FILE', 'TABLE', 'MATRIX', 'AUTO'] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

/** The figures an AUTO field shows, worked out by the system (never typed). */
export const AUTO_BLOCKS = ['tasks', 'milestones', 'health', 'risks', 'meetings', 'inspections', 'kpis', 'projectKpis', 'training', 'workload'] as const;
export type AutoBlock = (typeof AUTO_BLOCKS)[number];

/**
 * A matrix (owner, 21 Dec 2026): the template names its rows and its columns, and the person writing the report fills in
 * the cells. Each column has one kind of cell: a colour rating, yes or no, a number, or a short text.
 */
export const MATRIX_KINDS = ['rating', 'yesno', 'number', 'text'] as const;
export type MatrixKind = (typeof MATRIX_KINDS)[number];
export const MATRIX_COLOURS = ['GREEN', 'AMBER', 'RED'] as const;
export type MatrixColour = (typeof MATRIX_COLOURS)[number];
export type MatrixCell = MatrixColour | boolean | number | string;

export const LIMITS = {
  sections: 20,
  fieldsPerSection: 40,
  fields: 200,
  label: 200,
  help: 500,
  options: 30,
  option: 100,
  columns: 8,
  rows: 100,
  matrixRows: 20,
  matrixText: 200,
  longText: 20000,
  shortText: 500,
  files: 10,
} as const;

export interface TemplateColumn {
  id: string;
  label: string;
  /** A table's columns are text or number; a matrix's can be any of MATRIX_KINDS. */
  type: MatrixKind;
}
export interface TemplateRow {
  id: string;
  label: string;
}
export interface TemplateField {
  id: string;
  type: FieldType;
  label: string;
  help?: string;
  required: boolean;
  target?: number;
  better?: 'HIGHER' | 'LOWER';
  currency?: string;
  options?: string[];
  columns?: TemplateColumn[];
  /** MATRIX: its rows, named by the template. */
  rows?: TemplateRow[];
  block?: AutoBlock;
}
export interface TemplateSection {
  id: string;
  title: string;
  /** The management report's section it feeds (21 Dec 2026). Left out: the standard sections by their id, else none. */
  goesTo?: GoesTo;
  fields: TemplateField[];
}

const ID = /^[a-z0-9_-]{1,40}$/;
const CURRENCY = /^[A-Z]{3}$/;

const rawSections = z.array(z.object({ id: z.unknown(), title: z.unknown(), goesTo: z.unknown().optional(), fields: z.array(z.record(z.string(), z.unknown())).optional() }));

type Parsed = { ok: true; sections: TemplateSection[] } | { ok: false; problem: string };
const no = (problem: string): { ok: false; problem: string } => ({ ok: false, problem });

/** A template sent by a person (or read back from the database) → the clean one, or the first thing wrong, in words. */
export function parseSections(input: unknown): Parsed {
  const shape = rawSections.safeParse(input);
  if (!Array.isArray(input) || !shape.success) return no('The sections must be a list.');
  const raw = shape.data;
  if (raw.length === 0) return no('Add at least one section.');
  if (raw.length > LIMITS.sections) return no(`A template can have at most ${LIMITS.sections} sections.`);
  let total = 0;
  for (const s of raw) {
    const n = s.fields?.length ?? 0;
    if (n > LIMITS.fieldsPerSection) return no(`A section can have at most ${LIMITS.fieldsPerSection} fields.`);
    total += n;
  }
  if (total > LIMITS.fields) return no(`A template can have at most ${LIMITS.fields} fields.`);

  const seen = new Set<string>();
  const takeId = (id: unknown): { ok: true; id: string } | { ok: false; problem: string } => {
    const text = typeof id === 'string' ? id : String(id ?? '');
    if (typeof id !== 'string' || !ID.test(id)) return no(`The id “${text}” isn’t allowed. Use 1–40 lowercase letters, digits, “-” or “_”.`);
    if (seen.has(id)) return no(`The id “${id}” is used twice. Every section and field needs its own id.`);
    seen.add(id);
    return { ok: true, id };
  };

  const sections: TemplateSection[] = [];
  for (const s of raw) {
    const sid = takeId(s.id);
    if (!sid.ok) return sid;
    const title = typeof s.title === 'string' ? s.title.trim() : '';
    if (!title) return no('Every section needs a title.');
    if (title.length > LIMITS.label) return no(`A title can have at most ${LIMITS.label} characters.`);
    const goesTo = s.goesTo ?? undefined;
    if (goesTo !== undefined && !(GOES_TO as readonly unknown[]).includes(goesTo)) return no(`“${title}” goes to a section the management report doesn’t have.`);
    const fields: TemplateField[] = [];
    for (const f of s.fields ?? []) {
      const one = parseField(f, takeId);
      if (!one.ok) return one;
      fields.push(one.field);
    }
    sections.push({ id: sid.id, title, ...(goesTo !== undefined ? { goesTo: goesTo as GoesTo } : {}), fields });
  }
  return { ok: true, sections };
}

function parseField(f: Record<string, unknown>, takeId: (id: unknown) => { ok: true; id: string } | { ok: false; problem: string }): { ok: true; field: TemplateField } | { ok: false; problem: string } {
  const id = takeId(f.id);
  if (!id.ok) return id;
  const label = typeof f.label === 'string' ? f.label.trim() : '';
  if (!label) return no('Every field needs a label.');
  if (label.length > LIMITS.label) return no(`A label can have at most ${LIMITS.label} characters.`);
  const name = `“${label}”`;
  if (typeof f.type !== 'string' || !(FIELD_TYPES as readonly string[]).includes(f.type)) return no(`${name} has a type this template can’t use.`);
  const type = f.type as FieldType;
  const help = typeof f.help === 'string' ? f.help.trim() : '';
  if (f.help !== undefined && f.help !== null && typeof f.help !== 'string') return no(`Help text must be text.`);
  if (help.length > LIMITS.help) return no(`Help text can have at most ${LIMITS.help} characters.`);
  const out: TemplateField = { id: id.id, type, label, required: f.required === true };
  if (help) out.help = help;

  if (type === 'NUMBER' || type === 'MONEY' || type === 'PERCENT') {
    if (f.target !== undefined && f.target !== null) {
      if (typeof f.target !== 'number' || !Number.isFinite(f.target)) return no(`${name} has a target that isn’t a number.`);
      out.target = f.target;
    }
    if (f.better !== undefined && f.better !== null) {
      if (f.better !== 'HIGHER' && f.better !== 'LOWER') return no(`${name} can only be better when HIGHER or LOWER.`);
      out.better = f.better;
    }
  }
  if (type === 'MONEY' && f.currency !== undefined && f.currency !== null && f.currency !== '') {
    if (typeof f.currency !== 'string' || !CURRENCY.test(f.currency)) return no(`${name} needs a 3-letter currency such as OMR or USD.`);
    out.currency = f.currency;
  }
  if (type === 'CHOICE' || type === 'MULTI_CHOICE') {
    const given = Array.isArray(f.options) ? f.options : [];
    if (given.length > LIMITS.options) return no(`${name} can have at most ${LIMITS.options} options.`);
    const options: string[] = [];
    for (const o of given) {
      const text = typeof o === 'string' ? o.trim() : '';
      if (!text) return no(`An option in ${name} is empty.`);
      if (text.length > LIMITS.option) return no(`An option in ${name} is longer than ${LIMITS.option} characters.`);
      if (options.includes(text)) return no(`${name} has the same option twice.`);
      options.push(text);
    }
    if (options.length < 2) return no(`${name} needs at least 2 options.`);
    out.options = options;
  }
  if (type === 'TABLE' || type === 'MATRIX') {
    const given = Array.isArray(f.columns) ? f.columns : [];
    if (given.length < 1) return no(`${name} needs at least 1 column.`);
    if (given.length > LIMITS.columns) return no(`${name} can have at most ${LIMITS.columns} columns.`);
    const columns: TemplateColumn[] = [];
    for (const c of given as Array<Record<string, unknown>>) {
      const cid = c && typeof c.id === 'string' ? c.id : '';
      if (!ID.test(cid)) return no(`A column id in ${name} isn’t allowed. Use 1–40 lowercase letters, digits, “-” or “_”.`);
      if (columns.some((x) => x.id === cid)) return no(`${name} has the column id “${cid}” twice.`);
      const clabel = typeof c.label === 'string' ? c.label.trim() : '';
      if (!clabel) return no(`Every column in ${name} needs a label.`);
      if (clabel.length > LIMITS.label) return no(`A label can have at most ${LIMITS.label} characters.`);
      if (type === 'TABLE' && c.type !== 'text' && c.type !== 'number') return no(`A column in ${name} must be text or number.`);
      if (!(MATRIX_KINDS as readonly unknown[]).includes(c.type)) return no(`A column in ${name} must be a colour rating, yes or no, number or text.`);
      columns.push({ id: cid, label: clabel, type: c.type as MatrixKind });
    }
    out.columns = columns;
  }
  if (type === 'MATRIX') {
    const given = Array.isArray(f.rows) ? f.rows : [];
    if (given.length < 1) return no(`${name} needs at least 1 row.`);
    if (given.length > LIMITS.matrixRows) return no(`${name} can have at most ${LIMITS.matrixRows} rows.`);
    const rows: TemplateRow[] = [];
    for (const r of given as Array<Record<string, unknown>>) {
      const rid = r && typeof r.id === 'string' ? r.id : '';
      if (!ID.test(rid)) return no(`A row id in ${name} isn’t allowed. Use 1–40 lowercase letters, digits, “-” or “_”.`);
      if (rows.some((x) => x.id === rid)) return no(`${name} has the row id “${rid}” twice.`);
      const rlabel = typeof r.label === 'string' ? r.label.trim() : '';
      if (!rlabel) return no(`Every row in ${name} needs a label.`);
      if (rlabel.length > LIMITS.label) return no(`A label can have at most ${LIMITS.label} characters.`);
      rows.push({ id: rid, label: rlabel });
    }
    out.rows = rows;
  }
  if (type === 'AUTO') {
    if (typeof f.block !== 'string' || !(AUTO_BLOCKS as readonly string[]).includes(f.block)) return no(`${name} needs a figures block.`);
    out.block = f.block as AutoBlock;
  }
  return { ok: true, field: out };
}

/** `f_` + 8 random base36 characters: a new field's id (always a valid one). */
export function newFieldId(): string {
  const bytes = randomBytes(8);
  let s = '';
  for (const b of bytes) s += (b % 36).toString(36);
  return `f_${s}`;
}

interface Words {
  titles: string[];
  labels: string[];
}
const WORDS: Record<'en' | 'ar', Words> = {
  en: {
    titles: ['Achievements', 'Activities', 'Progress', 'Challenges', 'Pending matters', 'KPIs', 'Next month’s plan'],
    labels: ['What was achieved this month', 'What was done this month', 'Progress against the plan', 'Challenges and risks', 'Matters still pending', 'Comments on the KPIs', 'Plan for next month'],
  },
  ar: {
    titles: ['الإنجازات', 'الأنشطة', 'التقدم', 'التحديات', 'الأمور المعلقة', 'مؤشرات الأداء', 'خطة الشهر القادم'],
    labels: ['ما تم إنجازه هذا الشهر', 'ما تم تنفيذه هذا الشهر', 'التقدم مقارنة بالخطة', 'التحديات والمخاطر', 'الأمور التي ما زالت معلقة', 'ملاحظات على مؤشرات الأداء', 'خطة الشهر القادم'],
  },
};
const AUTO_LABELS: Record<'en' | 'ar', [string, string]> = {
  en: ['Key figures', 'Project KPIs'],
  ar: ['الأرقام الرئيسية', 'مؤشرات المشروع'],
};
const SECTION_KEYS = ['achievements', 'activities', 'progress', 'challenges', 'pending', 'kpis', 'next-plan'];

/** The seven standard sections a new template starts with (a fresh copy every time). */
export function defaultSections(lang: 'en' | 'ar'): TemplateSection[] {
  const w = WORDS[lang === 'ar' ? 'ar' : 'en'];
  const auto = AUTO_LABELS[lang === 'ar' ? 'ar' : 'en'];
  return SECTION_KEYS.map((key, i) => {
    const fields: TemplateField[] = [{ id: `f_${key}`, type: 'LONG_TEXT', label: w.labels[i]!, required: i === 0 }];
    if (key === 'kpis') {
      fields.push({ id: 'f_kpis_figures', type: 'AUTO', label: auto[0], required: false, block: 'kpis' });
      fields.push({ id: 'f_kpis_project', type: 'AUTO', label: auto[1], required: false, block: 'projectKpis' });
    }
    return { id: `s_${key}`, title: w.titles[i]!, fields };
  });
}

type Checked = { ok: true; clean: Record<string, unknown> } | { ok: false; problem: string };

function realDate(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = new Date(Date.UTC(y, mo - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d;
}
/** A property the object itself has (never one it inherits, such as “constructor”). */
const own = (o: unknown, key: string): unknown => (o && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, key) ? (o as Record<string, unknown>)[key] : undefined);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/**
 * The answers a person sent → the clean ones (the right shape for each field's type; formatted text cleaned),
 * or the first thing wrong. Ids the template doesn't have are dropped, and so is any answer to an AUTO field.
 * `null` clears an answer.
 */
export function checkAnswers(sections: TemplateSection[], answers: Record<string, unknown>): Checked {
  const clean: Record<string, unknown> = {};
  for (const section of sections) {
    for (const f of section.fields) {
      if (f.type === 'AUTO') continue;
      const v = answers[f.id];
      if (v === undefined || v === null) continue;
      const name = `“${f.label}”`;
      switch (f.type) {
        case 'SHORT_TEXT': {
          if (typeof v !== 'string') return no(`${name} must be text.`);
          const text = v.trim();
          if (text.length > LIMITS.shortText) return no(`${name} can have at most ${LIMITS.shortText} characters.`);
          clean[f.id] = text;
          break;
        }
        case 'LONG_TEXT': {
          if (typeof v !== 'string') return no(`${name} must be text.`);
          const blocks = parseRichHtml(v);
          if (richToPlain(blocks).length > LIMITS.longText) return no(`${name} can have at most ${LIMITS.longText} characters.`);
          clean[f.id] = isRichEmpty(blocks) ? '' : renderRichHtml(blocks);
          break;
        }
        case 'NUMBER':
        case 'MONEY':
        case 'PERCENT':
          if (!isNum(v)) return no(`${name} must be a number.`);
          clean[f.id] = v;
          break;
        case 'DATE':
          if (typeof v !== 'string' || !realDate(v)) return no(`${name} must be a date written YYYY-MM-DD.`);
          clean[f.id] = v;
          break;
        case 'YES_NO':
          if (typeof v !== 'boolean') return no(`${name} must be yes or no.`);
          clean[f.id] = v;
          break;
        case 'CHOICE':
          if (typeof v !== 'string' || !(f.options ?? []).includes(v)) return no(`${name} must be one of the options.`);
          clean[f.id] = v;
          break;
        case 'MULTI_CHOICE': {
          if (!Array.isArray(v) || v.some((o) => typeof o !== 'string' || !(f.options ?? []).includes(o))) return no(`${name} must use only the options offered.`);
          clean[f.id] = [...new Set(v as string[])];
          break;
        }
        case 'RATING':
          if (!isNum(v) || !Number.isInteger(v) || v < 1 || v > 5) return no(`${name} must be a whole number from 1 to 5.`);
          clean[f.id] = v;
          break;
        case 'FILE': {
          if (!Array.isArray(v) || v.some((x) => typeof x !== 'string' || !x || x.length > 191)) return no(`${name} must be a list of attached files.`);
          const ids = [...new Set(v as string[])];
          if (ids.length > LIMITS.files) return no(`${name} can have at most ${LIMITS.files} files.`);
          clean[f.id] = ids;
          break;
        }
        case 'TABLE': {
          if (!Array.isArray(v)) return no(`${name} must be a list of rows.`);
          if (v.length > LIMITS.rows) return no(`${name} can have at most ${LIMITS.rows} rows.`);
          const rows: Array<Record<string, string | number | null>> = [];
          for (const [i, row] of v.entries()) {
            if (!row || typeof row !== 'object' || Array.isArray(row)) return no(`${name} must be a list of rows.`);
            const out: Record<string, string | number | null> = {};
            for (const c of f.columns ?? []) {
              const cell = (row as Record<string, unknown>)[c.id];
              if (cell === undefined) continue;
              if (cell === null) out[c.id] = null;
              else if (c.type === 'number') {
                if (!isNum(cell)) return no(`${name} row ${i + 1}: “${c.label}” must be a number.`);
                out[c.id] = cell;
              } else {
                if (typeof cell !== 'string') return no(`${name} row ${i + 1}: “${c.label}” must be text.`);
                if (cell.length > LIMITS.shortText) return no(`${name} row ${i + 1}: “${c.label}” can have at most ${LIMITS.shortText} characters.`);
                out[c.id] = cell;
              }
            }
            rows.push(out);
          }
          clean[f.id] = rows;
          break;
        }
        case 'MATRIX': {
          if (typeof v !== 'object' || Array.isArray(v)) return no(`${name} must be a matrix.`);
          const out: Record<string, Record<string, MatrixCell>> = {};
          for (const r of f.rows ?? []) {
            const row = own(v, r.id);
            if (row === undefined || row === null) continue;
            if (typeof row !== 'object' || Array.isArray(row)) return no(`${name} must be a matrix.`);
            const cells: Record<string, MatrixCell> = {};
            for (const c of f.columns ?? []) {
              const cell = own(row, c.id);
              if (cell === undefined || cell === null || cell === '') continue;
              const at = `${name}: “${r.label}”, “${c.label}”`;
              if (c.type === 'rating') {
                if (!(MATRIX_COLOURS as readonly unknown[]).includes(cell)) return no(`${at} must be green, amber or red.`);
              } else if (c.type === 'yesno') {
                if (typeof cell !== 'boolean') return no(`${at} must be yes or no.`);
              } else if (c.type === 'number') {
                if (!isNum(cell)) return no(`${at} must be a number.`);
              } else {
                if (typeof cell !== 'string') return no(`${at} must be text.`);
                if (cell.length > LIMITS.matrixText) return no(`${at} can have at most ${LIMITS.matrixText} characters.`);
                if (!cell.trim()) continue;
              }
              cells[c.id] = cell as MatrixCell;
            }
            if (Object.keys(cells).length) out[r.id] = cells;
          }
          clean[f.id] = out;
          break;
        }
      }
    }
  }
  return { ok: true, clean };
}

function filled(f: TemplateField, v: unknown): boolean {
  switch (f.type) {
    case 'AUTO':
      return true;
    case 'SHORT_TEXT':
    case 'DATE':
    case 'CHOICE':
      return typeof v === 'string' && v.trim() !== '';
    case 'LONG_TEXT':
      return typeof v === 'string' && !isRichEmpty(parseRichHtml(v));
    case 'NUMBER':
    case 'MONEY':
    case 'PERCENT':
    case 'RATING':
      return isNum(v);
    case 'YES_NO':
      return typeof v === 'boolean';
    case 'MULTI_CHOICE':
    case 'FILE':
      return Array.isArray(v) && v.length > 0;
    case 'TABLE':
      return Array.isArray(v) && v.some((row) => row && typeof row === 'object' && Object.values(row as Record<string, unknown>).some((c) => (typeof c === 'string' ? c.trim() !== '' : c !== null && c !== undefined)));
    case 'MATRIX':
      // Every row needs an answer in at least one of its columns.
      return !!f.rows?.length && matrixCells(f, v).every((r) => r.cells.some((c) => c !== null));
  }
}

/** A matrix's answer read safely: its rows in the template's order, each cell the kind its column has, or null. */
export function matrixCells(f: Pick<TemplateField, 'rows' | 'columns'>, v: unknown): Array<{ label: string; cells: Array<MatrixCell | null> }> {
  const good = (kind: MatrixKind, x: unknown): MatrixCell | null => {
    if (kind === 'rating') return (MATRIX_COLOURS as readonly unknown[]).includes(x) ? (x as MatrixColour) : null;
    if (kind === 'yesno') return typeof x === 'boolean' ? x : null;
    if (kind === 'number') return isNum(x) ? x : null;
    return typeof x === 'string' && x.trim() ? x.trim() : null;
  };
  return (f.rows ?? []).map((r) => ({ label: r.label, cells: (f.columns ?? []).map((c) => good(c.type, own(own(v, r.id), c.id))) }));
}

/** The labels of the required fields that have no answer yet (AUTO fields are filled in by the system). */
export function missingRequired(sections: TemplateSection[], answers: Record<string, unknown>): string[] {
  return sections.flatMap((s) => s.fields.filter((f) => f.required && f.type !== 'AUTO' && !filled(f, answers[f.id])).map((f) => f.label));
}

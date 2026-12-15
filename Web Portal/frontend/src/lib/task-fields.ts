/**
 * Custom task fields (15 Dec 2026): each project's own extra fields on its tasks ("Site", "Cost", "PO number").
 * These are the rules every part uses — the types, a field's settings, reading a value someone typed (or an
 * import's cell) into its stored form, showing it, the filters, the history line and what a move to another
 * project keeps. Values are stored as text in one form per type: number "1250.5", money "150.000" (its currency's
 * decimals), date "2026-12-15", yes/no "yes" | "no", a dropdown's option text, a link's URL.
 * Shared byte-for-byte by the website and the server (a copy test fails on drift). No imports.
 */

export const TASK_FIELD_TYPES = ['TEXT', 'LONG_TEXT', 'NUMBER', 'MONEY', 'DATE', 'DROPDOWN', 'YES_NO', 'LINK'] as const;
export type TaskFieldType = (typeof TASK_FIELD_TYPES)[number];

export const TASK_FIELD_TYPE_LABELS: Record<TaskFieldType, string> = {
  TEXT: 'Text',
  LONG_TEXT: 'Long text',
  NUMBER: 'Number',
  MONEY: 'Money',
  DATE: 'Date',
  DROPDOWN: 'Dropdown',
  YES_NO: 'Yes/No',
  LINK: 'Link',
};

/** The most fields one project can have (archived ones count). */
export const MAX_PROJECT_FIELDS = 25;
export const FIELD_NAME_MAX = 60;
export const FIELD_HELP_MAX = 200;
export const MAX_DROPDOWN_OPTIONS = 50;
export const FIELD_OPTION_MAX = 80;
export const FIELD_TEXT_MAX = 200;
export const FIELD_LONG_TEXT_MAX = 5000;
export const FIELD_LINK_MAX = 1000;
/** A card shows at most this many fields ("Show on cards"). */
export const MAX_CARD_FIELDS = 2;
export const DEFAULT_CURRENCY = 'OMR';

export interface TaskFieldOption {
  id: string;
  label: string;
}

/** A field as every part reads it. */
export interface TaskFieldDef {
  id: string;
  name: string;
  type: TaskFieldType;
  /** Dropdown: its options in order. */
  options?: TaskFieldOption[] | null;
  /** Money: a three-letter currency code. */
  currency?: string | null;
  required?: boolean;
  helpText?: string | null;
  showOnCard?: boolean;
  clientVisible?: boolean;
  /** Archived: hidden everywhere, its values kept. */
  archived?: boolean;
}

export const FIELD_WORDS = {
  notManager: 'Only admins, Managers and this project’s managers can change its task fields.',
  duplicate: 'This project already has a field with that name.',
  full: `A project can have up to ${MAX_PROJECT_FIELDS} task fields (archived ones count).`,
  required: (name: string) => `Fill in ${name}.`,
} as const;

/** A name as compared: case, accents and spaces aside. */
export function fieldNameKey(name: string): string {
  return String(name ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, '');
}

const oneLine = (v: string) => v.replace(/\s+/g, ' ').trim();

/** Three decimals for the dinars (OMR, KWD, BHD, JOD, TND, LYD, IQD), none for yen and won, two for the rest. */
export function currencyDecimals(code: string | null | undefined): number {
  const c = String(code ?? DEFAULT_CURRENCY).toUpperCase();
  if (['OMR', 'KWD', 'BHD', 'JOD', 'TND', 'LYD', 'IQD'].includes(c)) return 3;
  if (['JPY', 'KRW', 'VND', 'CLP', 'ISK'].includes(c)) return 0;
  return 2;
}

export type FieldCheck = { ok: true; value: string | null } | { ok: false; problem: string };

function plainNumber(raw: unknown): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  const s = String(raw)
    .replace(/[A-Za-z$€£¥₹﷼]/g, '')
    .replace(/[,\s]/g, '')
    .trim();
  if (!/^[-+]?(\d+\.?\d*|\.\d+)$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) && Math.abs(n) < 1e15 ? n : null;
}

/** A number without exponent or trailing zeros ("1250.5"). */
function numberText(n: number): string {
  const fixed = n.toFixed(6);
  return fixed.replace(/\.?0+$/, '') || '0';
}

function dayKey(y: number, m: number, d: number): string | null {
  const at = new Date(Date.UTC(y, m - 1, d));
  if (at.getUTCFullYear() !== y || at.getUTCMonth() !== m - 1 || at.getUTCDate() !== d) return null;
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function readDay(raw: unknown): string | null {
  if (raw instanceof Date) return Number.isNaN(raw.getTime()) ? null : raw.toISOString().slice(0, 10);
  const s = String(raw).trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:T.*)?$/.exec(s);
  if (m) return dayKey(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s);
  if (m) return dayKey(Number(m[3]), Number(m[2]), Number(m[1]));
  return null;
}

/**
 * Read a value someone typed (or a spreadsheet cell) into its stored form: null for nothing, the stored text, or
 * a problem in plain words. Never checks "Required" (the website's form does).
 */
export function parseFieldValue(field: TaskFieldDef, raw: unknown): FieldCheck {
  if (raw === null || raw === undefined) return { ok: true, value: null };
  if (typeof raw === 'string' && raw.trim() === '') return { ok: true, value: null };
  const name = field.name;
  switch (field.type) {
    case 'TEXT': {
      const v = oneLine(String(raw));
      return v.length > FIELD_TEXT_MAX ? { ok: false, problem: `${name} can be up to ${FIELD_TEXT_MAX} characters.` } : { ok: true, value: v };
    }
    case 'LONG_TEXT': {
      const v = String(raw).replace(/\r\n/g, '\n').trim();
      return v.length > FIELD_LONG_TEXT_MAX ? { ok: false, problem: `${name} can be up to ${FIELD_LONG_TEXT_MAX} characters.` } : { ok: true, value: v };
    }
    case 'NUMBER': {
      const n = plainNumber(raw);
      return n === null ? { ok: false, problem: `${name} must be a number.` } : { ok: true, value: numberText(n) };
    }
    case 'MONEY': {
      const n = plainNumber(raw);
      if (n === null) return { ok: false, problem: `${name} must be an amount, like 150.000.` };
      return { ok: true, value: n.toFixed(currencyDecimals(field.currency)) };
    }
    case 'DATE': {
      const d = readDay(raw);
      return d ? { ok: true, value: d } : { ok: false, problem: `${name} must be a date, like 15/12/2026.` };
    }
    case 'DROPDOWN': {
      const key = fieldNameKey(String(raw));
      const hit = (field.options ?? []).find((o) => fieldNameKey(o.label) === key);
      if (hit) return { ok: true, value: hit.label };
      const list = (field.options ?? []).map((o) => o.label);
      return { ok: false, problem: `${name} must be one of: ${list.slice(0, 8).join(', ')}${list.length > 8 ? '…' : ''}.` };
    }
    case 'YES_NO': {
      if (raw === true) return { ok: true, value: 'yes' };
      if (raw === false) return { ok: true, value: 'no' };
      const v = String(raw).trim().toLowerCase();
      if (['yes', 'y', 'true', '1'].includes(v)) return { ok: true, value: 'yes' };
      if (['no', 'n', 'false', '0'].includes(v)) return { ok: true, value: 'no' };
      return { ok: false, problem: `${name} must be Yes or No.` };
    }
    case 'LINK': {
      let v = String(raw).trim();
      if (!/^[a-z][a-z0-9+.-]*:/i.test(v) && /^[\w-]+(\.[\w-]+)+([/?#].*)?$/.test(v)) v = `https://${v}`;
      let good = false;
      try {
        const u = new URL(v);
        good = (u.protocol === 'http:' || u.protocol === 'https:') && Boolean(u.hostname) && !/\s/.test(v);
      } catch {
        good = false;
      }
      if (!good) return { ok: false, problem: `${name} must be a web link, like https://contoso.com.` };
      return v.length > FIELD_LINK_MAX ? { ok: false, problem: `${name} can be up to ${FIELD_LINK_MAX} characters.` } : { ok: true, value: v };
    }
    default:
      return { ok: false, problem: `${name} can’t be filled in.` };
  }
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function groupThousands(text: string): string {
  const [whole, frac] = text.split('.');
  const sign = whole!.startsWith('-') ? '-' : '';
  const digits = whole!.replace('-', '').replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${sign}${digits}${frac !== undefined ? `.${frac}` : ''}`;
}

/** A stored value as people read it: "150.000 OMR", "1,250.5", "15 Dec 2026", "Yes". Empty for none. */
export function formatFieldValue(field: TaskFieldDef, value: string | null | undefined): string {
  if (value === null || value === undefined || value === '') return '';
  switch (field.type) {
    case 'NUMBER':
      return groupThousands(value);
    case 'MONEY':
      return `${groupThousands(value)} ${(field.currency ?? DEFAULT_CURRENCY).toUpperCase()}`;
    case 'DATE': {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
      return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : value;
    }
    case 'YES_NO':
      return value === 'yes' ? 'Yes' : value === 'no' ? 'No' : value;
    default:
      return value;
  }
}

/** A number or money value as a number (sorting, ranges); null for other types or none. */
export function fieldNumber(field: TaskFieldDef, value: string | null | undefined): number | null {
  if (field.type !== 'NUMBER' && field.type !== 'MONEY') return null;
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** The history line: "changed Cost from 120.000 OMR to 150.000 OMR", "set Site to Rig 3", "cleared PO number". */
export function fieldChangeText(field: TaskFieldDef, before: string | null, after: string | null): string {
  if (after === null) return `cleared ${field.name}`;
  if (field.type === 'LONG_TEXT') return before === null ? `filled in ${field.name}` : `changed ${field.name}`;
  if (before === null) return `set ${field.name} to ${formatFieldValue(field, after)}`;
  return `changed ${field.name} from ${formatFieldValue(field, before)} to ${formatFieldValue(field, after)}`;
}

let optionSeq = 0;
const newOptionId = () => `o${Date.now().toString(36)}${(optionSeq++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export interface FieldDefinitionInput {
  name?: string | null;
  type?: string | null;
  options?: { id?: string | null; label?: string | null }[] | null;
  currency?: string | null;
  helpText?: string | null;
}

/** Check and clean a field's name, type and type settings (the routes add the ticks). */
export function checkFieldDefinition(
  input: FieldDefinitionInput,
): { ok: true; field: { name: string; type: TaskFieldType; options: TaskFieldOption[] | null; currency: string | null; helpText: string | null } } | { ok: false; problem: string } {
  const name = oneLine(String(input.name ?? ''));
  if (!name) return { ok: false, problem: 'Give the field a name.' };
  if (name.length > FIELD_NAME_MAX) return { ok: false, problem: `A field’s name can be up to ${FIELD_NAME_MAX} characters.` };
  const type = input.type as TaskFieldType;
  if (!TASK_FIELD_TYPES.includes(type)) return { ok: false, problem: 'Pick the kind of field.' };
  const helpText = input.helpText ? oneLine(String(input.helpText)) || null : null;
  if (helpText && helpText.length > FIELD_HELP_MAX) return { ok: false, problem: `Help text can be up to ${FIELD_HELP_MAX} characters.` };
  let currency: string | null = null;
  if (type === 'MONEY') {
    currency = String(input.currency ?? DEFAULT_CURRENCY).trim().toUpperCase() || DEFAULT_CURRENCY;
    if (!/^[A-Z]{3}$/.test(currency)) return { ok: false, problem: 'The currency is a three-letter code, like OMR or USD.' };
  }
  let options: TaskFieldOption[] | null = null;
  if (type === 'DROPDOWN') {
    const list = (input.options ?? []).map((o) => ({ id: o.id ? String(o.id).slice(0, 40) : '', label: oneLine(String(o.label ?? '')) })).filter((o) => o.label);
    if (list.length === 0) return { ok: false, problem: 'Add at least one option.' };
    if (list.length > MAX_DROPDOWN_OPTIONS) return { ok: false, problem: `A dropdown can have up to ${MAX_DROPDOWN_OPTIONS} options.` };
    if (list.some((o) => o.label.length > FIELD_OPTION_MAX)) return { ok: false, problem: `An option can be up to ${FIELD_OPTION_MAX} characters.` };
    const keys = list.map((o) => fieldNameKey(o.label));
    if (new Set(keys).size !== keys.length) return { ok: false, problem: 'Two options have the same name.' };
    const ids = new Set<string>();
    options = list.map((o) => {
      const id = o.id && !ids.has(o.id) ? o.id : newOptionId();
      ids.add(id);
      return { id, label: o.label };
    });
  }
  return { ok: true, field: { name, type, options, currency, helpText } };
}

/**
 * A task's values in another project: kept where that project has a live field of the same name (case and spaces
 * aside) and type — a dropdown's value must be one of its options; the rest are dropped (by field name).
 */
export function fieldTransferPlan(
  from: TaskFieldDef[],
  to: TaskFieldDef[],
  values: Record<string, string>,
): { keep: { fromId: string; toId: string; value: string }[]; drop: string[] } {
  const keep: { fromId: string; toId: string; value: string }[] = [];
  const drop: string[] = [];
  for (const field of from) {
    const value = values[field.id];
    if (value === undefined || value === null || value === '') continue;
    const target = to.find((t) => !t.archived && t.type === field.type && fieldNameKey(t.name) === fieldNameKey(field.name));
    const parsed = target ? parseFieldValue(target, value) : null;
    if (target && parsed?.ok && parsed.value !== null) keep.push({ fromId: field.id, toId: target.id, value: parsed.value });
    else drop.push(field.name);
  }
  return { keep, drop };
}

/** A list filter on one field. */
export type FieldFilter =
  | { kind: 'text'; contains: string }
  /** Number, money (as numbers) or dates (as days); either end may be left open. */
  | { kind: 'range'; from?: string | null; to?: string | null }
  /** Dropdown options or yes/no: any of these. */
  | { kind: 'pick'; values: string[] };

/** Whether a task's value passes one field filter (no value never does). */
export function fieldMatchesFilter(field: TaskFieldDef, value: string | null | undefined, filter: FieldFilter): boolean {
  if (value === null || value === undefined || value === '') return false;
  if (filter.kind === 'text') {
    const want = filter.contains.trim().toLowerCase();
    return !want || value.toLowerCase().includes(want);
  }
  if (filter.kind === 'pick') return filter.values.length === 0 || filter.values.includes(value);
  if (field.type === 'DATE') {
    if (filter.from && value < filter.from) return false;
    if (filter.to && value > filter.to) return false;
    return true;
  }
  const n = Number(value);
  if (!Number.isFinite(n)) return false;
  const from = filter.from ? plainNumber(filter.from) : null;
  const to = filter.to ? plainNumber(filter.to) : null;
  if (from !== null && n < from) return false;
  if (to !== null && n > to) return false;
  return true;
}

import { ConflictError } from '../../lib/http-errors';
import { dueDayKey } from '../../lib/due-date';
import type { MergeClash } from './merge-set';

/**
 * Offline app, clashes (design §6; owner answer 3): a change made offline sends `base` — the value of each
 * field it changes as the person saw it. A field someone else changed meanwhile (stored ≠ base) is a clash
 * the person decides (Keep mine / Keep theirs); every other field goes through without asking.
 */
export interface Clash {
  field: string;
  /** What this change wanted (as the API sends values: a date as ISO text). */
  mine: unknown;
  /** What is stored now. */
  theirs: unknown;
  /** Who changed it last, and when (null when the history doesn't say). */
  changedBy: { id: string; name: string } | null;
  changedAt: string | null;
}

/**
 * How a field is compared: `day` a calendar day (due dates), `minute` a time to the minute, `html` rich text
 * (trimmed; empty = none), `json` an object whatever its key order (a repeat rule). Anything else as is.
 */
export type FieldKind = 'day' | 'minute' | 'html' | 'json';

export interface SplitOptions {
  kinds?: Record<string, FieldKind>;
  /** The company time zone (a `day` field sent as a time is read on its company day). */
  timeZone?: string;
}

const PLAIN_MESSAGE = 'Someone else changed this meanwhile. Choose which to keep.';

/** 409 EDIT_CONFLICT: the fields that clashed, and the fields of the same change that were saved. */
export class EditConflictError<C extends Clash | MergeClash = Clash> extends ConflictError {
  /** Field clashes; for assignee and tag merges, one per person / tag (MergeClash). */
  readonly clashes: C[];
  readonly applied: string[];
  constructor(clashes: C[], applied: string[]) {
    super(PLAIN_MESSAGE, 'EDIT_CONFLICT');
    this.clashes = clashes;
    this.applied = applied;
  }
}

/** A value as the API serialises it: a Date as ISO text, undefined as null. */
export function serialised(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  return value === undefined ? null : value;
}

const asDate = (v: unknown): Date | null => {
  if (v === null || v === undefined || v === '') return null;
  const d = v instanceof Date ? v : new Date(v as string | number);
  return Number.isNaN(d.getTime()) ? null : d;
};

/** Keys sorted, null/undefined members left out: `{ a: 1, b: null }` and `{ a: 1 }` read alike. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) {
      const v = (value as Record<string, unknown>)[key];
      if (v !== null && v !== undefined) out[key] = canonical(v);
    }
    return out;
  }
  return value;
}

/** The text a value is compared by. */
function comparable(value: unknown, kind: FieldKind | undefined, timeZone: string): string {
  switch (kind) {
    case 'day': {
      if (value === null || value === undefined || value === '') return 'null';
      return String(dueDayKey(value as string | Date, timeZone));
    }
    case 'minute': {
      const d = asDate(value);
      return d ? d.toISOString().slice(0, 16) : 'null';
    }
    case 'html': {
      const t = value === null || value === undefined ? '' : String(value).trim();
      return t;
    }
    case 'json':
      return JSON.stringify(canonical(value ?? null));
    default:
      return JSON.stringify(canonical(serialised(value)));
  }
}

/**
 * Splits a change into the fields to save and the clashes. A field is checked only when the change sent its
 * base value: it clashes when the stored value is no longer that base AND is not already what this change wants.
 */
export function splitClashes(
  current: Record<string, unknown>,
  base: Record<string, unknown>,
  patch: Record<string, unknown>,
  opts: SplitOptions = {},
): { apply: Record<string, unknown>; clashes: Clash[] } {
  const kinds = opts.kinds ?? {};
  const tz = opts.timeZone ?? 'UTC';
  const apply: Record<string, unknown> = {};
  const clashes: Clash[] = [];
  for (const [field, mine] of Object.entries(patch)) {
    if (mine === undefined) continue;
    if (!Object.prototype.hasOwnProperty.call(base, field)) {
      apply[field] = mine;
      continue;
    }
    const kind = kinds[field];
    const stored = comparable(current[field], kind, tz);
    const changedMeanwhile = stored !== comparable(base[field], kind, tz);
    if (changedMeanwhile && stored !== comparable(mine, kind, tz)) {
      clashes.push({ field, mine: serialised(mine), theirs: serialised(current[field]), changedBy: null, changedAt: null });
    } else {
      apply[field] = mine;
    }
  }
  return { apply, clashes };
}

/** Fills in the names of the people a clash says changed it (their id is already there). */
export async function nameClashes(clashes: Clash[], namesOf?: (ids: string[]) => Promise<Map<string, string>>): Promise<Clash[]> {
  const ids = [...new Set(clashes.map((c) => c.changedBy?.id).filter((x): x is string => !!x))];
  if (!ids.length) return clashes;
  const names = namesOf ? await namesOf(ids).catch(() => new Map<string, string>()) : new Map<string, string>();
  for (const c of clashes) {
    if (c.changedBy) c.changedBy = { id: c.changedBy.id, name: names.get(c.changedBy.id) || c.changedBy.name || 'Someone' };
  }
  return clashes;
}

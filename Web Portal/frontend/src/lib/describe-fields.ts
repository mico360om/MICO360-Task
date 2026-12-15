import { parseFieldValue, type TaskFieldDef } from './task-fields';

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Custom task fields (15 Dec 2026): the values a plain-English note clearly states for the project's live fields —
 * only "Name: value" or "Name = value", the value up to the end of its line, a ";", a full stop and space, or the
 * next field named that way. Each value is checked as the form checks it (a dropdown must be one of its options,
 * an amount a number…); anything else is left empty. Never guessed: the AI isn't asked for these.
 */
export function fieldsStatedIn(text: string, fields: TaskFieldDef[]): Record<string, string> {
  const live = fields.filter((f) => !f.archived && f.name.trim());
  // Where each "Name:" starts (its name) and where its value starts, for every live field.
  const found: { field: TaskFieldDef; at: number; from: number }[] = [];
  for (const field of live) {
    const re = new RegExp(`(^|[^\\p{L}\\p{N}])(${escape(field.name.trim()).replace(/\s+/g, '\\s+')})\\s*[:=]\\s*`, 'giu');
    const m = re.exec(text);
    if (m) found.push({ field, at: m.index + m[1]!.length, from: m.index + m[0].length });
  }
  const out: Record<string, string> = {};
  for (const hit of found) {
    // The value ends at the next field named with a separator (and the comma or space before it).
    const next = Math.min(...found.filter((o) => o.at > hit.from).map((o) => o.at), text.length);
    let value = text.slice(hit.from, next);
    const stop = value.search(/[\n;]|\.(\s|$)/);
    if (stop >= 0) value = value.slice(0, stop);
    value = value.replace(/[\s,.]+$/, '').trim();
    if (!value) continue;
    const parsed = parseFieldValue(hit.field, value);
    if (parsed.ok && parsed.value !== null) out[hit.field.id] = parsed.value;
  }
  return out;
}

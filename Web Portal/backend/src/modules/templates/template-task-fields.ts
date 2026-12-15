import { checkFieldDefinition, fieldNameKey, MAX_CARD_FIELDS, MAX_PROJECT_FIELDS, type TaskFieldOption, type TaskFieldType } from '../tasks/task-fields';

/** Custom task fields (15 Dec 2026): a task field as a project template keeps it (a project made from it starts with these). */
export interface TemplateTaskField {
  name: string;
  type: TaskFieldType;
  options: TaskFieldOption[] | null;
  currency: string | null;
  required: boolean;
  helpText: string | null;
  showOnCard: boolean;
  clientVisible: boolean;
}

/**
 * A template's task fields as stored (JSON), read defensively: each one checked as a new field would be; a broken
 * entry or a name used twice is left out, at most MAX_PROJECT_FIELDS of them and MAX_CARD_FIELDS on cards.
 */
export function templateTaskFields(value: unknown): TemplateTaskField[] {
  if (!Array.isArray(value)) return [];
  const out: TemplateTaskField[] = [];
  const names = new Set<string>();
  let onCards = 0;
  for (const raw of value) {
    if (out.length >= MAX_PROJECT_FIELDS) break;
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Record<string, unknown>;
    const checked = checkFieldDefinition({
      name: typeof r.name === 'string' ? r.name : null,
      type: typeof r.type === 'string' ? r.type : null,
      options: Array.isArray(r.options) ? (r.options as { id?: string; label?: string }[]).filter((o) => o && typeof o === 'object') : null,
      currency: typeof r.currency === 'string' ? r.currency : null,
      helpText: typeof r.helpText === 'string' ? r.helpText : null,
    });
    if (!checked.ok) continue;
    const key = fieldNameKey(checked.field.name);
    if (names.has(key)) continue;
    names.add(key);
    const showOnCard = r.showOnCard === true && onCards < MAX_CARD_FIELDS;
    if (showOnCard) onCards += 1;
    out.push({ ...checked.field, required: r.required === true, showOnCard, clientVisible: r.clientVisible === true });
  }
  return out;
}

import type { FieldType, TemplateField } from '../api/monthly-reports';

/** Fields that need the whole width whatever is beside them. */
const WIDE_FIELDS: ReadonlySet<FieldType> = new Set<FieldType>(['TABLE', 'MATRIX', 'AUTO']);

/**
 * How a report's section sits in two columns, in the order it was written: which fields take the whole row. The wide
 * kinds always do, and so does a field left without a neighbour, so no half of a row stays empty. The report and
 * the template's preview share this, so the preview is what the writers get.
 */
export function wholeRow(fields: readonly Pick<TemplateField, 'type'>[]): boolean[] {
  const out: boolean[] = [];
  for (let i = 0; i < fields.length; i++) {
    const next = fields[i + 1];
    if (!WIDE_FIELDS.has(fields[i]!.type) && next && !WIDE_FIELDS.has(next.type)) {
      out.push(false, false);
      i++;
    } else out.push(true);
  }
  return out;
}

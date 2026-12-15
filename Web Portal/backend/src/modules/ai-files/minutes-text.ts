import { noteText } from '../../lib/rich-text';
import type { MinutesData } from '../meetings/minutes';

/**
 * AI lane D (16 Dec 2026): the words of a meeting's minutes as one plain text — what "Also include the translation"
 * translates and the minutes PDF looks up again (the same text: the same cache row). The Final MOM when the copy has
 * one, then the notes and the action items; names, dates and attendance stay in the PDF's own part.
 */
export function minutesPlainText(data: Pick<MinutesData, 'meeting' | 'notes' | 'actionItems' | 'final'>): string {
  const out: string[] = [data.meeting.title];
  const final = data.final?.content;
  if (final) {
    if (final.summary) out.push('', 'Summary', final.summary);
    for (const d of final.discussion) out.push('', d.topic, d.text);
    if (final.decisions.length) out.push('', 'Decisions', ...final.decisions.map((d, i) => `${i + 1}. ${d}`));
    if (final.risks.length) out.push('', 'Risks & open issues', ...final.risks.map((r) => `- ${r}`));
    if (final.nextSteps.length) out.push('', 'Next steps', ...final.nextSteps.map((n) => `- ${n}`));
  } else if (data.meeting.description?.trim()) {
    out.push('', 'Summary', data.meeting.description.trim());
  }
  const items = data.actionItems ?? [];
  if (items.length) out.push('', 'Action items', ...items.map((i) => `- ${i.description}`));
  const notes = data.notes.filter((n) => !n.trackedAsActionItem);
  if (notes.length) {
    out.push('', 'Notes');
    for (const n of notes) out.push(`- ${n.typeLabel}: ${noteText({ body: n.body, bodyFormat: n.format ?? 'PLAIN' }).trim()}`);
  }
  return out.join('\n').trim();
}

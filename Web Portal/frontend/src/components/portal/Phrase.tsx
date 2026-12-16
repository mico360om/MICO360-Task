import type { ReactNode } from 'react';
import { fill } from '../i18n/fill';

/**
 * Arabic version, stage G (Dec 2026): a whole translated sentence with elements inside it (a name in <bdi>, a
 * date in bold). Pass the sentence as t() gave it WITHOUT those values — t() leaves an unknown `{name}` as written —
 * and the parts to put there: `<Phrase text={t('{title} goes back to In progress.')} parts={{ title: <bdi>…</bdi> }} />`.
 * Arabic word order differs, so a sentence is never glued from pieces.
 */
export function Phrase({ text, parts }: { text: string; parts: Record<string, ReactNode> }) {
  return <>{fill(text, parts)}</>;
}

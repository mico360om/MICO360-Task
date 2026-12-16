import { Fragment, type ReactNode } from 'react';

/**
 * Arabic version (Dec 2026): one translated sentence with parts drawn in its places — a name in <bdi>, a button.
 * `richSentence(t('Username taken by {who}'), { who: <bdi>{name}</bdi> })`. The sentence stays whole, so Arabic
 * can put each part where its word order needs it. A `{name}` with no part is left as written.
 */
export function richSentence(text: string, parts: Record<string, ReactNode>): ReactNode {
  return text.split(/(\{\w+\})/).map((piece, i) => {
    const m = /^\{(\w+)\}$/.exec(piece);
    return <Fragment key={i}>{m && Object.prototype.hasOwnProperty.call(parts, m[1]!) ? parts[m[1]!] : piece}</Fragment>;
  });
}

import { Fragment, type ReactNode } from 'react';

/**
 * Arabic version (Dec 2026): one translated sentence with pieces of page in it (a link, a bold word, a value) —
 * `fillParts(t('Open {link} and sign in.'), { link: <a …>Meta</a> })`. The whole sentence stays one t() so its word
 * order can change; each {name} is replaced by its piece.
 */
export function fillParts(text: string, parts: Record<string, ReactNode>): ReactNode[] {
  return text.split(/(\{\w+\})/).map((piece, i) => {
    const m = /^\{(\w+)\}$/.exec(piece);
    return <Fragment key={i}>{m && m[1]! in parts ? parts[m[1]!] : piece}</Fragment>;
  });
}

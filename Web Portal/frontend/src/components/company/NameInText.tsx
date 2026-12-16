import type { ReactNode } from 'react';

/**
 * A translated sentence with someone's typed name in it (`t('No one in {name} yet.')`): the name sits where the
 * language puts it, in a <bdi> so an English name keeps its own direction inside an Arabic sentence.
 */
export function NameInText({ text, name, slot = 'name', className }: { text: string; name: ReactNode; slot?: string; className?: string }) {
  const [before = '', after = ''] = text.split(`{${slot}}`);
  return (
    <>
      {before}
      <bdi className={className}>{name}</bdi>
      {after}
    </>
  );
}

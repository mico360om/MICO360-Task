import { Fragment, type ReactNode } from 'react';

/**
 * Arabic version (Dec 2026): a translated sentence with markup in its {slots} — `fill(t('{name} on {key}'), { name:
 * <b>…</b>, key: <TaskKey …/> })`. The sentence stays whole (Arabic puts its words in its own order); each slot's
 * element goes where the language puts it. A slot that isn't given stays as written.
 */
export function fill(sentence: string, slots: Record<string, ReactNode>): ReactNode {
  return sentence.split(/(\{\w+\})/).map((part, i) => {
    const name = /^\{(\w+)\}$/.exec(part)?.[1];
    return <Fragment key={i}>{name !== undefined && name in slots ? slots[name] : part}</Fragment>;
  });
}

/** The same as `fill` (the task panel's name for it). */
export const tParts = fill;

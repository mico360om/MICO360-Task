/**
 * Offline app (design §6): assignees and tags changed offline merge person by person / tag by tag. The change
 * sends what it added, what it removed, and `base` — the set as the person saw it. It clashes on an id only when
 * somebody changed that same id the other way meanwhile; everything else goes through.
 */
export interface MergeClash {
  id: string;
  /** What this change wanted for the id. */
  mine: 'add' | 'remove';
  /** What someone else did to it meanwhile. */
  theirs: 'add' | 'remove';
  /** Who did it, and when (null when the history is not at hand). */
  changedBy: { id: string; name: string } | null;
  changedAt: string | null;
}

export function mergeSet(
  current: string[],
  base: string[],
  add: string[],
  remove: string[],
): { next: string[]; clashes: Pick<MergeClash, 'id' | 'mine' | 'theirs'>[] } {
  const now = new Set(current);
  const was = new Set(base);
  const clashes: Pick<MergeClash, 'id' | 'mine' | 'theirs'>[] = [];
  const next = new Set(now);
  for (const id of new Set(add)) {
    if (was.has(id) && !now.has(id)) clashes.push({ id, mine: 'add', theirs: 'remove' });
    else next.add(id);
  }
  for (const id of new Set(remove)) {
    if (!was.has(id) && now.has(id)) clashes.push({ id, mine: 'remove', theirs: 'add' });
    else next.delete(id);
  }
  return { next: [...next], clashes };
}

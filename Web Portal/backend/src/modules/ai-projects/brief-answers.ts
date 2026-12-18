/**
 * Speed (Dec 2026): smaller answers for the project page's AI cards.
 *
 * Early warnings named every task of the project (a big project: 1,000+ keys and titles, 100 KB) though the card only
 * names the tasks its warnings and their actions point to — so only those are sent.
 */
export function referencedTaskRefs(
  warnings: readonly { taskIds?: readonly string[]; actions?: readonly object[] }[],
  tasks: readonly { id: string; key: string; title: string }[],
): Record<string, { key: string; title: string }> {
  const wanted = new Set<string>();
  for (const w of warnings) {
    for (const id of w.taskIds ?? []) wanted.add(id);
    for (const a of w.actions ?? []) for (const id of (a as { taskIds?: readonly string[] }).taskIds ?? []) wanted.add(id);
  }
  return Object.fromEntries(tasks.filter((t) => wanted.has(t.id)).map((t) => [t.id, { key: t.key, title: t.title }]));
}

/**
 * Workload suggestions: the tasks nobody has room for can run to hundreds — with `first`, only the first ones are sent
 * (the card names those, then "Show all"); `noRoomTotal` always says how many there are.
 */
export function workloadFirst<B extends { noRoom: unknown[] }>(balance: B, first: number | null): B & { noRoomTotal: number } {
  return { ...balance, noRoom: first ? balance.noRoom.slice(0, first) : balance.noRoom, noRoomTotal: balance.noRoom.length };
}

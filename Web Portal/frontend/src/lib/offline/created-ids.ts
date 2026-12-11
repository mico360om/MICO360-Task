import { useEffect, useState } from 'react';

/**
 * Offline app: a task made offline is shown (and can be opened) under its client id until the server answers. Once
 * it is sent, its real id is noted here so a page still holding the client id — an open task panel, its address —
 * moves to the real one instead of showing "not found".
 */
const known = new Map<string, string>();
const listeners = new Set<(clientId: string, realId: string) => void>();

export function noteCreatedId(clientId: string, realId: string): void {
  if (!clientId || !realId || clientId === realId) return;
  known.set(clientId, realId);
  for (const fn of listeners) {
    try {
      fn(clientId, realId);
    } catch {
      // One listener's trouble never stops the others.
    }
  }
}

/** The real id of something made offline, or the id itself. */
export function realIdOf(id: string): string {
  return known.get(id) ?? id;
}

export function onCreatedId(fn: (clientId: string, realId: string) => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** `id`, or the real id once what was made offline under it has been sent. */
export function useRealId(id: string): string {
  const [real, setReal] = useState(() => realIdOf(id));
  useEffect(() => {
    setReal(realIdOf(id));
    return onCreatedId((clientId, realId) => {
      if (clientId === id) setReal(realId);
    });
  }, [id]);
  return real;
}

/** Tests only. */
export function forgetCreatedIds(): void {
  known.clear();
}

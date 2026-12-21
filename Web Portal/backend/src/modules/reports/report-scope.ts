import type { ActivityCount, ActivityCountScope, ReportDataSource, ReportScope, ReportTask, ReportUser } from './report-service';

/**
 * Speed (Dec 2026, audit fix 5): the Reports page asks for seven reports at once (and the Dashboard for two), each of
 * which read every task. They now share one read per scope (the viewer's projects, the project, the person, the
 * period) for a short while — `ttlMs`, 30 s on the server. Calls arriving together share the same read; a failed read
 * is never kept. The scope already carries the viewer's access (their projects), so one viewer's read never answers
 * another's wider or narrower question.
 */
export function cachedReportData(source: ReportDataSource, opts: { ttlMs: number; now?: () => number; max?: number }): ReportDataSource & { clear(): void } {
  const now = opts.now ?? (() => Date.now());
  const max = opts.max ?? 32;
  const tasks = new Map<string, { at: number; read: Promise<ReportTask[]> }>();
  const activity = new Map<string, { at: number; read: Promise<ActivityCount[]> }>();
  /** The kept read for a scope, else a new one (kept for `ttlMs`; a failed one never). */
  function shared<T>(reads: Map<string, { at: number; read: Promise<T> }>, key: string, load: () => Promise<T>): Promise<T> {
    const at = now();
    for (const [k, v] of reads) if (at - v.at >= opts.ttlMs) reads.delete(k);
    const kept = reads.get(key);
    if (kept) return kept.read;
    const read = load();
    reads.set(key, { at, read });
    read.catch(() => {
      if (reads.get(key)?.read === read) reads.delete(key);
    });
    // The oldest reads go first when many scopes were asked in the window.
    while (reads.size > max) reads.delete(reads.keys().next().value as string);
    return read;
  }
  const getActivity = source.getActivity?.bind(source);
  let users: { at: number; read: Promise<ReportUser[]> } | null = null;
  const keyOf = (scope?: ReportScope): string =>
    JSON.stringify({
      projectIds: scope?.projectIds ? [...scope.projectIds].sort() : null,
      projectId: scope?.projectId ?? null,
      userId: scope?.userId ?? null,
      createdBefore: scope?.createdBefore?.getTime() ?? null,
      doneSince: scope?.doneSince?.getTime() ?? null,
    });
  return {
    /** Forget every kept read (the server calls it after any change it saved). */
    clear() {
      tasks.clear();
      activity.clear();
      users = null;
    },
    getTasks(scope) {
      return shared(tasks, keyOf(scope), () => source.getTasks(scope));
    },
    ...(getActivity
      ? {
          getActivity: (scope: ActivityCountScope) =>
            shared(
              activity,
              JSON.stringify({ projectIds: scope.projectIds ? [...scope.projectIds].sort() : null, userId: scope.userId ?? null, from: scope.from?.getTime() ?? null, before: scope.before?.getTime() ?? null }),
              () => getActivity(scope),
            ),
        }
      : {}),
    getUsers() {
      const at = now();
      if (users && at - users.at < opts.ttlMs) return users.read;
      const read = source.getUsers();
      const entry = { at, read };
      users = entry;
      read.catch(() => {
        if (users === entry) users = null;
      });
      return read;
    },
  };
}

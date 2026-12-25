import type { ApiClient } from '../lib/api-client';

/** nightly / weekly / monthly / hourly: kept by the chosen counts; manual: made with Back up now; safety: made just before a restore. */
export type BackupKind = 'nightly' | 'weekly' | 'monthly' | 'hourly' | 'manual' | 'safety';
export type BackupTrigger = 'NIGHTLY' | 'MANUAL' | 'SAFETY';
/** OK: every table and file matches; DAMAGED: it can't be restored; KEY: locked with a different backup key. */
export type CopyCheckStatus = 'OK' | 'DAMAGED' | 'KEY';

export interface BackupCopy {
  id: string;
  fileName: string;
  createdAt: string;
  sizeBytes: number;
  kind: BackupKind;
  trigger: BackupTrigger;
  encrypted: boolean;
  /** The Google Drive copy: null when Drive wasn't connected for it. */
  drive: 'UPLOADED' | 'FAILED' | 'SKIPPED' | null;
  driveError: string | null;
  /** When the copy was last read back against its checksums and how it went; null: never checked. */
  check?: { at: string; status: CopyCheckStatus; error: string | null } | null;
  /** It is being checked right now. */
  checking?: boolean;
}

export type BackupFrequency = 'hourly' | '6h' | '12h' | 'daily' | 'weekly' | 'monthly';

/** Admin → Backups → Settings. */
export interface BackupSettingsValue {
  automatic: boolean;
  frequency: BackupFrequency;
  /** The start hour, 0–23, company time (every hour: not used). */
  hour: number;
  /** For "once a week": 0 = Sunday … 6 = Saturday. */
  weekDay: number;
  keepDaily: number;
  keepWeekly: number;
  keepManual: number;
  driveCopy: boolean;
  notifySuccess: boolean;
  /** For "once a month": 1–28. */
  monthDay: number;
  /** The newest copies kept on top of the others, only while copies are made every hour. */
  keepHourly: number;
  keepMonthly: number;
}

export type RestoreState = 'checking' | 'safety-backup' | 'paused' | 'restoring' | 'verifying' | 'done' | 'refused' | 'rolling-back' | 'rolled-back' | 'stuck';

export interface RestoreRun {
  id: string;
  copyId: string;
  copyFileName: string;
  copyCreatedAt: string;
  byName: string;
  startedAt: string;
  finishedAt: string | null;
  state: RestoreState;
  error: string | null;
  safetyFileName: string | null;
  /** Today's files from before the restore are still kept aside (7 days). */
  filesKeptAside: boolean;
}

export interface BackupOverview {
  /** Where the copies are kept on the server. */
  folder: string;
  folderWarning: string | null;
  /** On a real server without a backup key: the copies aren't locked, and what to do. */
  keyWarning: string | null;
  /** The kept copies take more than BACKUP_WARN_GB, or the free disk space is short: what to do. */
  spaceWarning: string | null;
  encrypted: boolean;
  nightly: { enabled: boolean; hour: number; timeZone: string };
  settings?: BackupSettingsValue;
  /** When the next automatic copy starts (null: automatic copies are off). */
  nextRunAt?: string | null;
  /** About how much room the chosen numbers of copies need (bytes null: no copy yet). */
  estimate?: { copies: number; bytes: number | null; freeBytes: number | null };
  running: { id: string; trigger: BackupTrigger; startedAt: string } | null;
  lastSuccess: { at: string; sizeBytes: number } | null;
  /** "Last night's backup failed: …" and the like. */
  warning: string | null;
  copies: BackupCopy[];
  /** What the kept copies take on the server's disk, all together. */
  keptBytes: number;
  /** `stored`: a connection is kept (also one this server can't use, being without the Google settings). */
  drive: { configured: boolean; connected: boolean; stored: boolean; email: string | null; connectedAt: string | null; problem: string | null; warning: string | null; /** Used and total space there (total null: no limit; storage null: not known). */ storage?: { usedBytes: number; totalBytes: number | null } | null };
  /** The restore under way (or stuck) and the restores before it, newest first. */
  restore?: { current: RestoreRun | null; history: RestoreRun[] };
}

/** Admin → Backups (administrators only). */
export function backupsApi(client: ApiClient) {
  return {
    overview: () => client.get<{ data: BackupOverview }>('/backups').then((r) => r.data),
    start: () => client.post<{ data: { id: string; status: string; trigger: BackupTrigger; startedAt: string } }>('/backups').then((r) => r.data),
    /** A 2-minute, single-use address the browser downloads the copy from. */
    downloadLink: (id: string) => client.post<{ data: { url: string } }>(`/backups/${encodeURIComponent(id)}/download-link`).then((r) => r.data.url),
    /** Google's page to allow the connection. */
    connectDrive: () => client.post<{ data: { url: string } }>('/backups/google/connect').then((r) => r.data.url),
    disconnectDrive: () => client.del('/backups/google'),
    saveSettings: (settings: BackupSettingsValue) => client.put<{ data: BackupSettingsValue }>('/backups/settings', settings).then((r) => r.data),
    /** Check this copy: starts reading it back against its checksums (the overview shows the result). */
    check: (id: string) => client.post<{ data: { started: boolean } }>(`/backups/${encodeURIComponent(id)}/check`).then((r) => r.data),
    /** Delete one copy from the server (its Google Drive copy stays). */
    remove: (id: string) => client.del(`/backups/${encodeURIComponent(id)}`),
    /** One-click Restore, confirmed with the word RESTORE and the administrator's own password. */
    restore: (input: { copyId: string; word: string; password: string }) => client.post<{ data: RestoreRun }>('/backups/restore-now', input).then((r) => r.data),
  };
}

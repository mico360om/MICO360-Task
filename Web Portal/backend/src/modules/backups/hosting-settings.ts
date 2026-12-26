/**
 * The hosting settings kept in a LOCKED backup copy (owner, 26 Dec 2026), so a lost server can be set up again: the
 * settings MICO360 Tasks reads (config/env.ts) that are set on this server, and nothing else of the server's
 * environment. Never the backup key itself: it opens the copy, so it must be kept somewhere else.
 *
 * The values are secrets: they go into the locked copy and, from there, only into the file the restore tool writes
 * (--settings-into). They are never shown, logged or audited; a restore never changes the server's own settings.
 */

/** The file's name in the copy. */
export const SETTINGS_ENTRY = 'hosting-settings.env';

/** Left out: the key that locks the copies, and what only tests use. */
const LEFT_OUT = new Set(['BACKUP_ENCRYPTION_KEY', 'TEST_DATABASE_URL', 'BACKUP_GOOGLE_TEST_BASE_URL', 'WEB_PUSH_TEST_HOSTS']);

/**
 * The settings a copy holds: those of `names` (config/env.ts ENV_NAMES) set, not blank, in `source`. The names are given,
 * not imported: config/env.ts loads the current folder's .env, which the restore tool must not do.
 */
export function hostingSettings(names: readonly string[], source: Record<string, string | undefined>): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  for (const name of names) {
    const value = source[name];
    if (!LEFT_OUT.has(name) && typeof value === 'string' && value.trim() !== '') out.push([name, value]);
  }
  return out;
}

/**
 * One setting as a line a settings file (.env) reads back exactly. Single quotes and backticks keep everything as it is,
 * line breaks included; double quotes would turn \n into a line break, so they are only for a value without a backslash.
 * A value no quote can hold (nor one ending in a backslash, which would escape the closing quote, nor one with a carriage
 * return, which reading drops) is written in base64, in a comment that says so.
 */
export function settingLine(name: string, value: string): string {
  if (/^[\w./:@,+=-]+$/.test(value)) return `${name}=${value}`;
  const quotable = !value.endsWith('\\') && !value.includes('\r');
  if (quotable && !value.includes("'")) return `${name}='${value}'`;
  if (quotable && !value.includes('`')) return `${name}=\`${value}\``;
  if (quotable && !/["\\]/.test(value)) return `${name}="${value}"`;
  return `# ${name} holds characters this file can’t: its value in base64 is ${Buffer.from(value, 'utf8').toString('base64')}`;
}

export function hostingSettingsFile(settings: Array<[string, string]>, at: Date): Buffer {
  const lines = [
    `# MICO360 Tasks: the hosting settings as they were on ${at.toISOString()}.`,
    '# These are passwords and keys. Keep this file private and delete it when the server is set up again.',
    '# BACKUP_ENCRYPTION_KEY (the key that opens the backup copies) is never kept in a copy: set it again yourself.',
    ...settings.map(([name, value]) => settingLine(name, value)),
  ];
  return Buffer.from(`${lines.join('\n')}\n`, 'utf8');
}

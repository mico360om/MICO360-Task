// Backup and recovery (23 Dec 2026). Run by server.mjs before the database is brought up to date: a restore that
// was under way when the server stopped is undone from its safety backup first (docs/BACKUPS.md). With nothing
// left unfinished it reads one small file and ends — no database connection is made.
//
// Exit code 0: nothing to do, or undone. 3: it could not be undone (the restore is stuck) — the server then
// starts only the paused site, and the database is left exactly as it is.
import 'dotenv/config';
import { getEnv } from '../config/env';
import { recoverInterruptedRestore, restoreLeftUnfinished } from '../modules/backups/restore-recovery';

async function main(): Promise<number> {
  const env = getEnv();
  const cwd = process.cwd();
  if (!restoreLeftUnfinished(env, cwd)) return 0;
  console.log('A restore was not finished when the server stopped: putting the safety backup back before starting…');
  const { prisma } = await import('../lib/prisma');
  const line = (level: string) => (msg: string, ctx?: Record<string, unknown>) => console.log(`[restore] ${level}: ${msg}${ctx ? ` ${JSON.stringify(ctx, (_k, v: unknown) => (v instanceof Error ? v.message : v))}` : ''}`);
  try {
    const result = await recoverInterruptedRestore(prisma, { env, cwd, logger: { info: line('info'), warn: line('warn'), error: line('error') } });
    if (result === 'stuck') {
      console.error('The restore could not be undone. The site starts paused. Follow "If a restore gets stuck" in docs/BACKUPS.md.');
      return 3;
    }
    console.log(result === 'rolled-back' ? 'The safety backup is back in place.' : 'Nothing had been changed.');
    return 0;
  } finally {
    await prisma.$disconnect().catch(() => undefined);
  }
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error('The unfinished restore could not be looked at:', err instanceof Error ? err.message : err);
    process.exit(3);
  },
);

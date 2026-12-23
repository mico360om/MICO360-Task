// Starts MICO360 Tasks from the repository root: brings the database up to date, then starts the
// API, which also serves the web app. `npm start` runs this, and so do hosts that start an app by
// running one file with Node (a Hostinger Node.js web app: framework "Fastify", entry file
// "server.mjs"). Build first with `npm run build`.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const backend = path.join(root, 'Web Portal', 'backend');

// The API reads its .env and resolves relative paths (uploads, the web app) from its own folder,
// whatever folder the host started Node in.
process.chdir(backend);
// Serve the built web app from the same address unless the host's settings say otherwise.
process.env.WEB_ROOT ||= path.join(root, 'Web Portal', 'frontend', 'dist');

// Backup and recovery (docs/BACKUPS.md): a restore that was under way when the server stopped is undone from its
// safety backup BEFORE anything else touches the database (most starts: it reads one small file and ends). Exit
// code 3: it could not be undone — the database is left as it is and the server starts only the paused site.
const recoverScript = path.join(backend, 'dist', 'src', 'scripts', 'restore-recover.js');
const restoreStuck = existsSync(recoverScript) && spawnSync(process.execPath, [recoverScript], { stdio: 'inherit' }).status === 3;

// Apply any pending database migrations (none on most starts) before serving.
const prismaCli = createRequire(path.join(backend, 'package.json')).resolve('prisma/build/index.js');
// 1.34.1 (review 7 Dec 2026, row 15): the output is read as well as shown, so an update that stopped halfway
// (Prisma P3009 / P3018) gets plain recovery steps. The server still refuses to start on a half-applied database.
const migrate = restoreStuck ? { status: 0 } : spawnSync(process.execPath, [prismaCli, 'migrate', 'deploy'], { stdio: ['inherit', 'pipe', 'pipe'], encoding: 'utf8' });
if (migrate.stdout) process.stdout.write(migrate.stdout);
if (migrate.stderr) process.stderr.write(migrate.stderr);
if (migrate.status !== 0) {
  console.error('The database could not be brought up to date, so the server was not started.');
  let steps = null;
  try {
    const { migrateRecoverySteps } = await import(pathToFileURL(path.join(backend, 'dist', 'src', 'lib', 'migrate-recovery.js')).href);
    steps = migrateRecoverySteps(`${migrate.stdout ?? ''}\n${migrate.stderr ?? ''}`);
  } catch {
    // Not built yet: the plain message above (and Prisma's own) stand.
  }
  if (steps) console.error(steps);
  process.exit(migrate.status ?? 1);
}

// First administrator, for hosts without a shell: when ADMIN_PASSWORD is set, create the admin if
// none exists yet (it never changes an existing one). Remove ADMIN_PASSWORD after the first sign-in.
if (process.env.ADMIN_PASSWORD && !restoreStuck) {
  const admin = spawnSync(process.execPath, [path.join(backend, 'dist', 'src', 'scripts', 'bootstrap.js')], {
    stdio: 'inherit',
    env: {
      ...process.env,
      ADMIN_EMAIL: process.env.ADMIN_EMAIL || 'khurram@prolens-team.com',
      ADMIN_USERNAME: process.env.ADMIN_USERNAME || 'khurram',
      ADMIN_FIRST_NAME: process.env.ADMIN_FIRST_NAME || 'Khurram',
      ADMIN_LAST_NAME: process.env.ADMIN_LAST_NAME || 'Admin',
    },
  });
  if (admin.status !== 0) console.error('The first administrator could not be created; the server starts anyway.');
}

await import(pathToFileURL(path.join(backend, 'dist', 'src', 'server.js')).href);

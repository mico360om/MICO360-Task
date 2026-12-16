#!/usr/bin/env node
/**
 * Builds the MICO360 Tasks release packages into ./Installer, one folder per place it installs:
 *
 *   1-Hostinger-Web-Server/MICO360-Tasks-Server-Hostinger-<v>.zip   Linux/Hostinger deploy package
 *                                             (backend source for deploy.sh + the built web app).
 *   2-Windows-Office-Server/MICO360-Tasks-Server-Setup-<v>.exe      Windows installer: self-contained
 *                                             server (Node.js, MySQL, API, web app) with a tray launcher.
 *   3-Android-App/MICO360-Tasks-<v>.apk       (built by tools/release/build-apk.sh)
 *   4-Chrome-Extension/MICO360-Tasks-Chrome-Extension-<v>.zip       Chrome Web Store / "Load unpacked".
 *
 * Each folder's README.md (tracked) is its step-by-step guide.
 *
 * Usage (Windows, from the repo root):  node tools/release/build-release.mjs [web] [lock] [windows] [extension] [hostinger] [checksums]
 * No arguments = all of them (`lock` refreshes Web Portal/backend/package-lock.json). Needs: Node 20+, the .NET SDK (for its C# compiler; the programs
 * target the .NET Framework 4.x built into Windows) and a MySQL 8.0 "ZIP archive" for Windows
 * (MYSQL_HOME, default D:/mico-mysql/mysql-8.0.46-winx64). Staging happens in RELEASE_STAGE_DIR
 * (default %TEMP%/mico360-release), outside the synced project folder.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipDir } from './zip.mjs';
import { packageExtension } from './extension-package.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'Installer');
/** One folder per environment the release installs into (each has its own README.md guide). */
const TARGET = {
  hostinger: path.join(OUT, '1-Hostinger-Web-Server'),
  windows: path.join(OUT, '2-Windows-Office-Server'),
  android: path.join(OUT, '3-Android-App'),
  extension: path.join(OUT, '4-Chrome-Extension'),
};
/**
 * The signed Room Display app (meeting-room door tablets), kept in Installer/5-Room-Display-App by its own release
 * (it has its own version and key, see Room Display App/SETUP.md), copied into a downloads/ folder as
 * MICO360-Room-Display.apk — the one address the website offers (/downloads/MICO360-Room-Display.apk).
 */
function copyRoomDisplayApk(downloadsDir, what) {
  const version = readJson(path.join(ROOT, 'Room Display App', 'app.json')).expo.version;
  const apk = path.join(OUT, '5-Room-Display-App', `MICO360-Room-Display-${version}.apk`);
  if (!fs.existsSync(apk)) {
    console.warn(`! ${path.relative(ROOT, apk)} not found — the ${what} will not include the Room Display app (sign it first).`);
    return;
  }
  fs.mkdirSync(downloadsDir, { recursive: true });
  fs.copyFileSync(apk, path.join(downloadsDir, 'MICO360-Room-Display.apk'));
}
const STAGE = path.resolve(process.env.RELEASE_STAGE_DIR || path.join(os.tmpdir(), 'mico360-release'));
const MYSQL_HOME = process.env.MYSQL_HOME || 'D:/mico-mysql/mysql-8.0.46-winx64';
const BACKEND = path.join(ROOT, 'Web Portal', 'backend');
const FRONTEND = path.join(ROOT, 'Web Portal', 'frontend');
const EXTENSION = path.join(ROOT, 'Extension');
const WIN_SRC = path.join(ROOT, 'tools', 'release', 'windows');
const VERSION = readJson(path.join(ROOT, 'package.json')).version;

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function log(message) {
  console.log(`\n▶ ${message}`);
}

function run(cmd, args, opts = {}) {
  const shell = /^(npm|npx)$/.test(cmd); // .cmd shims need a shell on Windows
  const res = spawnSync(shell ? [cmd, ...args.map((a) => (/\s/.test(a) ? `"${a}"` : a))].join(' ') : cmd, shell ? [] : args, {
    stdio: 'inherit',
    shell,
    ...opts,
    env: { ...process.env, ...(opts.env ?? {}) },
  });
  if (res.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed (exit ${res.status})`);
}

function clean(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
}

function copy(src, dst, filter = () => true) {
  fs.cpSync(src, dst, { recursive: true, filter: (s) => filter(s.replace(/\\/g, '/')) });
}

function powershell(script) {
  run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script]);
}


function sha256(file) {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function sizeMb(file) {
  return (fs.statSync(file).size / 1024 / 1024).toFixed(1);
}

// ------------------------------------------------------------------ web app + API build

function buildWeb() {
  log('Building the web app and the API');
  run('npm', ['run', 'build', '--workspace', '@mico360/frontend'], { cwd: ROOT });
  run('npm', ['run', 'build', '--workspace', '@mico360/backend'], { cwd: ROOT });
  // release.json and build-info.json: the version and build time every page's footer shows.
  for (const f of [
    path.join(FRONTEND, 'dist', 'index.html'),
    path.join(FRONTEND, 'dist', '.well-known', 'assetlinks.json'),
    path.join(FRONTEND, 'dist', 'build-info.json'),
    // Offline app (Task 16): the app shell list public/sw.js keeps (the frontend's postbuild writes it).
    path.join(FRONTEND, 'dist', 'sw-precache.json'),
    path.join(BACKEND, 'dist', 'src', 'server.js'),
    path.join(BACKEND, 'dist', 'src', 'release.json'),
  ]) {
    if (!fs.existsSync(f)) throw new Error(`Build output missing: ${f}`);
  }
}

/** A copy of the monorepo's manifests (root + workspaces + lockfile) for installing exact, tested versions. */
function monorepoManifests(dir) {
  clean(dir);
  fs.copyFileSync(path.join(ROOT, 'package.json'), path.join(dir, 'package.json'));
  fs.copyFileSync(path.join(ROOT, 'package-lock.json'), path.join(dir, 'package-lock.json'));
  for (const ws of readJson(path.join(ROOT, 'package.json')).workspaces) {
    fs.mkdirSync(path.join(dir, ws), { recursive: true });
    fs.copyFileSync(path.join(ROOT, ws, 'package.json'), path.join(dir, ws, 'package.json'));
  }
}

/** Install the backend's dependencies at the versions in the root lockfile (no install scripts). */
function installBackendDeps(dir, { dev }) {
  monorepoManifests(dir);
  run('npm', ['ci', '--workspace', '@mico360/backend', dev ? '--include=dev' : '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: dir });
  const nm = path.join(dir, 'node_modules');
  fs.rmSync(path.join(nm, '@mico360'), { recursive: true, force: true }); // workspace links
  fs.rmSync(path.join(nm, '.bin'), { recursive: true, force: true });
  return nm;
}

// ------------------------------------------------------------------ Windows installer

function findCsc() {
  const sdkRoot = 'C:/Program Files/dotnet/sdk';
  const sdks = fs.existsSync(sdkRoot) ? fs.readdirSync(sdkRoot).filter((d) => /^\d+\./.test(d)) : [];
  sdks.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  for (const v of sdks) {
    const csc = path.join(sdkRoot, v, 'Roslyn', 'bincore', 'csc.dll');
    if (fs.existsSync(csc)) return csc;
  }
  throw new Error('The .NET SDK C# compiler (Roslyn csc.dll) was not found. Install the .NET SDK.');
}

function compile(out, sources, { resources = [], stage }) {
  const fw = 'C:/Windows/Microsoft.NET/Framework64/v4.0.30319';
  const refs = ['mscorlib', 'System', 'System.Core', 'System.Drawing', 'System.Windows.Forms', 'System.IO.Compression', 'System.IO.Compression.FileSystem'];
  run('dotnet', [
    findCsc(),
    // -deterministic: the same sources always give the same bytes, so an antivirus verdict is repeatable.
    '-nologo', '-nostdlib', '-noconfig', '-target:winexe', '-langversion:latest', '-optimize+', '-deterministic', '-warnaserror-', '-nowarn:1701,1702',
    `-out:${out}`,
    `-win32manifest:${path.join(WIN_SRC, 'app.manifest')}`,
    `-win32icon:${path.join(stage, 'app.ico')}`,
    ...refs.map((r) => `-r:${fw}/${r}.dll`),
    ...resources.map(([file, name]) => `-resource:${file},${name}`),
    path.join(stage, 'AssemblyInfo.cs'),
    ...sources,
  ]);
}

/**
 * Scan a built program with the antivirus on this machine (Kaspersky's command-line scanner, when
 * installed) and stop the build if it is flagged. The programs are unsigned, so heuristic scanners can
 * mistake them for malware (seen: VHO:Trojan.Win32.Sdum.gen on one build of the launcher) — a flagged
 * file must never ship. Fix by code-signing the programs and reporting the false positive.
 */
function antivirusCheck(file) {
  const roots = ['C:/Program Files (x86)/Kaspersky Lab', 'C:/Program Files/Kaspersky Lab'];
  const avp = roots
    .filter((r) => fs.existsSync(r))
    .flatMap((r) => fs.readdirSync(r).map((d) => path.join(r, d, 'avp.com')))
    .find((f) => fs.existsSync(f));
  if (!avp) return;
  const res = spawnSync(avp, ['SCAN', file, '/i0'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const hit = /(suspicion|detected)\s+(\S+)/.exec(res.stdout ?? '');
  if (hit) {
    throw new Error(`${path.basename(file)} is flagged by Kaspersky as ${hit[2]} — do not ship it. This program is a false positive for heuristic scanners; code-sign the build and report the false positive to Kaspersky, then rebuild.`);
  }
  if (!/Total OK:\s+[1-9]/.test(res.stdout ?? '')) throw new Error(`Kaspersky could not scan ${path.basename(file)}:
${(res.stdout ?? '').slice(-600)}`);
  // Real-time protection can still remove a program that this scan passed (seen: a 0.4.0 launcher
  // vanished seconds later and the installer shipped without it), so make sure it is still there.
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15_000);
  try {
    fs.readFileSync(file);
  } catch {
    throw new Error(`${path.basename(file)} was removed by Kaspersky after its scan — do not ship this build. Code-sign the programs and report the false positive to Kaspersky, then rebuild.`);
  }
  console.log(`  antivirus check (Kaspersky): ${path.basename(file)} is clean`);
}

/** Multi-size .ico (16–256 px, PNG-compressed) from the square app icon, via System.Drawing. */
function makeIcon(pngFile, icoFile) {
  powershell(`
Add-Type -AssemblyName System.Drawing
$src = [System.Drawing.Image]::FromFile('${pngFile}')
$sizes = 16,24,32,48,64,128,256
$images = foreach ($s in $sizes) {
  $bmp = New-Object System.Drawing.Bitmap $s, $s
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.InterpolationMode = 'HighQualityBicubic'; $g.SmoothingMode = 'HighQuality'; $g.PixelOffsetMode = 'HighQuality'
  $g.DrawImage($src, 0, 0, $s, $s); $g.Dispose()
  $ms = New-Object System.IO.MemoryStream; $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose()
  ,$ms.ToArray()
}
$fs = [System.IO.File]::Create('${icoFile}')
$w = New-Object System.IO.BinaryWriter $fs
$w.Write([UInt16]0); $w.Write([UInt16]1); $w.Write([UInt16]$sizes.Count)
$offset = 6 + 16 * $sizes.Count
for ($i = 0; $i -lt $sizes.Count; $i++) {
  $s = $sizes[$i]; $d = $images[$i]
  $w.Write([byte]($s % 256)); $w.Write([byte]($s % 256)); $w.Write([byte]0); $w.Write([byte]0)
  $w.Write([UInt16]1); $w.Write([UInt16]32); $w.Write([UInt32]$d.Length); $w.Write([UInt32]$offset)
  $offset += $d.Length
}
foreach ($d in $images) { $w.Write($d) }
$w.Close(); $src.Dispose()
`);
}

/**
 * Copies a package and, recursively, its dependencies (and optional ones that are installed) from a flat
 * node_modules (the monorepo's, hoisted) into another, skipping any already there (the production install's).
 * A nested copy (pkg/node_modules/dep) is taken with its package.
 */
function copyWithDependencies(fromNm, toNm, name, seen = new Set()) {
  if (seen.has(name)) return;
  seen.add(name);
  const src = path.join(fromNm, name);
  if (!fs.existsSync(src)) return; // an optional dependency for another platform
  const dst = path.join(toNm, name);
  if (!fs.existsSync(dst)) copy(src, dst, (f) => !/\.tmp\d*$/.test(f));
  const pkg = readJson(path.join(src, 'package.json'));
  for (const dep of Object.keys({ ...pkg.dependencies, ...pkg.optionalDependencies })) {
    if (!fs.existsSync(path.join(src, 'node_modules', dep))) copyWithDependencies(fromNm, toNm, dep, seen);
  }
}

function buildWindows() {
  log('Building the Windows installer');
  const stage = path.join(STAGE, 'windows');
  const payload = path.join(stage, 'payload');
  clean(stage);
  fs.mkdirSync(payload, { recursive: true });
  const licenses = path.join(payload, 'licenses');
  fs.mkdirSync(licenses);

  // Node.js runtime (the official Windows build links its C runtime statically).
  fs.mkdirSync(path.join(payload, 'node'));
  fs.copyFileSync(process.execPath, path.join(payload, 'node', 'node.exe'));
  const nodeLicense = path.join(path.dirname(process.execPath), 'LICENSE');
  if (fs.existsSync(nodeLicense)) fs.copyFileSync(nodeLicense, path.join(licenses, 'Node.js-LICENSE.txt'));

  // MySQL server + the client tools the launcher uses; debug symbols and test tools are left out.
  const mysqlBin = path.join(MYSQL_HOME, 'bin');
  if (!fs.existsSync(path.join(mysqlBin, 'mysqld.exe'))) throw new Error(`MySQL not found at ${MYSQL_HOME} (set MYSQL_HOME)`);
  const binOut = path.join(payload, 'mysql', 'bin');
  fs.mkdirSync(binOut, { recursive: true });
  for (const f of fs.readdirSync(mysqlBin)) {
    const keep = ['mysqld.exe', 'mysql.exe', 'mysqladmin.exe', 'mysqldump.exe'].includes(f) || (f.endsWith('.dll') && !/-debug\.dll$/i.test(f));
    if (keep) fs.copyFileSync(path.join(mysqlBin, f), path.join(binOut, f));
  }
  copy(path.join(MYSQL_HOME, 'share'), path.join(payload, 'mysql', 'share'));
  fs.copyFileSync(path.join(MYSQL_HOME, 'LICENSE'), path.join(licenses, 'MySQL-LICENSE.txt'));
  // MySQL needs the Microsoft C++ runtime; ship it next to mysqld (app-local) so no separate install is needed.
  for (const dll of ['msvcp140.dll', 'vcruntime140.dll', 'vcruntime140_1.dll']) {
    fs.copyFileSync(path.join(process.env.SystemRoot || 'C:/Windows', 'System32', dll), path.join(binOut, dll));
  }

  // The API: compiled code, schema + migrations, brand assets and production dependencies.
  const backendOut = path.join(payload, 'app', 'backend');
  fs.mkdirSync(backendOut, { recursive: true });
  fs.copyFileSync(path.join(BACKEND, 'package.json'), path.join(backendOut, 'package.json'));
  copy(path.join(BACKEND, 'dist', 'src'), path.join(backendOut, 'dist', 'src'), (f) => !/\.(test\.js|d\.ts|js\.map)$/.test(f) && !/\/dist\/src\/tests?\//.test(f));
  fs.mkdirSync(path.join(backendOut, 'prisma'));
  fs.copyFileSync(path.join(BACKEND, 'prisma', 'schema.prisma'), path.join(backendOut, 'prisma', 'schema.prisma'));
  copy(path.join(BACKEND, 'prisma', 'migrations'), path.join(backendOut, 'prisma', 'migrations'));
  // Prisma 7: the CLI reads the schema, migrations folder and database address from prisma.config.ts.
  fs.copyFileSync(path.join(BACKEND, 'prisma.config.ts'), path.join(backendOut, 'prisma.config.ts'));
  copy(path.join(BACKEND, 'assets'), path.join(backendOut, 'assets'));
  // Site alerts: the standalone site check (docs/SITE-ALERTS.md — Task Scheduler every 5 minutes).
  fs.mkdirSync(path.join(backendOut, 'scripts'));
  fs.copyFileSync(path.join(BACKEND, 'scripts', 'site-watchdog.mjs'), path.join(backendOut, 'scripts', 'site-watchdog.mjs'));

  log('Installing production dependencies (exact versions from package-lock.json)');
  const nm = installBackendDeps(path.join(STAGE, 'npm-prod'), { dev: false });
  fs.renameSync(nm, path.join(backendOut, 'node_modules'));
  // The Prisma CLI (a dev dependency) applies migrations on start; take it, and every package it needs
  // (Prisma 7's CLI has many more than 5.x's), from the tested install.
  const rootNm = path.join(ROOT, 'node_modules');
  copyWithDependencies(rootNm, path.join(backendOut, 'node_modules'), 'prisma');
  log('Generating the Prisma client for MySQL on Windows');
  run(process.execPath, [path.join(backendOut, 'node_modules', 'prisma', 'build', 'index.js'), 'generate', '--schema', path.join(backendOut, 'prisma', 'schema.prisma')], {
    cwd: backendOut,
    env: { CHECKPOINT_DISABLE: '1', PRISMA_HIDE_UPDATE_MESSAGE: '1' },
  });

  // The web app, served by the API itself (WEB_ROOT).
  copy(path.join(FRONTEND, 'dist'), path.join(payload, 'app', 'web'));
  // The Android app, so staff can install it from the office server ("Download for Android" on the
  // sign-in page finds it at /downloads/MICO360-Tasks.apk). Build it first with build-apk.sh.
  const apk = path.join(TARGET.android, `MICO360-Tasks-${readJson(path.join(ROOT, 'Android App', 'app.json')).expo.version}.apk`);
  if (fs.existsSync(apk)) {
    fs.mkdirSync(path.join(payload, 'app', 'web', 'downloads'), { recursive: true });
    fs.copyFileSync(apk, path.join(payload, 'app', 'web', 'downloads', 'MICO360-Tasks.apk'));
  } else {
    console.warn(`! ${path.relative(ROOT, apk)} not found — the installer will not include the Android app (run build-apk.sh first).`);
  }
  // The Room Display app for meeting-room door tablets (Admin › Manage rooms → Door screens links to it).
  copyRoomDisplayApk(path.join(payload, 'app', 'web', 'downloads'), 'installer');

  // Launcher + uninstaller.
  makeIcon(path.join(ROOT, 'Android App', 'assets', 'icon.png'), path.join(stage, 'app.ico'));
  fs.writeFileSync(
    path.join(stage, 'AssemblyInfo.cs'),
    `using System.Reflection;
[assembly: AssemblyTitle("MICO360 Tasks Server")]
[assembly: AssemblyProduct("MICO360 Tasks Server")]
[assembly: AssemblyCompany("MICO360")]
[assembly: AssemblyCopyright("© ${new Date().getFullYear()} MICO360")]
[assembly: AssemblyVersion("${VERSION}.0")]
[assembly: AssemblyFileVersion("${VERSION}.0")]
[assembly: AssemblyInformationalVersion("${VERSION}")]
`,
  );
  const shared = (...files) => files.map((f) => path.join(WIN_SRC, 'Shared', f));
  const logoW = path.join(BACKEND, 'assets', 'logo-w.png');
  // Each program's own source first, then only the shared code it uses. The launcher carries no
  // install/uninstall code (Installation.cs): it never uses it, and a launcher build with the
  // uninstaller's clean-up inside was flagged by Kaspersky as VHO:Trojan.Win32.SelfDel.gen.
  compile(path.join(payload, 'MICO360 Tasks Server.exe'), [path.join(WIN_SRC, 'Launcher', 'Program.cs'), ...shared('ServerCore.cs', 'Ui.cs', 'AdminFields.cs')], { stage, resources: [[logoW, 'logo-w.png']] });
  compile(path.join(payload, 'Uninstall.exe'), [path.join(WIN_SRC, 'Uninstall', 'Program.cs'), ...shared('ServerCore.cs', 'Ui.cs', 'Installation.cs')], { stage, resources: [[logoW, 'logo-w.png']] });
  antivirusCheck(path.join(payload, 'MICO360 Tasks Server.exe'));
  antivirusCheck(path.join(payload, 'Uninstall.exe'));
  fs.writeFileSync(
    path.join(payload, 'README.txt'),
    `MICO360 Tasks Server ${VERSION} for Windows
===========================================

Start:      Start menu → "MICO360 Tasks Server" (opens http://localhost:<port> in your browser).
Tray icon:  open the app, see the office-network address, back up the database, edit settings,
            restart, or stop the server.
Data:       database, uploaded files, backups, logs and settings (config\\server.env) live in the
            data folder chosen during setup (default %LOCALAPPDATA%\\MICO360 Tasks Server).
Phones:     in the MICO360 Tasks app, tap "Server: … · Change" on the sign-in screen and enter this
            computer's office-network address (tray icon → Office network address…).
Extension:  in the Chrome extension's sign-in screen choose "Advanced: change server" and enter
            http://localhost:<port> (or the office-network address).
Email:      add Mailjet keys to config\\server.env to turn on sign-in codes and password-reset emails.
Backups:    every night at 02:00 the server copies the database and the uploaded files to backups\\ in
            the data folder (about five weeks are kept; System Settings → Backups). Copy that folder
            to another disk now and then. Restoring a copy: BACKUPS.md in this folder.
Uninstall:  Windows Settings → Apps, or Start menu → "Uninstall MICO360 Tasks Server".
            Your data folder is kept unless you choose to delete it.

Included third-party software: Node.js (MIT), MySQL Community Server 8.0 (GPLv2) and the
Microsoft Visual C++ runtime — licenses in the "licenses" folder.
`,
  );
  // How backups work and how to restore one, beside README.txt in the program folder.
  fs.copyFileSync(path.join(ROOT, 'docs', 'BACKUPS.md'), path.join(payload, 'BACKUPS.md'));
  fs.writeFileSync(
    path.join(licenses, 'Microsoft-VC-Runtime.txt'),
    'msvcp140.dll, vcruntime140.dll and vcruntime140_1.dll are redistributable files of the Microsoft Visual C++ Redistributable, deployed app-locally next to MySQL.\n',
  );

  log('Packing the installer payload');
  for (const exe of ['MICO360 Tasks Server.exe', 'Uninstall.exe']) {
    if (!fs.existsSync(path.join(payload, exe))) throw new Error(`${exe} is missing from the installer payload (removed by the antivirus?) — do not ship this build.`);
  }
  const payloadZip = path.join(stage, 'payload.zip');
  zipDir(payload, payloadZip);
  console.log(`payload.zip: ${sizeMb(payloadZip)} MB`);

  fs.mkdirSync(TARGET.windows, { recursive: true });
  const setupExe = path.join(TARGET.windows, `MICO360-Tasks-Server-Setup-${VERSION}.exe`);
  compile(setupExe, [path.join(WIN_SRC, 'Setup', 'Program.cs'), ...shared('ServerCore.cs', 'Ui.cs', 'AdminFields.cs', 'Installation.cs')], {
    stage,
    resources: [[payloadZip, 'payload.zip'], [logoW, 'logo-w.png']],
  });
  antivirusCheck(setupExe);
  console.log(`✔ ${path.relative(ROOT, setupExe)} (${sizeMb(setupExe)} MB)`);
}

// ------------------------------------------------------------------ Chrome extension

function buildExtension() {
  log('Packaging the Chrome extension');
  const version = readJson(path.join(EXTENSION, 'manifest.json')).version;
  const zip = path.join(TARGET.extension, `MICO360-Tasks-Chrome-Extension-${version}.zip`);
  const { scripts } = packageExtension(EXTENSION, path.join(STAGE, 'extension'), zip);
  console.log(`✔ ${path.relative(ROOT, zip)} (${scripts} scripts, ${sizeMb(zip)} MB)`);
}

// ------------------------------------------------------------------ backend lockfile

/**
 * Web Portal/backend/package-lock.json, for deploying the backend on its own (deploy.sh → npm ci).
 * It pins the versions the monorepo lockfile tested: install the backend's dependencies from the
 * root lock, then let npm record that exact tree. CI checks it still matches package.json.
 */
function writeBackendLock() {
  log('Writing Web Portal/backend/package-lock.json from the tested dependency versions');
  const nm = installBackendDeps(path.join(STAGE, 'npm-dev'), { dev: true });
  const lockDir = path.join(STAGE, 'lockgen');
  clean(lockDir);
  fs.copyFileSync(path.join(BACKEND, 'package.json'), path.join(lockDir, 'package.json'));
  fs.renameSync(nm, path.join(lockDir, 'node_modules'));
  run('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--prefer-offline'], { cwd: lockDir });
  const lock = readJson(path.join(lockDir, 'package-lock.json'));
  pinDownloads(lock, readJson(path.join(ROOT, 'package-lock.json')));
  fs.writeFileSync(path.join(BACKEND, 'package-lock.json'), `${JSON.stringify(lock, null, 2)}\n`);
}

/**
 * 1.23.12: every package in the backend's lockfile says where it is downloaded from and its sha512,
 * as the monorepo lockfile does (npm leaves both out when it records a tree it didn't download, and
 * `npm ci` would then take whatever the registry serves). The same name and version in the root
 * lockfile is the same tarball. Only registry.npmjs.org; anything that can't be matched stops the build.
 */
function pinDownloads(lock, rootLock) {
  const nameOf = (key) => key.slice(key.lastIndexOf('node_modules/') + 'node_modules/'.length);
  const known = new Map();
  for (const [key, e] of Object.entries(rootLock.packages)) {
    if (key.includes('node_modules/') && !e.link && e.resolved && e.integrity) known.set(`${nameOf(key)}@${e.version}`, { resolved: e.resolved, integrity: e.integrity });
  }
  const problems = [];
  for (const [key, e] of Object.entries(lock.packages)) {
    if (!key.includes('node_modules/') || e.link) continue;
    const pin = known.get(`${nameOf(key)}@${e.version}`);
    if (!pin) problems.push(`${key}@${e.version} is not in the root lockfile`);
    else if (!/^https:\/\/registry\.npmjs\.org\//.test(pin.resolved) || !/^sha512-/.test(pin.integrity)) problems.push(`${key}@${e.version} is not a registry.npmjs.org sha512 download`);
    else if ((e.resolved && e.resolved !== pin.resolved) || (e.integrity && e.integrity !== pin.integrity)) problems.push(`${key}@${e.version} differs from the root lockfile`);
    else {
      // npm's own key order: version, resolved, integrity, then the rest.
      const { version, resolved: _resolved, integrity: _integrity, ...rest } = e;
      lock.packages[key] = { version, resolved: pin.resolved, integrity: pin.integrity, ...rest };
    }
  }
  if (problems.length) throw new Error(`Web Portal/backend/package-lock.json:\n  ${problems.join('\n  ')}`);
}

// ------------------------------------------------------------------ Hostinger / Linux package

function buildHostinger() {
  log('Packaging the Hostinger (Linux) server');
  const name = `MICO360-Tasks-Server-Hostinger-${VERSION}`;
  const stage = path.join(STAGE, 'hostinger');
  const pkg = path.join(stage, name);
  clean(stage);
  // Never shipped: installed/built output, local secrets, the demo seed (it wipes the database and
  // creates test accounts — development only), and backup copies a local server made (the whole
  // database; `backups` only at the backend root — src/modules/backups is source code).
  const skip = /\/(node_modules|dist|uploads|coverage|\.vite|\.turbo)(\/|$)|^\/backups(\/|$)|\/\.work-[^/]*(\/|$)|\.tar\.gz(\.enc)?(\.partial)?$|\/\.env(?!\.example$)[^/]*$|\.log$|tsconfig\.tsbuildinfo$|\/prisma\/seed\.ts$/;
  copy(BACKEND, path.join(pkg, 'backend'), (f) => !skip.test(f.slice(BACKEND.replace(/\\/g, '/').length)));
  // The server is built on the host (deploy.sh); that build writes the version history from this.
  fs.copyFileSync(path.join(ROOT, 'CHANGELOG.md'), path.join(pkg, 'backend', 'CHANGELOG.md'));
  // 1.22.4: without the web build's hidden source maps — this web root is served by the host's own web
  // server (no Error log beside it to read them), and the maps are the site's source code.
  copy(path.join(FRONTEND, 'dist'), path.join(pkg, 'public_html'), (f) => !f.endsWith('.map'));
  // The Android app, at the address the sign-in page's "Download for Android" button always uses
  // (/downloads/MICO360-Tasks.apk): uploading public_html/ publishes the new build in place, so the
  // link never changes. Build it first with build-apk.sh.
  const siteApk = path.join(TARGET.android, `MICO360-Tasks-${VERSION}.apk`);
  if (fs.existsSync(siteApk)) {
    fs.mkdirSync(path.join(pkg, 'public_html', 'downloads'), { recursive: true });
    fs.copyFileSync(siteApk, path.join(pkg, 'public_html', 'downloads', 'MICO360-Tasks.apk'));
  } else {
    console.warn(`! ${path.relative(ROOT, siteApk)} not found — the site package will not include the Android app (run build-apk.sh first).`);
  }
  copyRoomDisplayApk(path.join(pkg, 'public_html', 'downloads'), 'site package');
  copy(path.join(ROOT, 'deploy'), path.join(pkg, 'deploy'));
  fs.mkdirSync(path.join(pkg, 'docs'));
  for (const doc of ['DEPLOY-HOSTINGER.md', 'DEPLOYMENT.md', 'EMAIL.md', 'BACKUPS.md']) fs.copyFileSync(path.join(ROOT, 'docs', doc), path.join(pkg, 'docs', doc));

  // The backend's standalone lockfile (deploy.sh runs `npm ci` with it) — refreshed from the tested
  // monorepo lockfile, then shipped with the backend source.
  writeBackendLock();
  fs.copyFileSync(path.join(BACKEND, 'package-lock.json'), path.join(pkg, 'backend', 'package-lock.json'));

  fs.writeFileSync(
    path.join(pkg, 'README.txt'),
    `MICO360 Tasks ${VERSION} — server package for Hostinger (or any Linux host with Node.js 20+ and MySQL 8)
==========================================================================================

backend/      The API. Upload it as the Node.js app. Put the live settings file (environment.txt, kept
              beside this package in Installer/1-Hostinger-Web-Server) into it as ".env", then from its
              folder run:
                DB_NAME='…' DB_USER='…' DB_PASSWORD='…' ADMIN_PASSWORD='…' bash deploy.sh
              It installs, builds, creates or updates the tables, and creates the one administrator
              (khurram@prolens-team.com unless ADMIN_EMAIL says otherwise). The database starts empty:
              no test users or demo data. See docs/DEPLOY-HOSTINGER.md.
public_html/  The web app. Upload its contents (including .well-known/ and downloads/) to the site's
              web root. Merge deploy/hostinger/htaccess-security-headers.txt into the existing .htaccess.
              downloads/MICO360-Tasks.apk is the phone app: the sign-in page's "Download for Android"
              button always downloads https://task.mico360.com/downloads/MICO360-Tasks.apk. To publish a
              new build later, replace that one file (same name); the address never changes. Until the
              file is there the button says "Not available yet".
              downloads/MICO360-Room-Display.apk (when present) is the meeting-room door tablet app:
              Admin › Manage rooms → Door screens offers it. Replace it the same way for a new build.
deploy/       Reference nginx config and security headers.
docs/         Deployment, email, backups and Hostinger runbooks.

The settings file already has TRUST_PROXY=loopback, the JWT secrets, SECRETS_ENCRYPTION_KEY and
MAILJET_WEBHOOK_TOKEN. Still to add before email works: the rotated Mailjet keys
(docs/DEPLOY-HOSTINGER.md lists every setting).

Backups: every night at 02:00 the server copies the database and the uploaded files to
~/mico360-data/backups (beside UPLOAD_DIR) and keeps about five weeks of copies; administrators download
them from System Settings → Backups. Google Drive copies and restoring: docs/BACKUPS.md.

Then add an hPanel cron job, every 5 minutes (*/5), so meeting reminders, recurring tasks, reminders,
the nightly carry-forward and the nightly backup keep running even when nobody has the site open
(Hostinger may stop an idle app; a meeting reminder missed by more than 10 minutes is not sent):
  curl -fsS -o /dev/null https://task.mico360.com/api/v1/health
`,
  );
  if (fs.existsSync(path.join(pkg, 'backend', 'prisma', 'seed.ts'))) throw new Error('The demo seed must not be in the server package');
  fs.mkdirSync(TARGET.hostinger, { recursive: true });
  const zip = path.join(TARGET.hostinger, `${name}.zip`);
  zipDir(stage, zip);
  console.log(`✔ ${path.relative(ROOT, zip)} (${sizeMb(zip)} MB)`);
}

// ------------------------------------------------------------------ checksums

function writeChecksums() {
  // Every package in the environment folders, as folder/file (what `sha256sum -c` expects).
  const files = Object.values(TARGET)
    .filter((dir) => fs.existsSync(dir))
    .flatMap((dir) => fs.readdirSync(dir).filter((f) => /\.(exe|zip|apk)$/i.test(f)).map((f) => `${path.basename(dir)}/${f}`))
    .sort();
  const lines = files.map((f) => `${sha256(path.join(OUT, f))}  ${f}`);
  fs.writeFileSync(path.join(OUT, 'SHA256SUMS.txt'), lines.join('\n') + '\n');
  log('Checksums');
  console.log(lines.join('\n'));
}

const steps = { web: buildWeb, lock: writeBackendLock, windows: buildWindows, extension: buildExtension, hostinger: buildHostinger, checksums: writeChecksums };
const wanted = process.argv.slice(2);
const order = wanted.length ? wanted : Object.keys(steps);
for (const s of order) {
  if (!steps[s]) throw new Error(`Unknown step "${s}". Steps: ${Object.keys(steps).join(', ')}`);
}
console.log(`MICO360 Tasks ${VERSION} release build → ${OUT}\nstaging in ${STAGE}`);
for (const s of order) steps[s]();

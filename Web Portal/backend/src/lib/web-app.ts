import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { pageHtml, publicPathOf, sitemapXml } from './public-pages.js';

/**
 * The folder for the hosted APK that deploys keep: DOWNLOADS_DIR, else `downloads` beside the
 * uploads folder (on the live site ~/mico360-data/downloads, next to ~/mico360-data/uploads).
 */
export function downloadsDirFor(env: { UPLOAD_DIR: string; DOWNLOADS_DIR: string }, cwd: string): string {
  if (env.DOWNLOADS_DIR.trim()) return resolve(cwd, env.DOWNLOADS_DIR.trim());
  return join(dirname(resolve(cwd, env.UPLOAD_DIR)), 'downloads');
}

/**
 * Optional hosting of the built web app (WEB_ROOT) by the API server itself — used by the
 * self-contained Windows server, where no nginx sits in front. Mirrors deploy/nginx: hashed
 * assets are cached for a year, index.html is always revalidated, every page gets the same
 * security headers, and unknown client-side routes (/board/123) fall back to index.html.
 */

/**
 * Where a hosted copy of the Android app lives in the web root (the release packages put it there).
 * One address for every release: a new build replaces the file, and the sign-in page's "Download
 * for Android" button always points here (the web app's lib/android-app-link.ts says the same).
 */
export const HOSTED_APK_PATH = '/downloads/MICO360-Tasks.apk';

/** The APK's file name, in the downloads folder and in the web root's downloads/. */
const APK_FILE = HOSTED_APK_PATH.slice(HOSTED_APK_PATH.lastIndexOf('/') + 1);

/**
 * The Chrome extension, zipped by the web build into the web root's downloads/ (so every deploy
 * carries the extension of the same release); a copy in the downloads folder kept across deploys
 * wins. The footer's "Chrome extension" link points here.
 */
export const HOSTED_EXTENSION_PATH = '/downloads/MICO360-Tasks-Chrome-Extension.zip';
const EXTENSION_FILE = HOSTED_EXTENSION_PATH.slice(HOSTED_EXTENSION_PATH.lastIndexOf('/') + 1);

/**
 * The MICO360 Room Display app (the meeting-room door tablet app, Dec 2026), hosted like the phone app: one address
 * for every release (a new build replaces the file), in the downloads folder kept across deploys or the web root's
 * downloads/. Admin › Manage rooms → Door screens offers it. Before 1.42 this name was not on the list below, so a
 * copy put in the downloads folder answered 404.
 */
export const HOSTED_ROOM_DISPLAY_APK_PATH = '/downloads/MICO360-Room-Display.apk';
export const ROOM_DISPLAY_APK_FILE = HOSTED_ROOM_DISPLAY_APK_PATH.slice(HOSTED_ROOM_DISPLAY_APK_PATH.lastIndexOf('/') + 1);

/** The only files served under /downloads/. */
const DOWNLOAD_FILES = new Set([APK_FILE, EXTENSION_FILE, ROOM_DISPLAY_APK_FILE]);

/**
 * Where this server keeps the Room Display app, in the order it is served (the downloads folder first, then the web
 * root) — for /config, which says whether the site offers it and which version.
 */
export function roomDisplayApkPaths(webRoot: string | null, downloadsDir: string | null | undefined): string[] {
  return [downloadsDir ? join(downloadsDir, ROOM_DISPLAY_APK_FILE) : null, webRoot ? join(webRoot, 'downloads', ROOM_DISPLAY_APK_FILE) : null].filter(
    (p): p is string => !!p,
  );
}

/** The Room Display app's address on this site when the file is there, else null (the website then shows no link). */
export function roomDisplayAppLink(webRoot: string | null, downloadsDir: string | null | undefined): string | null {
  return roomDisplayApkPaths(webRoot, downloadsDir).some((p) => existsSync(p)) ? HOSTED_ROOM_DISPLAY_APK_PATH : null;
}

/**
 * The "Download for Android" link: the configured one, else the APK this server hosts (in the
 * downloads folder kept across deploys, or in the web root), else null (the web app then offers the
 * hosted address anyway, and asks the site whether the file is there).
 */
export function androidAppLink(configured: string, webRoot: string | null, downloadsDir?: string | null): string | null {
  if (configured.trim()) return configured.trim();
  if (downloadsDir && existsSync(join(downloadsDir, APK_FILE))) return HOSTED_APK_PATH;
  if (webRoot && existsSync(join(webRoot, ...HOSTED_APK_PATH.split('/').filter(Boolean)))) return HOSTED_APK_PATH;
  return null;
}

/** Code-hosting sites: a releases page there is not a download for the person (the website says the same). */
const CODE_HOSTING = /^https:\/\/(www\.)?(github|gitlab|bitbucket)\.(com|org)\//i;

/**
 * The apps an email can offer (a welcome email): full addresses on the site for the Android app and
 * the Chrome extension it actually has, or an https page an administrator set for the Android app.
 * An app the site doesn't offer is null, so an email never carries a link that fails.
 */
export function emailDownloadLinks(opts: { appUrl: string; androidAppUrl: string; webRoot: string | null; downloadsDir: string | null }): {
  androidAppUrl: string | null;
  extensionUrl: string | null;
} {
  const site = opts.appUrl.replace(/\/+$/, '');
  const android = androidAppLink(opts.androidAppUrl, opts.webRoot, opts.downloadsDir);
  const androidAppUrl = !android
    ? null
    : android.startsWith('/') && !android.startsWith('//')
      ? `${site}${android}`
      : /^https:\/\//i.test(android) && !CODE_HOSTING.test(android)
        ? android
        : null;
  const hasExtension =
    (opts.downloadsDir && existsSync(join(opts.downloadsDir, EXTENSION_FILE))) ||
    (opts.webRoot && existsSync(join(opts.webRoot, ...HOSTED_EXTENSION_PATH.split('/').filter(Boolean))));
  return { androidAppUrl, extensionUrl: hasExtension ? `${site}${HOSTED_EXTENSION_PATH}` : null };
}

/** Paths owned by the API; they never fall back to the web app. */
const SERVER_PREFIXES = ['/api/', '/socket.io/', '/uploads/', '/email-assets/'];

/** Host header values safe to echo into the CSP (host, IPv4, [IPv6], optional port). */
const SAFE_HOST = /^[a-z0-9.-]+(:\d{1,5})?$|^\[[0-9a-f:.]+\](:\d{1,5})?$/i;

/**
 * 1.22.4 (the Error log): where browsers send what the policy blocks — `report-uri` (Firefox, Safari)
 * and the Reporting API group `report-to` names (Chrome, Edge). The policy itself is not changed.
 */
export const CSP_REPORT_PATH = '/api/v1/client-errors/csp';
export const CSP_REPORT_GROUP = 'mico360-csp';

/** The page CSP; the realtime socket is same-origin, named explicitly for older browsers. */
export function webAppCsp(host: string | undefined): string {
  const ws = host && SAFE_HOST.test(host) ? ` ws://${host} wss://${host}` : '';
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self' data:",
    "img-src 'self' data: blob:",
    `connect-src 'self'${ws}`,
    // 1.22.4: the task panel's PDF preview is a frame of the site's own blob: copy of the file;
    // default-src 'self' refused it (scripts stay 'self' only). Training Center (owner, 11 Nov 2026): a lesson's
    // video plays in YouTube's privacy embed or Vimeo's player — exactly those two hosts, frames only (the
    // website follows YouTube through the frame's messages and bundles Vimeo's player: no script source added).
    "frame-src 'self' blob: https://www.youtube-nocookie.com https://player.vimeo.com",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "object-src 'none'",
    "form-action 'self'",
    `report-uri ${CSP_REPORT_PATH}`,
    `report-to ${CSP_REPORT_GROUP}`,
  ].join('; ');
}

/**
 * The Reporting API endpoint headers for the policy's `report-to` group: Reporting-Endpoints (current
 * browsers) and Report-To (older Chrome, which needs a full address). An unsafe Host is never echoed:
 * the endpoint is then named by its path, and Report-To is left out.
 */
export function reportingHeaders(host: string | undefined, protocol: string): Record<string, string> {
  if (!host || !SAFE_HOST.test(host)) return { 'Reporting-Endpoints': `${CSP_REPORT_GROUP}="${CSP_REPORT_PATH}"` };
  const url = `${protocol === 'https' ? 'https' : 'http'}://${host}${CSP_REPORT_PATH}`;
  return {
    'Reporting-Endpoints': `${CSP_REPORT_GROUP}="${url}"`,
    'Report-To': JSON.stringify({ group: CSP_REPORT_GROUP, max_age: 10886400, endpoints: [{ url }] }),
  };
}

/** Whether a request may be answered with index.html (a client-side route). */
export function isClientRoute(method: string, url: string): boolean {
  if (method !== 'GET' && method !== 'HEAD') return false;
  const path = url.split('?')[0]!;
  if (SERVER_PREFIXES.some((p) => path.startsWith(p) || path === p.slice(0, -1))) return false;
  // A missing file (/logo.png, /assets/x.js) is a real 404, not a page.
  const last = path.slice(path.lastIndexOf('/') + 1);
  return !last.includes('.') || last.endsWith('.html');
}

/**
 * The X-Robots-Tag for a page: null for the public pages, `noindex, nofollow` for everything else —
 * the signed-in pages, and password-recovery links (/reset carries a token in its address).
 * The web app sets the same rule in its robots meta tag; deploy/ has it for nginx and Hostinger.
 */
export function robotsTagFor(url: string): string | null {
  // The site root (it shows the sign-in page), sign-in, privacy and terms: lib/public-pages.ts.
  return publicPathOf(url) ? null : 'noindex, nofollow';
}

/** A pre-compressed copy written by the web build (see the frontend's vite.config). */
const COMPRESSED_COPY = /\.(br|gz)$/i;
/**
 * 1.22.4: the build's hidden source maps sit beside the bundle for the Error log (the server reads
 * them to show the site's own file and line) and are never served: they are the site's source code.
 */
const SOURCE_MAP = /\.map$/i;

/** Cache policy for a web-app file: hashed build assets are immutable, everything else revalidates. */
export function cacheControlFor(url: string): string {
  return url.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache';
}

function applyPageHeaders(req: FastifyRequest, reply: FastifyReply): void {
  reply.header('Content-Security-Policy', webAppCsp(req.headers.host));
  reply.header('X-Frame-Options', 'DENY');
  reply.header('X-Content-Type-Options', 'nosniff');
  // A client page's address carries its private link: never send it on as a referrer.
  reply.header('Referrer-Policy', req.url.startsWith('/client/') ? 'no-referrer' : 'strict-origin-when-cross-origin');
  reply.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  for (const [name, value] of Object.entries(reportingHeaders(req.headers.host, req.protocol))) reply.header(name, value);
}

/** Headers for a hosted download (the APK, the extension): under its own name, always checked for a newer build. */
function downloadHeaders(reply: FastifyReply, file: string): void {
  reply.header('Cache-Control', 'no-cache');
  reply.header('Content-Disposition', `attachment; filename="${file}"`);
}

/** The hosted download a request is for (its file name), or null. */
function downloadFileOf(url: string): string | null {
  const path = url.split('?')[0]!;
  if (!path.startsWith('/downloads/')) return null;
  const file = path.slice('/downloads/'.length);
  return DOWNLOAD_FILES.has(file) ? file : null;
}

/**
 * `downloadsDir`: a folder outside the web root that deploys don't replace (on Hostinger the web
 * root is rebuilt by every Git deploy). The APK there is served at HOSTED_APK_PATH before any copy
 * in the web root; nothing else in that folder is served.
 *
 * `siteUrl`: the site's own address (APP_URL), for the canonical addresses, the sitemap and link previews;
 * without it they use the address the request came to.
 */
export async function registerWebApp(app: FastifyInstance, opts: { root: string; downloadsDir?: string; siteUrl?: string }): Promise<void> {
  const { default: fastifyStatic } = await import('@fastify/static');
  if (opts.downloadsDir) {
    const roots = [opts.downloadsDir, join(opts.root, 'downloads')];
    await app.register(async (scope) => {
      await scope.register(fastifyStatic, {
        root: roots,
        prefix: '/downloads/',
        decorateReply: false,
        index: false,
        cacheControl: false,
        allowedPath: (pathName) => DOWNLOAD_FILES.has(pathName.slice(1)),
        setHeaders: (reply) => {
          const file = downloadFileOf(reply.request.url);
          if (file) downloadHeaders(reply, file);
        },
      });
    });
  }
  // The start page names the build's asset files, so it is re-read whenever a new build replaces it:
  // a web app rebuilt in place is served at once, never an old page pointing at removed files.
  const indexFile = join(opts.root, 'index.html');
  let index = { mtimeMs: statSync(indexFile).mtimeMs, html: readFileSync(indexFile, 'utf8') };
  const indexHtml = (): string => {
    try {
      const mtimeMs = statSync(indexFile).mtimeMs;
      if (mtimeMs !== index.mtimeMs) index = { mtimeMs, html: readFileSync(indexFile, 'utf8') };
    } catch {
      // Mid-deployment (the file is being replaced): keep serving the last good copy.
    }
    return index.html;
  };

  await app.register(fastifyStatic, {
    root: opts.root,
    prefix: '/',
    // /uploads/ registered the reply decorators already.
    decorateReply: false,
    // index.html is sent by the fallback below so it always gets the page headers.
    index: false,
    cacheControl: false,
    // The web build writes a .br and a .gz copy next to each large text file. A browser that accepts
    // one gets it (about a third of the bytes); when there is no copy the plain file is sent. This
    // matters where nothing in front of the API compresses for it (the Windows server install).
    preCompressed: true,
    // The copies are an encoding of a file, never a file to ask for by name; source maps are never served.
    allowedPath: (pathName) => !COMPRESSED_COPY.test(pathName) && !SOURCE_MAP.test(pathName),
    setHeaders: (reply) => {
      reply.header('Cache-Control', cacheControlFor(reply.request.url));
      // The Android app and the extension download under their own names from any link (a shared
      // one too), as nginx and the Hostinger rules send them.
      const file = downloadFileOf(reply.request.url);
      if (file) downloadHeaders(reply, file);
    },
  });

  app.addHook('onSend', async (req, reply, payload) => {
    // 1.24.7: ask browsers to forget the hosting's HTTP/3 advertisement (as app.ts does for every answer).
    reply.header('Alt-Svc', 'clear');
    const type = String(reply.getHeader('content-type') ?? '');
    // 1.23.29: the uploads route's own page (a file link that no longer works) keeps its stricter policy.
    if (type.startsWith('text/html') && !req.url.startsWith('/uploads/')) applyPageHeaders(req, reply);
    return payload;
  });

  const siteOf = (req: FastifyRequest): string => {
    if (opts.siteUrl) return opts.siteUrl.replace(/\/+$/, '');
    const host = req.headers.host;
    return host && SAFE_HOST.test(host) ? `${req.protocol}://${host}` : '';
  };
  // The public pages for search engines; robots.txt is the web root's own file with the sitemap's address added.
  app.get('/sitemap.xml', (req, reply) => reply.header('Cache-Control', 'no-cache').type('application/xml; charset=utf-8').send(sitemapXml(siteOf(req))));
  app.get('/robots.txt', (req, reply) => {
    const file = join(opts.root, 'robots.txt');
    const rules = existsSync(file) ? readFileSync(file, 'utf8').trimEnd() : 'User-agent: *\nDisallow: /api/';
    return reply.header('Cache-Control', 'no-cache').type('text/plain; charset=utf-8').send(`${rules}\n\nSitemap: ${siteOf(req)}/sitemap.xml\n`);
  });

  const sendIndex = (req: FastifyRequest, reply: FastifyReply) => {
    const robots = robotsTagFor(req.url);
    if (robots) reply.header('X-Robots-Tag', robots);
    return reply.code(200).header('Cache-Control', 'no-cache').type('text/html; charset=utf-8').send(pageHtml(indexHtml(), req.url, siteOf(req)));
  };

  // The static wildcard would answer "/" with a directory 403.
  app.get('/', (req, reply) => sendIndex(req, reply));

  app.setNotFoundHandler((req, reply) => {
    if (isClientRoute(req.method, req.url)) return sendIndex(req, reply);
    return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Not found.' } });
  });
}

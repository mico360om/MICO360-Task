import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { brotliCompressSync, brotliDecompressSync, gzipSync, gunzipSync } from 'node:zlib';
import Fastify, { type FastifyInstance } from 'fastify';
import { registerWebApp, isClientRoute, webAppCsp, cacheControlFor, androidAppLink, robotsTagFor, HOSTED_APK_PATH, HOSTED_EXTENSION_PATH, HOSTED_ROOM_DISPLAY_APK_PATH, downloadsDirFor, emailDownloadLinks, roomDisplayApkPaths, roomDisplayAppLink } from './web-app';

describe('isClientRoute', () => {
  it('accepts page routes and rejects server paths, files and non-GET requests', () => {
    expect(isClientRoute('GET', '/')).toBe(true);
    expect(isClientRoute('GET', '/projects/abc/board?x=1')).toBe(true);
    expect(isClientRoute('HEAD', '/dashboard')).toBe(true);
    expect(isClientRoute('GET', '/index.html')).toBe(true);
    expect(isClientRoute('GET', '/api/v1/nope')).toBe(false);
    expect(isClientRoute('GET', '/api')).toBe(false);
    expect(isClientRoute('GET', '/uploads/missing.png')).toBe(false);
    expect(isClientRoute('GET', '/socket.io/')).toBe(false);
    expect(isClientRoute('GET', '/assets/missing.js')).toBe(false);
    expect(isClientRoute('POST', '/dashboard')).toBe(false);
  });
});

describe('webAppCsp', () => {
  it('names the same-origin socket for a normal host', () => {
    expect(webAppCsp('192.168.1.20:4000')).toContain("connect-src 'self' ws://192.168.1.20:4000 wss://192.168.1.20:4000");
    expect(webAppCsp('[::1]:4000')).toContain('ws://[::1]:4000');
  });

  it('allows styles and fonts from the app itself only (the fonts are bundled, no other site is asked)', () => {
    const csp = webAppCsp('task.example.com');
    expect(csp).toContain("style-src 'self' 'unsafe-inline';");
    expect(csp).toContain("font-src 'self' data:;");
    expect(csp).not.toMatch(/googleapis|gstatic/);
  });

  it('1.22.4: exactly as strict as before — plus the site’s own blob: frames (the PDF preview) — and tells the server what it blocks', () => {
    expect(webAppCsp('task.mico360.com')).toBe(
      [
        "default-src 'self'",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline'",
        "font-src 'self' data:",
        "img-src 'self' data: blob:",
        "connect-src 'self' ws://task.mico360.com wss://task.mico360.com",
        "frame-src 'self' blob: https://www.youtube-nocookie.com https://player.vimeo.com",
        "frame-ancestors 'none'",
        "base-uri 'self'",
        "object-src 'none'",
        "form-action 'self'",
        'report-uri /api/v1/client-errors/csp',
        'report-to mico360-csp',
      ].join('; '),
    );
  });

  it('Training Center: lesson videos may be framed from exactly YouTube’s privacy embed and Vimeo’s player — no other frame or script source', () => {
    const csp = webAppCsp('task.mico360.com');
    const frame = csp.split('; ').find((d) => d.startsWith('frame-src '));
    expect(frame).toBe("frame-src 'self' blob: https://www.youtube-nocookie.com https://player.vimeo.com");
    expect(csp).toContain("script-src 'self';");
    expect(csp.replace(' https://www.youtube-nocookie.com https://player.vimeo.com', '')).not.toMatch(/youtube|ytimg|vimeo/);
  });

  // Installable website: the policy needs no change for it — the manifest (manifest-src falls back to
  // default-src), its icons (img-src) and the service worker (worker-src → script-src) are all 'self'.
  it('allows the site’s own manifest, icons and service worker, and nothing from elsewhere for them', () => {
    const directives = new Map(webAppCsp('task.mico360.com').split('; ').map((d) => [d.split(' ')[0]!, d.split(' ').slice(1)]));
    expect(directives.has('manifest-src')).toBe(false);
    expect(directives.get('default-src')).toEqual(["'self'"]);
    expect(directives.get('img-src')).toContain("'self'");
    expect(directives.has('worker-src')).toBe(false);
    expect(directives.has('child-src')).toBe(false);
    expect(directives.get('script-src')).toEqual(["'self'"]);
  });

  it('never echoes an unsafe Host header', () => {
    const csp = webAppCsp("evil.example; script-src 'unsafe-inline'");
    expect(csp).toContain("connect-src 'self';");
    expect(csp).not.toContain('evil');
    expect(webAppCsp(undefined)).toContain("connect-src 'self';");
  });
});

describe('cacheControlFor', () => {
  it('caches hashed assets for a year and revalidates everything else', () => {
    expect(cacheControlFor('/assets/index-abc123.js')).toBe('public, max-age=31536000, immutable');
    expect(cacheControlFor('/favicon.ico')).toBe('no-cache');
    // The service worker must be checked on every visit (a new one, or its kill switch, is picked up at once).
    expect(cacheControlFor('/sw.js')).toBe('no-cache');
  });
});

describe('robotsTagFor — search engines may list the public pages only', () => {
  it('lets the sign-in, privacy and terms pages (and the site root) be indexed', () => {
    for (const url of ['/', '/login', '/login/', '/login?next=1', '/privacy', '/terms']) expect(robotsTagFor(url), url).toBeNull();
  });

  it('keeps every other page out of search results, including password-reset links', () => {
    for (const url of ['/dashboard', '/board?project=p1', '/projects/p1', '/admin/users', '/reset?token=secret', '/forgot', '/login/extra', '/index.html', '/anything-new']) {
      expect(robotsTagFor(url), url).toBe('noindex, nofollow');
    }
  });
});

describe('androidAppLink', () => {
  it('prefers the configured link, then an APK the web root hosts, else none', () => {
    const root = mkdtempSync(join(tmpdir(), 'webapp-apk-'));
    try {
      expect(androidAppLink(' https://play.google.com/x ', root)).toBe('https://play.google.com/x');
      expect(androidAppLink('', root)).toBeNull();
      expect(androidAppLink('', null)).toBeNull();
      mkdirSync(join(root, 'downloads'));
      writeFileSync(join(root, 'downloads', 'MICO360-Tasks.apk'), 'PK');
      expect(androidAppLink('', root)).toBe(HOSTED_APK_PATH);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('emailDownloadLinks — the apps a welcome email offers', () => {
  it('full addresses on the site for the files it hosts, and nothing for a file it doesn’t have', () => {
    const root = mkdtempSync(join(tmpdir(), 'webapp-mail-'));
    const kept = mkdtempSync(join(tmpdir(), 'webapp-kept-'));
    try {
      const links = () => emailDownloadLinks({ appUrl: 'https://task.mico360.test/', androidAppUrl: '', webRoot: root, downloadsDir: kept });
      expect(links()).toEqual({ androidAppUrl: null, extensionUrl: null });
      mkdirSync(join(root, 'downloads'));
      writeFileSync(join(root, 'downloads', 'MICO360-Tasks-Chrome-Extension.zip'), 'PK');
      expect(links()).toEqual({ androidAppUrl: null, extensionUrl: 'https://task.mico360.test/downloads/MICO360-Tasks-Chrome-Extension.zip' });
      writeFileSync(join(kept, 'MICO360-Tasks.apk'), 'PK');
      expect(links().androidAppUrl).toBe('https://task.mico360.test/downloads/MICO360-Tasks.apk');
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(kept, { recursive: true, force: true });
    }
  });

  it('an https address an administrator set for the Android app is used as it is; a code-hosting page is not', () => {
    const base = { appUrl: 'https://task.mico360.test', webRoot: null, downloadsDir: null };
    expect(emailDownloadLinks({ ...base, androidAppUrl: 'https://play.google.com/store/apps/details?id=x' }).androidAppUrl).toBe('https://play.google.com/store/apps/details?id=x');
    expect(emailDownloadLinks({ ...base, androidAppUrl: 'https://github.com/x/y/releases' }).androidAppUrl).toBeNull();
    expect(emailDownloadLinks({ ...base, androidAppUrl: 'http://insecure.test/app.apk' }).androidAppUrl).toBeNull();
  });
});

describe('registerWebApp', () => {
  const BIG_JS = `console.log(${JSON.stringify('x'.repeat(4000))})`;
  let root: string;
  let app: FastifyInstance;

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'webapp-'));
    mkdirSync(join(root, 'assets'));
    writeFileSync(join(root, 'index.html'), '<!doctype html><title>MICO360</title><div id="root"></div>');
    writeFileSync(join(root, 'assets', 'app-abc123.js'), 'console.log(1)');
    // The build also writes compressed copies of the large files.
    writeFileSync(join(root, 'assets', 'big-def456.js'), BIG_JS);
    writeFileSync(join(root, 'assets', 'big-def456.js.br'), brotliCompressSync(Buffer.from(BIG_JS)));
    writeFileSync(join(root, 'assets', 'big-def456.js.gz'), gzipSync(Buffer.from(BIG_JS)));
    writeFileSync(join(root, 'robots.txt'), ['User-agent: *', 'Disallow: /api/', ''].join(String.fromCharCode(10)));
    mkdirSync(join(root, 'downloads'));
    writeFileSync(join(root, 'downloads', 'MICO360-Tasks.apk'), Buffer.from('PK-apk-bytes-v1'));
    app = Fastify();
    app.get('/api/v1/health', async () => ({ data: { status: 'ok' } }));
    await registerWebApp(app, { root });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  });

  it('serves index.html at / with the page security headers', async () => {
    const res = await app.inject({ method: 'GET', url: '/', headers: { host: 'localhost:4000' } });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/^text\/html/);
    expect(res.body).toContain('<div id="root">');
    expect(res.headers['cache-control']).toBe('no-cache');
    expect(res.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(res.headers['content-security-policy']).toContain('ws://localhost:4000');
    expect(res.headers['x-frame-options']).toBe('DENY');
  });

  it('1.22.4: every page names where the browser sends what the security policy blocks', async () => {
    const res = await app.inject({ method: 'GET', url: '/dashboard', headers: { host: 'localhost:4000' } });
    expect(res.headers['content-security-policy']).toContain('report-uri /api/v1/client-errors/csp; report-to mico360-csp');
    expect(res.headers['reporting-endpoints']).toBe('mico360-csp="http://localhost:4000/api/v1/client-errors/csp"');
    expect(JSON.parse(String(res.headers['report-to']))).toEqual({ group: 'mico360-csp', max_age: 10886400, endpoints: [{ url: 'http://localhost:4000/api/v1/client-errors/csp' }] });
    // An unsafe Host is never echoed: the endpoint is then named by its path only, and Report-To (which needs a full address) is left out.
    const odd = await app.inject({ method: 'GET', url: '/dashboard', headers: { host: 'evil"example' } });
    expect(odd.headers['reporting-endpoints']).toBe('mico360-csp="/api/v1/client-errors/csp"');
    expect(odd.headers['report-to']).toBeUndefined();
  });

  it('1.22.4: the hidden source maps are never served (404), compressed copies neither', async () => {
    writeFileSync(join(root, 'assets', 'app-abc123.js.map'), '{"version":3,"sources":["../../src/secret.ts"],"mappings":""}');
    writeFileSync(join(root, 'assets', 'app-abc123.js.map.br'), brotliCompressSync(Buffer.from('{"version":3}')));
    for (const url of ['/assets/app-abc123.js.map', '/assets/app-abc123.js.map?x=1', '/assets/app-abc123.js.map.br', '/assets/missing.js.map']) {
      const res = await app.inject({ method: 'GET', url, headers: { 'accept-encoding': 'br, gzip' } });
      expect(res.statusCode, url).toBe(404);
      expect(res.body, url).not.toContain('sources');
      expect(res.headers['content-type'], url).not.toMatch(/html/);
    }
    // Another letter case: refused too (403 on a disk that ignores case, as for any file there; 404 on Linux).
    const upper = await app.inject({ method: 'GET', url: '/assets/APP-ABC123.JS.MAP' });
    expect([403, 404]).toContain(upper.statusCode);
    expect(upper.body).not.toContain('sources');
    // The bundle itself is still served.
    expect((await app.inject({ method: 'GET', url: '/assets/app-abc123.js' })).statusCode).toBe(200);
  });

  it('serves the new index.html after the web app is rebuilt in place, without a restart', async () => {
    const indexFile = join(root, 'index.html');
    const original = '<!doctype html><title>MICO360</title><div id="root"></div>';
    try {
      // A new build writes new asset names into index.html (and removes the old assets).
      writeFileSync(indexFile, '<!doctype html><title>MICO360</title><div id="root"></div><script src="/assets/app-new999.js"></script>');
      const later = new Date(Date.now() + 5000);
      utimesSync(indexFile, later, later);
      for (const url of ['/', '/dashboard']) {
        const res = await app.inject({ method: 'GET', url, headers: { host: 'localhost:4000' } });
        expect(res.body).toContain('app-new999.js');
      }
    } finally {
      writeFileSync(indexFile, original);
    }
  });

  it('1.24.7: pages and the build file ask browsers to forget the hosting’s HTTP/3 advertisement (Alt-Svc: clear)', async () => {
    for (const url of ['/', '/login', '/board']) {
      const res = await app.inject({ method: 'GET', url, headers: { host: 'localhost:4000' } });
      expect(res.headers['alt-svc'], url).toBe('clear');
    }
  });

  it('a client page (its link carries a token) is never indexed and never sent as a referrer', async () => {
    const url = '/client/AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcde';
    const res = await app.inject({ method: 'GET', url, headers: { host: 'localhost:4000' } });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('<div id="root">');
    expect(res.headers['x-robots-tag']).toBe('noindex, nofollow');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(res.headers['x-frame-options']).toBe('DENY');
    // Other pages keep the usual policy.
    expect((await app.inject({ method: 'GET', url: '/dashboard' })).headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
  });

  it('marks private pages noindex and leaves the public pages indexable', async () => {
    for (const url of ['/dashboard', '/projects/p1/board', '/reset?token=abc']) {
      expect((await app.inject({ method: 'GET', url })).headers['x-robots-tag'], url).toBe('noindex, nofollow');
    }
    for (const url of ['/', '/login', '/privacy', '/terms']) {
      expect((await app.inject({ method: 'GET', url })).headers['x-robots-tag'], url).toBeUndefined();
    }
  });

  it('serves the hosted Android app as a download at its one address, always checked for a newer build', async () => {
    const res = await app.inject({ method: 'GET', url: HOSTED_APK_PATH });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/vnd.android.package-archive');
    expect(res.headers['content-disposition']).toBe('attachment; filename="MICO360-Tasks.apk"');
    expect(res.headers['cache-control']).toBe('no-cache');
    expect(res.rawPayload.toString()).toBe('PK-apk-bytes-v1');
    // A new release replaces the file in place: the same address serves the new bytes.
    writeFileSync(join(root, 'downloads', 'MICO360-Tasks.apk'), Buffer.from('PK-apk-bytes-v2-newer'));
    const next = await app.inject({ method: 'GET', url: HOSTED_APK_PATH });
    expect(next.rawPayload.toString()).toBe('PK-apk-bytes-v2-newer');
    const head = await app.inject({ method: 'HEAD', url: HOSTED_APK_PATH });
    expect(head.statusCode).toBe(200);
  });

  it('serves the Chrome extension the web build carries as a download too', async () => {
    writeFileSync(join(root, 'downloads', 'MICO360-Tasks-Chrome-Extension.zip'), Buffer.from('PK-ext-bytes'));
    const res = await app.inject({ method: 'GET', url: HOSTED_EXTENSION_PATH });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-disposition']).toBe('attachment; filename="MICO360-Tasks-Chrome-Extension.zip"');
    expect(res.headers['cache-control']).toBe('no-cache');
    expect(res.rawPayload.toString()).toBe('PK-ext-bytes');
  });

  // Installable website (13 Nov 2026): the manifest, its icons and the offline page are plain files of the
  // web build. The manifest is sent as a manifest and every one is checked for a newer copy (not
  // fingerprinted); the offline page gets the page security headers like any page.
  it('serves the web app manifest, its icons and the offline page', async () => {
    mkdirSync(join(root, 'icons'), { recursive: true });
    writeFileSync(join(root, 'manifest.webmanifest'), '{"name":"MICO360 Tasks"}');
    writeFileSync(join(root, 'icons', 'icon-192.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    writeFileSync(join(root, 'apple-touch-icon.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    writeFileSync(join(root, 'offline.html'), '<!doctype html><title>You’re offline</title>');
    const manifest = await app.inject({ method: 'GET', url: '/manifest.webmanifest' });
    expect(manifest.statusCode).toBe(200);
    expect(manifest.headers['content-type']).toMatch(/^application\/manifest\+json/);
    expect(manifest.headers['cache-control']).toBe('no-cache');
    expect(JSON.parse(manifest.body)).toEqual({ name: 'MICO360 Tasks' });
    for (const url of ['/icons/icon-192.png', '/apple-touch-icon.png']) {
      const icon = await app.inject({ method: 'GET', url });
      expect(icon.statusCode, url).toBe(200);
      expect(icon.headers['content-type'], url).toBe('image/png');
      expect(icon.headers['cache-control'], url).toBe('no-cache');
    }
    const offline = await app.inject({ method: 'GET', url: '/offline.html', headers: { host: 'localhost:4000' } });
    expect(offline.statusCode).toBe(200);
    expect(offline.body).toContain('You’re offline');
    expect(offline.headers['content-security-policy']).toContain("script-src 'self'");
    expect(offline.headers['x-frame-options']).toBe('DENY');
    // A missing icon is a real 404, never the app's page.
    const missing = await app.inject({ method: 'GET', url: '/icons/nope.png' });
    expect(missing.statusCode).toBe(404);
    expect(missing.headers['content-type']).not.toMatch(/html/);
  });

  it('serves robots.txt from the web root as plain text', async () => {
    const res = await app.inject({ method: 'GET', url: '/robots.txt' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/^text\/plain/);
    expect(res.body).toContain('Disallow: /api/');
    expect(res.body).toMatch(/^Sitemap: https?:\/\/[^/]+\/sitemap\.xml$/m);
  });

  it('serves the sitemap, and the site’s own address (APP_URL) wins over the one asked for', async () => {
    const map = await app.inject({ method: 'GET', url: '/sitemap.xml' });
    expect(map.statusCode).toBe(200);
    expect(map.headers['content-type']).toMatch(/^application\/xml/);
    const own = Fastify();
    await registerWebApp(own, { root, siteUrl: 'https://task.example/' });
    await own.ready();
    const get = async (url: string) => (await own.inject({ method: 'GET', url, headers: { host: 'other.example' } })).body;
    expect(await get('/robots.txt')).toContain('Sitemap: https://task.example/sitemap.xml');
    expect(await get('/sitemap.xml')).toContain('<loc>https://task.example/login</loc>');
    expect(await get('/privacy')).not.toContain('other.example');
    await own.close();
  });

  it('falls back to index.html for client-side routes', async () => {
    const res = await app.inject({ method: 'GET', url: '/projects/p1/board' });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('<div id="root">');
  });

  it('serves hashed assets with a long cache lifetime', async () => {
    const res = await app.inject({ method: 'GET', url: '/assets/app-abc123.js' });
    expect(res.statusCode).toBe(200);
    expect(res.body).toBe('console.log(1)');
    expect(res.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(res.headers['content-security-policy']).toBeUndefined();
  });

  it('sends the compressed copy of an asset to browsers that accept it', async () => {
    const br = await app.inject({ method: 'GET', url: '/assets/big-def456.js', headers: { 'accept-encoding': 'gzip, deflate, br' } });
    expect(br.statusCode).toBe(200);
    expect(br.headers['content-encoding']).toBe('br');
    expect(br.headers['content-type']).toContain('javascript');
    expect(br.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(String(br.headers.vary)).toMatch(/accept-encoding/i);
    expect(br.rawPayload.length).toBeLessThan(BIG_JS.length / 4);
    expect(brotliDecompressSync(br.rawPayload).toString()).toBe(BIG_JS);

    const gz = await app.inject({ method: 'GET', url: '/assets/big-def456.js', headers: { 'accept-encoding': 'gzip' } });
    expect(gz.headers['content-encoding']).toBe('gzip');
    expect(gunzipSync(gz.rawPayload).toString()).toBe(BIG_JS);
  });

  it('sends the plain file when the browser accepts no compression, or no compressed copy exists', async () => {
    const plain = await app.inject({ method: 'GET', url: '/assets/big-def456.js' });
    expect(plain.headers['content-encoding']).toBeUndefined();
    expect(plain.body).toBe(BIG_JS);

    const small = await app.inject({ method: 'GET', url: '/assets/app-abc123.js', headers: { 'accept-encoding': 'gzip, br' } });
    expect(small.statusCode).toBe(200);
    expect(small.headers['content-encoding']).toBeUndefined();
    expect(small.body).toBe('console.log(1)');
  });

  it('never offers the compressed copies as downloads of their own', async () => {
    const res = await app.inject({ method: 'GET', url: '/assets/big-def456.js.br' });
    expect(res.statusCode).toBe(404);
  });

  it('keeps API routes working and answers unknown API paths and files with a JSON 404', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/v1/health' })).json()).toEqual({ data: { status: 'ok' } });
    for (const url of ['/api/v1/nope', '/assets/missing.js']) {
      const res = await app.inject({ method: 'GET', url });
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: { code: 'NOT_FOUND', message: 'Not found.' } });
    }
  });

  it('does not serve files outside the web root', async () => {
    const res = await app.inject({ method: 'GET', url: '/..%2f..%2fpackage.json' });
    expect(res.statusCode).not.toBe(200);
  });
});

describe('the Android app in a downloads folder kept across deploys', () => {
  // A Git deploy rebuilds the web root, so the APK is kept in its own folder (beside the uploads)
  // and served at the same address, before any copy the web root carries.
  const site = () => {
    const base = mkdtempSync(join(tmpdir(), 'webapp-dl-'));
    const root = join(base, 'dist');
    const downloads = join(base, 'downloads');
    mkdirSync(root);
    mkdirSync(downloads);
    writeFileSync(join(root, 'index.html'), '<!doctype html><div id="root"></div>');
    return { base, root, downloads };
  };
  const serve = async (root: string, downloadsDir: string) => {
    const app = Fastify();
    await registerWebApp(app, { root, downloadsDir });
    await app.ready();
    return app;
  };

  it('serves the APK from the downloads folder, as a download, before the web root’s copy', async () => {
    const { base, root, downloads } = site();
    mkdirSync(join(root, 'downloads'));
    writeFileSync(join(root, 'downloads', 'MICO360-Tasks.apk'), Buffer.from('PK-in-the-build'));
    writeFileSync(join(downloads, 'MICO360-Tasks.apk'), Buffer.from('PK-kept-across-deploys'));
    const app = await serve(root, downloads);
    try {
      const res = await app.inject({ method: 'GET', url: HOSTED_APK_PATH });
      expect(res.statusCode).toBe(200);
      expect(res.rawPayload.toString()).toBe('PK-kept-across-deploys');
      expect(res.headers['content-type']).toBe('application/vnd.android.package-archive');
      expect(res.headers['content-disposition']).toBe('attachment; filename="MICO360-Tasks.apk"');
      expect(res.headers['cache-control']).toBe('no-cache');
      expect((await app.inject({ method: 'HEAD', url: HOSTED_APK_PATH })).statusCode).toBe(200);
      // A part of it (a resumed download on a phone).
      const part = await app.inject({ method: 'GET', url: HOSTED_APK_PATH, headers: { range: 'bytes=0-1' } });
      expect(part.statusCode).toBe(206);
      expect(part.rawPayload.toString()).toBe('PK');
    } finally {
      await app.close();
      rmSync(base, { recursive: true, force: true });
    }
  });

  it('without one there, the web root’s copy is served; with neither, a JSON 404', async () => {
    const { base, root, downloads } = site();
    const app = await serve(root, downloads);
    try {
      const none = await app.inject({ method: 'HEAD', url: HOSTED_APK_PATH });
      expect(none.statusCode).toBe(404);
      mkdirSync(join(root, 'downloads'));
      writeFileSync(join(root, 'downloads', 'MICO360-Tasks.apk'), Buffer.from('PK-in-the-build'));
      const res = await app.inject({ method: 'GET', url: HOSTED_APK_PATH });
      expect(res.statusCode).toBe(200);
      expect(res.rawPayload.toString()).toBe('PK-in-the-build');
    } finally {
      await app.close();
      rmSync(base, { recursive: true, force: true });
    }
  });

  it('a file uploaded while the server runs is served at once (no restart)', async () => {
    const { base, root, downloads } = site();
    const app = await serve(root, downloads);
    try {
      writeFileSync(join(downloads, 'MICO360-Tasks.apk'), Buffer.from('PK-uploaded-later'));
      const res = await app.inject({ method: 'GET', url: HOSTED_APK_PATH });
      expect(res.rawPayload.toString()).toBe('PK-uploaded-later');
    } finally {
      await app.close();
      rmSync(base, { recursive: true, force: true });
    }
  });

  it('serves nothing else from the downloads folder, and nothing outside it', async () => {
    const { base, root, downloads } = site();
    writeFileSync(join(downloads, 'notes.txt'), 'private');
    writeFileSync(join(base, 'secret.txt'), 'private');
    const app = await serve(root, downloads);
    try {
      for (const url of ['/downloads/notes.txt', '/downloads/..%2fsecret.txt']) {
        expect((await app.inject({ method: 'GET', url })).statusCode, url).toBe(404);
      }
    } finally {
      await app.close();
      rmSync(base, { recursive: true, force: true });
    }
  });

  it('serves the Chrome extension the web build carries, as a download (a copy in the downloads folder wins)', async () => {
    const { base, root, downloads } = site();
    mkdirSync(join(root, 'downloads'));
    writeFileSync(join(root, 'downloads', 'MICO360-Tasks-Chrome-Extension.zip'), Buffer.from('PK-ext-in-the-build'));
    const app = await serve(root, downloads);
    try {
      const res = await app.inject({ method: 'GET', url: HOSTED_EXTENSION_PATH });
      expect(res.statusCode).toBe(200);
      expect(res.rawPayload.toString()).toBe('PK-ext-in-the-build');
      expect(res.headers['content-type']).toBe('application/zip');
      expect(res.headers['content-disposition']).toBe('attachment; filename="MICO360-Tasks-Chrome-Extension.zip"');
      expect(res.headers['cache-control']).toBe('no-cache');
      writeFileSync(join(downloads, 'MICO360-Tasks-Chrome-Extension.zip'), Buffer.from('PK-ext-kept'));
      expect((await app.inject({ method: 'GET', url: HOSTED_EXTENSION_PATH })).rawPayload.toString()).toBe('PK-ext-kept');
    } finally {
      await app.close();
      rmSync(base, { recursive: true, force: true });
    }
  });

  it('androidAppLink finds the APK in the downloads folder too', () => {
    const { base, root, downloads } = site();
    try {
      expect(androidAppLink('', root, downloads)).toBeNull();
      writeFileSync(join(downloads, 'MICO360-Tasks.apk'), 'PK');
      expect(androidAppLink('', root, downloads)).toBe(HOSTED_APK_PATH);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  // Room Display 1.3.0 (16 Dec 2026): the door tablet app's file was not on the list of downloads, so a copy put in
  // the downloads folder (or the web root's downloads/) answered 404. It is served like the phone app now.
  it('serves the Room Display app from the downloads folder, as a download, before the web root’s copy', async () => {
    const { base, root, downloads } = site();
    const app = await serve(root, downloads);
    try {
      expect(HOSTED_ROOM_DISPLAY_APK_PATH).toBe('/downloads/MICO360-Room-Display.apk');
      expect((await app.inject({ method: 'HEAD', url: HOSTED_ROOM_DISPLAY_APK_PATH })).statusCode).toBe(404);
      mkdirSync(join(root, 'downloads'));
      writeFileSync(join(root, 'downloads', 'MICO360-Room-Display.apk'), Buffer.from('PK-door-in-the-build'));
      expect((await app.inject({ method: 'GET', url: HOSTED_ROOM_DISPLAY_APK_PATH })).rawPayload.toString()).toBe('PK-door-in-the-build');
      // Uploaded while the server runs: served at once, under its own name, always checked for a newer build.
      writeFileSync(join(downloads, 'MICO360-Room-Display.apk'), Buffer.from('PK-door-kept'));
      const res = await app.inject({ method: 'GET', url: HOSTED_ROOM_DISPLAY_APK_PATH });
      expect(res.statusCode).toBe(200);
      expect(res.rawPayload.toString()).toBe('PK-door-kept');
      expect(res.headers['content-type']).toBe('application/vnd.android.package-archive');
      expect(res.headers['content-disposition']).toBe('attachment; filename="MICO360-Room-Display.apk"');
      expect(res.headers['cache-control']).toBe('no-cache');
      // Other names stay refused (an old versioned file name is not served).
      writeFileSync(join(downloads, 'MICO360-Room-Display-1.2.0.apk'), Buffer.from('PK-old'));
      expect((await app.inject({ method: 'GET', url: '/downloads/MICO360-Room-Display-1.2.0.apk' })).statusCode).toBe(404);
    } finally {
      await app.close();
      rmSync(base, { recursive: true, force: true });
    }
  });

  it('the web root alone (the Windows office server) serves the Room Display app too', async () => {
    const { base, root } = site();
    mkdirSync(join(root, 'downloads'));
    writeFileSync(join(root, 'downloads', 'MICO360-Room-Display.apk'), Buffer.from('PK-door'));
    const app = Fastify();
    await registerWebApp(app, { root });
    await app.ready();
    try {
      const res = await app.inject({ method: 'GET', url: HOSTED_ROOM_DISPLAY_APK_PATH });
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-disposition']).toBe('attachment; filename="MICO360-Room-Display.apk"');
    } finally {
      await app.close();
      rmSync(base, { recursive: true, force: true });
    }
  });

  it('roomDisplayAppLink says whether the site has the Room Display app (downloads folder or web root)', () => {
    const { base, root, downloads } = site();
    try {
      expect(roomDisplayApkPaths(root, downloads)).toEqual([join(downloads, 'MICO360-Room-Display.apk'), join(root, 'downloads', 'MICO360-Room-Display.apk')]);
      expect(roomDisplayApkPaths(null, null)).toEqual([]);
      expect(roomDisplayAppLink(root, downloads)).toBeNull();
      mkdirSync(join(root, 'downloads'));
      writeFileSync(join(root, 'downloads', 'MICO360-Room-Display.apk'), 'PK');
      expect(roomDisplayAppLink(root, downloads)).toBe(HOSTED_ROOM_DISPLAY_APK_PATH);
      rmSync(join(root, 'downloads'), { recursive: true });
      writeFileSync(join(downloads, 'MICO360-Room-Display.apk'), 'PK');
      expect(roomDisplayAppLink(null, downloads)).toBe(HOSTED_ROOM_DISPLAY_APK_PATH);
      // The phone app's link is not the door app's.
      expect(androidAppLink('', root, downloads)).toBeNull();
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });
});

describe('downloadsDirFor — where the kept APK lives', () => {
  it('beside the uploads folder (which deploys keep), so no new setting is needed on a live site', () => {
    expect(downloadsDirFor({ UPLOAD_DIR: '/home/u1/mico360-data/uploads', DOWNLOADS_DIR: '' }, '/app')).toBe(resolve('/home/u1/mico360-data/downloads'));
    expect(downloadsDirFor({ UPLOAD_DIR: 'uploads', DOWNLOADS_DIR: '' }, '/app/backend')).toBe(resolve('/app/backend/downloads'));
  });
  it('DOWNLOADS_DIR, when set, wins', () => {
    expect(downloadsDirFor({ UPLOAD_DIR: '/data/uploads', DOWNLOADS_DIR: '/srv/apk' }, '/app')).toBe(resolve('/srv/apk'));
    expect(downloadsDirFor({ UPLOAD_DIR: '/data/uploads', DOWNLOADS_DIR: 'files' }, '/app')).toBe(resolve('/app/files'));
  });
});

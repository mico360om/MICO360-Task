import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { CLIENT_ROUTE_CLASSES, clientMayCall, clientRouteClass, routeKeyOf, staffMayCall } from './client-route-table';
import { ROUTE_CLASSES } from '../companies/route-classes';

// Client accounts (1.23): every route the server registers has one client class — deny by default.
// The source is scanned like the companies table (route-classes.test.ts), so a portal route can't be
// added without its row, and nothing a client may call can appear without being reviewed here.
const SRC = resolve(__dirname, '..', '..');
function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return sourceFiles(p);
    return p.endsWith('.ts') && !p.endsWith('.test.ts') ? [p] : [];
  });
}
const FILES = [...sourceFiles(join(SRC, 'modules')), join(SRC, 'app.ts'), join(SRC, 'server.ts'), join(SRC, 'lib', 'web-app.ts')];
const ROUTE = /\b(?:app|api)\.(get|post|put|patch|delete)\(\s*(['`])([^'`]+)\2/g;
const found = FILES.flatMap((file) =>
  [...readFileSync(file, 'utf8').matchAll(ROUTE)].map((m) => ({ key: `${m[1]!.toUpperCase()} ${m[3]}`, file: relative(SRC, file).split(sep).join('/') })),
);
const scanned = found.map((r) => r.key);

/** Every route a client account may call besides the portal itself, reviewed one by one. */
const REVIEWED_BOTH = [
  'POST /users/me/password',
  // Arabic version, stage G: the portal's language (the ع button) is saved on the client's own account.
  'GET /users/me/preferences',
  'PUT /users/me/preferences',
  // 1.23 integration: the Error log's reports come from every page's browser — a client's portal pages too.
  'POST /client-errors',
  'POST /client-errors/csp',
];

describe('Client route table (deny by default)', () => {
  it('the scan finds the routes', () => {
    expect(scanned.length).toBeGreaterThan(250);
    expect(scanned).toContain('GET /portal/me');
  });

  it('every route the server registers has a client class', () => {
    const unclassified = found.filter((r) => clientRouteClass(r.key) === undefined).map((r) => `${r.key}  (${r.file})`);
    expect(unclassified).toEqual([]);
  });

  it('every row of the table names a route that exists', () => {
    expect(Object.keys(CLIENT_ROUTE_CLASSES).filter((k) => !scanned.includes(k))).toEqual([]);
  });

  it('every portal route is in the table as a client route, and only portal routes are', () => {
    const portal = scanned.filter((k) => k.split(' ')[1]!.startsWith('/portal'));
    expect(portal.length).toBeGreaterThan(5);
    expect(portal.filter((k) => CLIENT_ROUTE_CLASSES[k] !== 'client')).toEqual([]);
    expect(Object.entries(CLIENT_ROUTE_CLASSES).filter(([k, c]) => c === 'client' && !k.split(' ')[1]!.startsWith('/portal')).map(([k]) => k)).toEqual([]);
  });

  it('a client may call only the reviewed routes outside the portal', () => {
    const both = Object.entries(CLIENT_ROUTE_CLASSES).filter(([, c]) => c === 'both').map(([k]) => k).sort();
    expect(both).toEqual([...REVIEWED_BOTH].sort());
  });

  it('public routes are the companies table’s public (and door-screen) routes; everything else defaults to staff', () => {
    for (const key of scanned) {
      const cls = clientRouteClass(key);
      if (key in CLIENT_ROUTE_CLASSES) continue;
      expect(cls).toBe(ROUTE_CLASSES[key] === 'public' || ROUTE_CLASSES[key] === 'device' ? 'public' : 'staff');
    }
    // 1.28: a door screen's routes never look at a session (its device token) — and a client can't call them.
    expect(clientRouteClass('GET /door/status')).toBe('public');
    expect(clientMayCall('GET /door/status')).toBe(false);
    expect(clientRouteClass('GET /rooms')).toBe('staff');
    expect(clientRouteClass('GET /projects')).toBe('staff');
    expect(clientRouteClass('GET /users/directory')).toBe('staff');
    expect(clientRouteClass('GET /tasks/:id/comments')).toBe('staff');
    expect(clientRouteClass('POST /auth/login')).toBe('public');
    expect(clientRouteClass('GET /client/view')).toBe('public');
  });

  it('an unknown route has no class, and a client may not call it', () => {
    expect(clientRouteClass('GET /made-up/:id')).toBeUndefined();
    expect(clientMayCall('GET /made-up/:id')).toBe(false);
    expect(clientMayCall('GET /reports/status.csv')).toBe(false);
    expect(clientMayCall('GET /projects')).toBe(false);
    expect(clientMayCall('POST /auth/login')).toBe(false); // public routes don't ask who is signed in
    expect(clientMayCall('GET /portal/me')).toBe(true);
    expect(clientMayCall('POST /users/me/password')).toBe(true);
    // Stage G: a client reads and saves its own language.
    expect(clientMayCall('GET /users/me/preferences')).toBe(true);
    expect(clientMayCall('PUT /users/me/preferences')).toBe(true);
    expect(staffMayCall('PUT /users/me/preferences')).toBe(true);
  });

  it('staff may call everything but the portal', () => {
    expect(staffMayCall('GET /portal/me')).toBe(false);
    expect(staffMayCall('GET /projects')).toBe(true);
    expect(staffMayCall('POST /users/me/password')).toBe(true);
    expect(staffMayCall('GET /made-up/:id')).toBe(true);
  });

  it('turns a registered route into its table key (the API prefix off)', () => {
    expect(routeKeyOf('GET', '/api/v1/portal/me')).toBe('GET /portal/me');
    expect(routeKeyOf('post', '/api/v1/users/me/password')).toBe('POST /users/me/password');
    expect(routeKeyOf('GET', '/')).toBe('GET /');
    expect(routeKeyOf('HEAD', '/api/v1/portal/me')).toBe('GET /portal/me');
  });
});

describe('1.23 integration: the other lanes’ routes and client accounts', () => {
  it('a client’s browser may report to the Error log, but never read it', () => {
    expect(clientMayCall('POST /client-errors')).toBe(true);
    expect(clientMayCall('POST /client-errors/csp')).toBe(true);
    for (const k of ['GET /error-log', 'GET /error-log/:id', 'POST /error-log/:id/fixed', 'DELETE /error-log/:id/fixed', 'POST /error-log/visit', 'DELETE /error-log/:id', 'POST /error-log/delete']) {
      expect(clientRouteClass(k), k).toBe('staff');
    }
    // Staff report too (the sign-in page and every staff page).
    expect(staffMayCall('POST /client-errors')).toBe(true);
  });

  it('search, meeting series, Teams and the Table view’s action-item edits are staff routes', () => {
    const staffOnly = scanned.filter((k) => /^\w+ \/(search|meeting-series|integrations\/microsoft)/.test(k) || /\/meetings\/:id\/(series|series-options|teams-link)$/.test(k) || k === 'PATCH /action-items/:id');
    expect(staffOnly.length).toBeGreaterThan(14);
    for (const k of staffOnly) expect(clientMayCall(k), k).toBe(false);
    // Compact rows (1.23.0) are saved on /users/me/preferences too, but the Client portal never offers them
    // (website test: compact-variant.test.ts); since stage G (Arabic) a client may read and save its own
    // preferences for the language only it is offered — see the reviewed `both` rows above.
    // Microsoft's way back carries no session (the signed state and the browser's flow cookie decide).
    expect(clientRouteClass('GET /integrations/microsoft/callback')).toBe('public');
  });
});

describe('Onboarding: sign-in, verification and password routes a client needs, and the admin ones it never may call', () => {
  it('the sign-in, code and password routes are public (no session is looked at), so a client gets through them', () => {
    for (const k of ['POST /auth/login', 'POST /auth/challenge/verify', 'POST /auth/challenge/resend', 'POST /auth/otp/request', 'POST /auth/otp/verify', 'POST /auth/password/forgot', 'POST /auth/password/reset', 'POST /auth/password/link-status', 'POST /auth/password/first-change']) {
      expect(clientRouteClass(k), k).toBe('public');
    }
    // A client changes their own password signed in (a reviewed `both` row).
    expect(clientMayCall('POST /users/me/password')).toBe(true);
  });

  it('the onboarding administrator routes are staff (administrators) only: a client session is refused', () => {
    for (const k of ['POST /users/:id/password-reset-email', 'POST /users/:id/email-verified', 'POST /users/identity-check', 'PATCH /users/:id/status', 'POST /users/:id/welcome-email', 'POST /users/:id/invitation/cancel']) {
      expect(clientRouteClass(k), k).toBe('staff');
      expect(clientMayCall(k), k).toBe(false);
    }
  });
});

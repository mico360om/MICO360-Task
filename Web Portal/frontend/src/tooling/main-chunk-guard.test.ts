import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

// Speed pass (Dec 2026, audit fix 8): the script every page loads first doesn't carry code only some people
// need — the sign-in page (signed-out people only), the appreciation pop-up and confetti (someone's special day
// only), the inspection outbox (only once something waits) and the Dashboard's drag-and-drop Customize panel.
// They load when needed; these files may only name them in a lazy import().
const src = path.resolve(__dirname, '..');
const read = (file: string) => fs.readFileSync(path.join(src, file), 'utf8');
/** Static `import … from '<spec>'` lines (type-only imports are erased from the build and don't count). */
const staticImports = (code: string) =>
  [...code.matchAll(/^import\s+(?!type\s)[^;]*?from\s+'([^']+)'/gms)].map((m) => m[1]);

describe('the first script stays small', () => {
  it('App loads the sign-in page lazily', () => {
    expect(staticImports(read('App.tsx'))).not.toContain('./pages/LoginPage');
  });

  it('the app shell loads the appreciation pop-up, confetti and the inspection outbox lazily', () => {
    const shell = staticImports(read('components/AppShell.tsx'));
    expect(shell).not.toContain('./appreciation/AppreciationPopup');
    expect(shell).not.toContain('./appreciation/SpecialDay');
    expect(shell).not.toContain('../lib/inspection-sync');
  });

  it('signing out and the sync panel count waiting inspections without loading the outbox', () => {
    expect(staticImports(read('lib/useSignOut.ts'))).not.toContain('./inspection-sync');
    expect(staticImports(read('stores/auth-store.ts'))).not.toContain('../lib/inspection-outbox');
  });

  it('the Dashboard loads the Customize panel (drag-and-drop) when it is opened', () => {
    expect(staticImports(read('pages/DashboardPage.tsx'))).not.toContain('../components/dashboard/CustomizePanel');
  });
});

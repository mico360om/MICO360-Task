import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// A rule's sentence is written the same way on the server (the rule list, the audit log) and in the web app's rule
// form (as it is typed). This fails when the copy drifts (skipped where the web app isn't checked out): copy the
// server's file over the web app's.
const here = resolve(__dirname);
const repo = resolve(here, '../../../../..');
const web = resolve(repo, 'Web Portal/frontend/src/lib/automation-rule-sentence.ts');
const mine = resolve(here, 'rule-sentence.ts');
const read = (p: string) => readFileSync(p, 'utf8').replace(/\r\n/g, '\n');

describe('shared automatic-rule sentence', () => {
  it.skipIf(!existsSync(resolve(repo, 'Web Portal/frontend/src')))('Web Portal/frontend/src/lib/automation-rule-sentence.ts matches src/modules/automation/rule-sentence.ts', () => {
    expect(existsSync(web), 'the web app keeps a copy of the rule sentence').toBe(true);
    expect(read(web)).toBe(read(mine));
  });
  // A message's fields ({task}, {project}, {days}, {rule}) are filled the same way when a rule runs and in the form's
  // live preview (17 Dec 2026).
  it.skipIf(!existsSync(resolve(repo, 'Web Portal/frontend/src')))('Web Portal/frontend/src/lib/automation-rule-placeholders.ts matches src/modules/automation/rule-placeholders.ts', () => {
    const webFill = resolve(repo, 'Web Portal/frontend/src/lib/automation-rule-placeholders.ts');
    expect(existsSync(webFill), 'the web app keeps a copy of the message fields').toBe(true);
    expect(read(webFill)).toBe(read(resolve(here, 'rule-placeholders.ts')));
  });
});

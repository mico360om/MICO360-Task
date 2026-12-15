// Arabic version (Dec 2026): the codemod and the extract script.   node --test tools/i18n/i18n-tools.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jsxTextValue, transform } from './codemod.mjs';
import { messagesIn } from './extract.mjs';

const FILE = 'C:/repo/Web Portal/frontend/src/components/Demo.tsx';

test('JSX whitespace follows React: lines trimmed, blank lines dropped, joined by a space', () => {
  assert.equal(jsxTextValue('\n        Your profile\n      '), 'Your profile');
  assert.equal(jsxTextValue(' and more'), ' and more');
  assert.equal(jsxTextValue('\n  Two\n  lines\n'), 'Two lines');
});

test('wraps whole JSX text, user-facing attributes and shown strings; adds the import', () => {
  const src = [
    "import { useState } from 'react';",
    '',
    'export function Demo({ admin }: { admin: boolean }) {',
    '  return (',
    '    <div aria-label="Account menu" className="flex text-sm">',
    '      <h1>Welcome back</h1>',
    "      <span>{admin ? 'Administrator' : 'Employee'}</span>",
    '      <p>Rock &amp; roll</p>',
    '      <kbd>Ctrl</kbd>',
    '      <img alt="" />',
    '    </div>',
    '  );',
    '}',
  ].join('\n');
  const { out, edits, report } = transform(FILE, src);
  assert.equal(edits, 5);
  assert.deepEqual(report, []);
  assert.match(out, /import \{ t \} from '\.\.\/lib\/i18n';/);
  assert.match(out, /aria-label=\{t\('Account menu'\)\}/);
  assert.match(out, /<h1>\{t\('Welcome back'\)\}<\/h1>/);
  assert.match(out, /admin \? t\('Administrator'\) : t\('Employee'\)/);
  assert.match(out, /\{t\('Rock & roll'\)\}/);
  assert.match(out, /<kbd>Ctrl<\/kbd>/);
  assert.match(out, /className="flex text-sm"/);
});

test('glued sentences and template literals are reported, not cut up', () => {
  const src = 'export const A = ({ to }: { to: string }) => <p>Enter the code we sent to <bdi>{to}</bdi> now.</p>;\nexport const B = (n: number) => `${n} tasks left`;';
  const { out, report } = transform(FILE, src);
  assert.equal(out, src);
  assert.equal(report.length, 3);
  assert.match(report[0], /glued sentence/);
  assert.match(report[2], /template literal/);
});

test('a file with its own `t` gets the runtime as tx', () => {
  const src = "export const L = () => <ul>{['a'].map((t) => <li key={t}>{t}</li>)}<li>Done</li></ul>;";
  const { out } = transform(FILE, src);
  assert.match(out, /import \{ t as tx \} from '\.\.\/lib\/i18n';/);
  assert.match(out, /\{tx\('Done'\)\}/);
});

test('extract reads t(), plural() and msg() with their contexts', () => {
  const src = "t('Save'); t('Open', undefined, 'status'); msg('Settings'); plural(n, { one: '{count} task', other: '{count} tasks' }); t(label);";
  const keys = messagesIn('x.ts', src).map((m) => m.key);
  assert.deepEqual(keys, ['Save', 'status|Open', 'Settings', '{count} tasks']);
});

test('the ESLint rule warns about raw English in finished files, not about t() or translate="no"', async () => {
  const { RuleTester } = await import('eslint');
  const { default: rule } = await import('../../Web Portal/frontend/eslint-rules/no-raw-text.mjs');
  const tester = new RuleTester({ languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } } });
  tester.run('no-raw-text', rule, {
    valid: [
      "const a = <p>{t('Hello there')}</p>;",
      "const a = <button aria-label={t('Close menu')} className=\"flex gap-2\" />;",
      'const a = <span translate="no">MICO360 Tasks</span>;',
      'const a = <kbd>Ctrl</kbd>;',
      "const a = <p>{count} · {when}</p>;",
    ],
    invalid: [
      { code: 'const a = <p>Hello there</p>;', errors: 1 },
      { code: 'const a = <button aria-label="Close menu" />;', errors: 1 },
      { code: "const a = <p>{admin ? 'Administrator' : 'Employee'}</p>;", errors: 2 },
      { code: "const a = <input placeholder={x ?? 'Search tasks'} />;", errors: 1 },
    ],
  });
});

test('a CRLF file keeps CRLF everywhere (the added import too)', () => {
  const src = "import a from 'a';\r\nexport const X = () => <p>Hello there</p>;\r\n";
  const { out } = transform(FILE, src);
  assert.equal(out.replace(/\r\n/g, '').includes('\n') || out.replace(/\r\n/g, '').includes('\r'), false);
  assert.match(out, /import a from 'a';\r\nimport \{ t \} from '\.\.\/lib\/i18n';\r\n/);
});

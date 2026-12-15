import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import globals from 'globals';
import { readFileSync } from 'node:fs';
import noRawText from './eslint-rules/no-raw-text.mjs';

// Arabic version (Dec 2026): the converted screen files — no raw English in them (a warning while the site is converted).
const finished = JSON.parse(readFileSync(new URL('./src/locales/finished.json', import.meta.url), 'utf8')).files.map((f) => `src/${f}`);

export default tseslint.config(
  // dist-*: other builds kept beside dist (a battery's build of this website).
  { ignores: ['dist/**', 'dist-*/**', 'node_modules/**', 'coverage/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      globals: { ...globals.browser },
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    rules: {
      '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_' }],
    },
  },
  {
    files: ['*.config.{ts,mjs,js}', 'vite.config.ts', 'scripts/**/*.mjs', 'eslint-rules/**/*.mjs'],
    languageOptions: { globals: { ...globals.node } },
  },
  {
    // The service worker runs in its own scope: self, caches, fetch, URL…
    files: ['public/sw.js'],
    languageOptions: { globals: { ...globals.serviceworker } },
  },
  ...(finished.length
    ? [{ files: finished, plugins: { i18n: { rules: { 'no-raw-text': noRawText } } }, rules: { 'i18n/no-raw-text': 'warn' } }]
    : []),
);

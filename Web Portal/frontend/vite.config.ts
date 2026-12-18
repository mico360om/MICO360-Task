import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { precompress } from './src/tooling/precompress';
import { buildInfo } from './src/tooling/build-info';
import { vendorChunk } from './src/tooling/vendor-chunks';

// This build's version (package.json, set by tools/release/release.mjs) and the time it was made:
// compiled into the app and published as build-info.json, never taken from a browser's clock.
const version = (JSON.parse(fs.readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }).version;
const builtAt = new Date().toISOString();

export default defineConfig({
  // precompress: .br/.gz copies of the built scripts and styles, served by the API's own web server.
  plugins: [react(), precompress(), buildInfo({ version, builtAt })],
  define: {
    __APP_VERSION__: JSON.stringify(version),
    __APP_BUILT_AT__: JSON.stringify(builtAt),
  },
  // Keep Vite's dependency cache out of the Dropbox-synced project folder,
  // otherwise Dropbox locks node_modules/.vite and dep optimization fails (EBUSY).
  cacheDir: path.join(os.tmpdir(), 'mico360-vite-cache'),
  // Dev proxy: forward API / realtime / uploads to the backend so the app can call them
  // same-origin (set VITE_API_URL=/api/v1 in .env.local). This avoids cross-origin/CORS and works
  // inside sandboxed preview browsers that block a page on one port from fetching another port.
  server: {
    port: 5173,
    proxy: {
      '/api': { target: 'http://localhost:4000', changeOrigin: true },
      '/socket.io': { target: 'http://localhost:4000', changeOrigin: true, ws: true },
      '/uploads': { target: 'http://localhost:4000', changeOrigin: true },
    },
  },
  build: {
    // 1.22.4 (the Error log): hidden source maps — written beside each script but never named in it,
    // and never served (the server answers 404 for *.map). The server reads them to show the site's
    // own file and line for a browser's error report.
    sourcemap: 'hidden',
    // Offline app (Task 16): the build manifest (dist/.vite/manifest.json) lists every chunk index.html can load;
    // scripts/write-precache.mjs (postbuild) turns it into /sw-precache.json for public/sw.js, then removes it.
    manifest: true,
    // Split large third-party deps into their own cached chunks so a return visit on a slow
    // connection only re-downloads the app code that changed, not the whole framework.
    rollupOptions: {
      output: {
        // Speed pass (Dec 2026): only what every page needs is shared; drag-and-drop, video lessons and QR codes
        // travel with the pages that use them (src/tooling/vendor-chunks.ts).
        manualChunks: vendorChunk,
      },
    },
    chunkSizeWarningLimit: 700,
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.{test,spec}.{ts,tsx}'],
    // 1.25.2: at most 8 test workers. One per core (31 on the 32-core build PC) needed 10+ GB at once and ran the
    // PC out of memory when it was busy ("Zone Allocation failed"), so whole test files never ran.
    maxWorkers: 8,
  },
});

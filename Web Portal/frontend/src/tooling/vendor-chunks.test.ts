import { describe, it, expect } from 'vitest';
import { vendorChunk } from './vendor-chunks';

const nm = (pkg: string) => `C:/app/node_modules/${pkg}/dist/index.js`;

// Speed pass (Dec 2026, audit fix 8): the files every page loads first carry only what every page needs.
describe('vendorChunk (manualChunks)', () => {
  it('keeps the app’s own code with its page', () => {
    expect(vendorChunk('C:/app/src/pages/BoardPage.tsx')).toBeUndefined();
  });

  it('groups the framework every page needs', () => {
    expect(vendorChunk(nm('react'))).toBe('vendor-react');
    expect(vendorChunk(nm('react-dom'))).toBe('vendor-react');
    expect(vendorChunk(nm('scheduler'))).toBe('vendor-react');
    expect(vendorChunk(nm('@tanstack/react-query'))).toBe('vendor-query');
    expect(vendorChunk(nm('@tanstack/query-core'))).toBe('vendor-query');
    expect(vendorChunk(nm('react-router'))).toBe('vendor');
    expect(vendorChunk(nm('react-router-dom'))).toBe('vendor');
    expect(vendorChunk(nm('socket.io-client'))).toBe('vendor-realtime');
    expect(vendorChunk(nm('engine.io-client'))).toBe('vendor-realtime');
  });

  it('keeps the meeting editor in its own file', () => {
    expect(vendorChunk(nm('@tiptap/react'))).toBe('vendor-editor');
    expect(vendorChunk(nm('prosemirror-view'))).toBe('vendor-editor');
  });

  it('lets drag-and-drop, video lessons and QR codes travel with the pages that use them', () => {
    for (const pkg of ['@dnd-kit/core', '@dnd-kit/sortable', '@dnd-kit/utilities', '@vimeo/player', 'qrcode-generator']) {
      expect(vendorChunk(nm(pkg))).toBeUndefined();
    }
  });

  it('reads Windows paths too', () => {
    expect(vendorChunk('C:\\app\\node_modules\\react-dom\\index.js')).toBe('vendor-react');
    expect(vendorChunk('C:\\app\\node_modules\\@dnd-kit\\core\\dist\\core.esm.js')).toBeUndefined();
  });
});

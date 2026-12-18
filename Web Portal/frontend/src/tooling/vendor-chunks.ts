/**
 * The build's manualChunks rule: which shared file a third-party library goes in.
 *
 * Speed pass (Dec 2026, audit fix 8): only the libraries every page needs are grouped into the shared files
 * every page loads first — React, the router, React Query, the live connection and the small store library
 * (with what it is built on). Everything else (drag-and-drop, the video player, QR codes …) is left to the
 * bundler, so it travels with the pages that use it and the sign-in page never downloads it.
 */
export function vendorChunk(id: string): string | undefined {
  const path = id.replace(/\\/g, '/');
  if (!path.includes('/node_modules/')) return undefined;
  // The rich-text editor (meeting notes) and what it is built on: loaded with the meeting page only. First,
  // so @tiptap/react doesn't land in vendor-react (its path has /react/).
  if (/\/(@tiptap|prosemirror-[^/]+|orderedmap|rope-sequence|w3c-keyname|linkifyjs)\//.test(path)) return 'vendor-editor';
  // Only the leaf framework (react/react-dom/scheduler) goes in its own file — putting react-router here
  // creates a circular chunk with the rest of vendor.
  if (/\/node_modules\/(react|react-dom|scheduler)\//.test(path)) return 'vendor-react';
  if (path.includes('/node_modules/@tanstack/')) return 'vendor-query';
  if (/\/node_modules\/(socket\.io[^/]*|engine\.io[^/]*|@socket\.io)\//.test(path)) return 'vendor-realtime';
  // The router, and the store library every page's state lives in (with what it is built on).
  if (/\/node_modules\/(react-router|react-router-dom|@remix-run\/router|zustand|use-sync-external-store|fast-equals)\//.test(path)) return 'vendor';
  return undefined;
}

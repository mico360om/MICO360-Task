/** A safe file-name part, as the server makes them: lowercase letters, digits and dashes. */
export function fileSlug(text: string): string {
  return (
    text
      .normalize('NFKD')
      .replace(/[^\w\s-]/g, '')
      .trim()
      .replace(/[\s_]+/g, '-')
      .toLowerCase()
      .slice(0, 60) || 'export'
  );
}

/** The file name in a Content-Disposition header — just the name, never a path — or null. */
export function fileNameFromDisposition(header: string | null): string | null {
  const m = /filename="([^"]+)"/i.exec(header ?? '');
  const name = m ? m[1]!.split(/[\\/]/).pop()!.trim() : '';
  return name && name !== '.' && name !== '..' ? name : null;
}

/** The name the server gave a downloaded file (see ApiClient.getBlob), or null. */
export function fileNameOf(blob: Blob): string | null {
  return typeof File !== 'undefined' && blob instanceof File && blob.name ? blob.name : null;
}

/** Trigger a browser download for a Blob. */
export function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // 1.34.1 (review 7 Dec 2026, row 32): Safari on iPhone/iPad starts the download after click() returns, so
  // revoking at once can leave it nothing to save. Free the memory a little later instead.
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** Trigger a browser download of an in-memory text file (e.g. a CSV export). */
export function downloadTextFile(filename: string, content: string, mimeType = 'text/plain'): void {
  downloadBlob(filename, new Blob([content], { type: `${mimeType};charset=utf-8` }));
}

/** Pictures the server lets the browser show in a tab; everything else is sent as a download. */
const OPENS_IN_BROWSER = /\.(png|jpe?g|gif|webp)$/i;

/**
 * The `download` name for a link to an attached file: the file's own name, so it is not saved under
 * the random name the server stores it as. Undefined for a picture, which opens for viewing.
 */
export function downloadNameFor(filename: string): string | undefined {
  return OPENS_IN_BROWSER.test(filename) ? undefined : filename;
}


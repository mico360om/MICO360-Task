import { ValidationError } from '../../lib/http-errors';
import { sniffMime, SNIFFABLE } from '../../lib/magic-mime';
import { fileContentMismatchMessage, fileTooLargeMessage, fileTypeNotAllowedMessage, safeUploadName } from '../../lib/upload-safety';

/** An uploaded file's bytes + metadata, as parsed from the request. */
export interface CheckedUploadInput {
  filename: string;
  mimeType: string;
  content: Buffer;
}

export interface UploadRules {
  maxSizeBytes: number;
  /** Allowed mime types; empty array means "allow any". */
  allowedMimeTypes: string[];
  /** Makes a picture smaller before it is stored (the same bytes back when it can't). */
  shrinkImage?: (content: Buffer, mimeType: string) => Promise<Buffer>;
}

/**
 * The checks every stored file goes through (task files since 1.0; meeting files since 12 Dec 2026): not
 * empty, within the size limit, an allowed type, and bytes that match the type it says it is; then a picture
 * is made smaller, and the name is made safe to keep. Returns what is stored: the (shrunk) bytes and the name.
 * `fromClient`: a client's upload from the Client portal (its name ends in the extension of its type).
 */
export async function checkUpload(file: CheckedUploadInput, rules: UploadRules, opts: { fromClient?: boolean } = {}): Promise<{ content: Buffer; filename: string }> {
  if (file.content.length === 0) throw new ValidationError('File is empty.');
  if (file.content.length > rules.maxSizeBytes) throw new ValidationError(fileTooLargeMessage(rules.maxSizeBytes));
  if (rules.allowedMimeTypes.length > 0 && !rules.allowedMimeTypes.includes(file.mimeType)) {
    throw new ValidationError(fileTypeNotAllowedMessage(file.filename));
  }
  // Reject a spoofed Content-Type: if we can sniff the declared type, the bytes must match.
  if (SNIFFABLE.has(file.mimeType) && sniffMime(file.content) !== file.mimeType) {
    throw new ValidationError(fileContentMismatchMessage(file.filename));
  }
  // Pictures are stored smaller (checked above first, so only real pictures get this far).
  const content = rules.shrinkImage ? await rules.shrinkImage(file.content, file.mimeType) : file.content;
  // 1.23.7 (security review): the name as kept — no hidden characters, it fits its column, and a client's
  // file ends in the extension of the type it was checked as.
  const filename = safeUploadName(file.filename, file.mimeType, { client: opts.fromClient === true });
  return { content, filename };
}

import qrcode from 'qrcode-generator';

/** The empty border a reader needs around the code, in modules (the QR standard's quiet zone). */
const QUIET = 4;

/**
 * A QR code as one SVG path (the website's QrCode does the same with the same package, error correction M), drawn
 * dark on a white square with a 4-module quiet zone. null for an empty value or one too long for a QR code.
 */
export function qrPath(value: string): { d: string; side: number } | null {
  if (!value) return null;
  try {
    const qr = qrcode(0, 'M');
    qr.addData(value);
    qr.make();
    const n = qr.getModuleCount();
    let d = '';
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c + QUIET} ${r + QUIET}h1v1h-1z`;
    return { d, side: n + QUIET * 2 };
  } catch {
    return null;
  }
}

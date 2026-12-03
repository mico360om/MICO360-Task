/**
 * 1.28 Your devices: a sign-in's user agent in plain words ("Chrome on Windows", "MICO360 app on Android").
 * Only the first 512 characters are read, with simple tests that can't backtrack, so hostile text is cheap.
 */
export type DeviceKind = 'computer' | 'phone' | 'tablet' | 'unknown';

export interface DeviceDescription {
  browser: string | null;
  system: string | null;
  /** "Chrome on Windows"; "Unknown device" when nothing is known. */
  label: string;
  kind: DeviceKind;
}

const MAX = 512;

function browserOf(ua: string): string | null {
  if (/^okhttp\//i.test(ua) || /MICO360/i.test(ua) || /\bExpo\b/.test(ua)) return 'MICO360 app';
  if (ua.includes('Edg/') || ua.includes('EdgA/') || ua.includes('EdgiOS/')) return 'Edge';
  if (ua.includes('OPR/') || ua.includes('Opera')) return 'Opera';
  if (ua.includes('SamsungBrowser/')) return 'Samsung Internet';
  if (ua.includes('Firefox/') || ua.includes('FxiOS/')) return 'Firefox';
  if (ua.includes('Chrome/') || ua.includes('CriOS/')) return 'Chrome';
  if (ua.includes('Safari/') && ua.includes('Version/')) return 'Safari';
  return null;
}

function systemOf(ua: string, browser: string | null): { system: string | null; kind: DeviceKind } {
  if (ua.includes('iPhone')) return { system: 'iPhone', kind: 'phone' };
  if (ua.includes('iPad')) return { system: 'iPad', kind: 'tablet' };
  if (ua.includes('Android')) return { system: 'Android', kind: ua.includes('Mobile') ? 'phone' : 'tablet' };
  if (ua.includes('CrOS')) return { system: 'ChromeOS', kind: 'computer' };
  if (ua.includes('Windows')) return { system: 'Windows', kind: 'computer' };
  if (ua.includes('Macintosh') || ua.includes('Mac OS X')) return { system: 'Mac', kind: 'computer' };
  if (ua.includes('Linux') || ua.includes('X11')) return { system: 'Linux', kind: 'computer' };
  // The Android app's HTTP client says nothing about the phone: it is the Android app.
  if (browser === 'MICO360 app' && /^okhttp\//i.test(ua)) return { system: 'Android', kind: 'phone' };
  return { system: null, kind: 'unknown' };
}

export function describeUserAgent(raw: string | null | undefined): DeviceDescription {
  const ua = (raw ?? '').slice(0, MAX).trim();
  if (!ua) return { browser: null, system: null, label: 'Unknown device', kind: 'unknown' };
  const browser = browserOf(ua);
  const { system, kind } = systemOf(ua, browser);
  const label = browser && system ? `${browser} on ${system}` : browser ?? (system ? `A browser on ${system}` : 'Unknown browser');
  return { browser, system, label, kind };
}

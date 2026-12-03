import { describe, it, expect } from 'vitest';
import { describeUserAgent } from './user-agent';

const UA = {
  chromeWin: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  edgeWin: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
  firefoxMac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14.5; rv:133.0) Gecko/20100101 Firefox/133.0',
  safariIphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  safariIpad: 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
  chromeAndroid: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  samsung: 'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Mobile Safari/537.36',
  okhttp: 'okhttp/4.12.0',
  expo: 'MICO360Tasks/1.27.0 CFNetwork Darwin',
  linuxFirefox: 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0',
  opera: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 OPR/115.0.0.0',
  chromeOs: 'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
};

describe('describeUserAgent', () => {
  it('names the browser and the system in plain words', () => {
    expect(describeUserAgent(UA.chromeWin)).toEqual({ browser: 'Chrome', system: 'Windows', label: 'Chrome on Windows', kind: 'computer' });
    expect(describeUserAgent(UA.edgeWin).label).toBe('Edge on Windows');
    expect(describeUserAgent(UA.firefoxMac).label).toBe('Firefox on Mac');
    expect(describeUserAgent(UA.safariIphone)).toMatchObject({ label: 'Safari on iPhone', kind: 'phone' });
    expect(describeUserAgent(UA.safariIpad)).toMatchObject({ label: 'Safari on iPad', kind: 'tablet' });
    expect(describeUserAgent(UA.chromeAndroid)).toMatchObject({ label: 'Chrome on Android', kind: 'phone' });
    expect(describeUserAgent(UA.samsung).label).toBe('Samsung Internet on Android');
    expect(describeUserAgent(UA.linuxFirefox).label).toBe('Firefox on Linux');
    expect(describeUserAgent(UA.opera).label).toBe('Opera on Windows');
    expect(describeUserAgent(UA.chromeOs).label).toBe('Chrome on ChromeOS');
  });

  it('the Android app (its HTTP client) is "MICO360 app"', () => {
    expect(describeUserAgent(UA.okhttp)).toMatchObject({ label: 'MICO360 app on Android', kind: 'phone' });
    expect(describeUserAgent(UA.expo).browser).toBe('MICO360 app');
  });

  it('nothing known: a plain fallback, never the raw text', () => {
    expect(describeUserAgent(null)).toEqual({ browser: null, system: null, label: 'Unknown device', kind: 'unknown' });
    expect(describeUserAgent('')).toMatchObject({ label: 'Unknown device' });
    expect(describeUserAgent('curl/8.4.0').label).toBe('Unknown browser');
  });

  it('long or hostile text is bounded (no slow matching)', () => {
    const t = Date.now();
    describeUserAgent('Mozilla/5.0 ('.repeat(20_000));
    expect(Date.now() - t).toBeLessThan(200);
  });
});

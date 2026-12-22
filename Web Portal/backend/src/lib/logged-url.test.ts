import { describe, it, expect } from 'vitest';
import { loggedUrl } from './logged-url';

describe('loggedUrl', () => {
  it('an upload keeps its path, never its signed query', () => {
    expect(loggedUrl('/uploads/a/b.png?u=1&s=sig')).toBe('/uploads/a/b.png');
  });
  it('1.28: a calendar-feed link never shows its secret', () => {
    expect(loggedUrl('/api/v1/calendar-feed/AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcde.ics')).toBe('/api/v1/calendar-feed/[hidden]');
    expect(loggedUrl('/api/v1/calendar-feed/x.ics?y=1')).toBe('/api/v1/calendar-feed/[hidden]');
  });
  it('anything else keeps its path, never its query (1.51.1: webhook tokens, sign-in codes and download tokens ride in it)', () => {
    expect(loggedUrl('/api/v1/tasks/t1')).toBe('/api/v1/tasks/t1');
    expect(loggedUrl('/api/v1/email/webhook?token=SECRET')).toBe('/api/v1/email/webhook');
    expect(loggedUrl('/api/v1/auth/google/callback?code=C&state=S')).toBe('/api/v1/auth/google/callback');
  });
});

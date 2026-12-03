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
  it('anything else is as it was', () => {
    expect(loggedUrl('/api/v1/tasks/t1?x=1')).toBe('/api/v1/tasks/t1?x=1');
  });
});

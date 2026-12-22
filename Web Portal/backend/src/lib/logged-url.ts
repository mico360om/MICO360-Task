/**
 * A request's address as the server's logs and error reports show it: an upload without its signed query
 * (1.23.29), and a calendar-feed link without its secret (1.28 — the path is the secret).
 */
export function loggedUrl(url: string): string {
  if (url.startsWith('/api/v1/calendar-feed/')) return '/api/v1/calendar-feed/[hidden]';
  // 1.51.1 (security audit): never the query — webhook tokens, sign-in codes and download tokens ride in it.
  return url.split('?')[0]!;
}

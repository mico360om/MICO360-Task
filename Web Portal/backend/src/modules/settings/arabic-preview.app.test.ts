import { describe, it, expect } from 'vitest';
import { buildApp } from '../../app';
import { createTokenService } from '../auth/token-service';
import { createAuthService } from '../auth/auth-service';
import { createSettingsService } from './settings-service';
import type { SettingRecord, SettingsRepository } from './settings-repository';

// Arabic version (Dec 2026): System Settings → "Arabic (preview)" reaches the website through the public /config,
// and a change tells open pages at once (the server's onSettingChanged → config:changed).
const tokenService = createTokenService({
  accessSecret: 'ar-access',
  refreshSecret: 'ar-refresh',
  accessTtl: 900,
  refreshTtl: 1000,
  refreshStore: { async save() {}, async findValid() { return null; }, async revoke() {}, async revokeAllForUser() {} },
});
const authService = createAuthService({
  users: { async findByIdentifier() { return null; }, async findById() { return null; }, async applyFailedAttempt() {}, async resetFailedAttempts() {} },
  maxAttempts: 5,
});

function inMemory(): SettingsRepository {
  const map = new Map<string, unknown>();
  return {
    async getAll() {
      return [...map.entries()].map(([key, value]): SettingRecord => ({ key, value }));
    },
    async set(key, value) {
      map.set(key, value);
      return { key, value };
    },
  };
}

describe('/config arabicPreview', () => {
  it('off by default; an administrator changes it, /config says so and open pages are told', async () => {
    const told: Array<[string, unknown]> = [];
    const app = await buildApp({ authService, tokenService, settingsService: createSettingsService({ settings: inMemory() }), onSettingChanged: (k, v) => void told.push([k, v]) });
    const config = async () => (await app.inject({ method: 'GET', url: '/api/v1/config' })).json().data.arabicPreview;
    expect(await config()).toBe('off');
    const admin = { authorization: `Bearer ${(await tokenService.issueTokens({ id: 'a1', roles: ['ADMIN'] })).accessToken}` };
    const res = await app.inject({ method: 'PUT', url: '/api/v1/system-settings/language.arabicPreview', headers: admin, payload: { value: 'admins' } });
    expect(res.statusCode).toBe(200);
    expect(await config()).toBe('admins');
    expect(told).toEqual([['language.arabicPreview', 'admins']]);
    const emp = { authorization: `Bearer ${(await tokenService.issueTokens({ id: 'e1', roles: ['EMPLOYEE'] })).accessToken}` };
    expect((await app.inject({ method: 'PUT', url: '/api/v1/system-settings/language.arabicPreview', headers: emp, payload: { value: 'everyone' } })).statusCode).toBe(403);
    await app.close();
  });

  it('a server without the settings service says off', async () => {
    const app = await buildApp({ authService, tokenService });
    expect((await app.inject({ method: 'GET', url: '/api/v1/config' })).json().data.arabicPreview).toBe('off');
    await app.close();
  });
});

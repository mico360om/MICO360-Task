import { describe, it, expect } from 'vitest';
import { buildApp } from '../../app';
import { createTokenService } from '../auth/token-service';
import { createAuthService } from '../auth/auth-service';
import { createSettingsService } from './settings-service';
import type { SettingRecord, SettingsRepository } from './settings-repository';

// Owner, Dec 2026 (1.41): every staff member may always choose English or Arabic; the System Settings card is gone.
// An old stored value is kept but nothing reads it. /config still says 'everyone', so a page opened before the
// update (which reads it) keeps its language switch until it reloads.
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

describe('/config arabicPreview (retired, 1.41)', () => {
  it('says everyone, whatever is stored', async () => {
    const app = await buildApp({ authService, tokenService, settingsService: createSettingsService({ settings: inMemory() }) });
    const config = async () => (await app.inject({ method: 'GET', url: '/api/v1/config' })).json().data.arabicPreview;
    expect(await config()).toBe('everyone');
    const admin = { authorization: `Bearer ${(await tokenService.issueTokens({ id: 'a1', roles: ['ADMIN'] })).accessToken}` };
    // The old value still saves (harmless) and changes nothing.
    expect((await app.inject({ method: 'PUT', url: '/api/v1/system-settings/language.arabicPreview', headers: admin, payload: { value: 'off' } })).statusCode).toBe(200);
    expect(await config()).toBe('everyone');
    await app.close();
  });

  it('a server without the settings service says everyone too', async () => {
    const app = await buildApp({ authService, tokenService });
    expect((await app.inject({ method: 'GET', url: '/api/v1/config' })).json().data.arabicPreview).toBe('everyone');
    await app.close();
  });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import { SettingsAwareConfigService } from './settings-aware-config.service';
import { SettingsService } from './settings.service';

function makeSettings(values: Record<string, string>) {
  return { get: vi.fn((k: string) => values[k]) } as unknown as SettingsService;
}

describe('SettingsAwareConfigService', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('DB 有值时优先返回 DB 值', () => {
    vi.stubEnv('LLM_MODEL', 'env-model');
    const svc = new SettingsAwareConfigService(makeSettings({ LLM_MODEL: 'db-model' }));
    expect(svc.get('LLM_MODEL')).toBe('db-model');
  });

  it('DB 无值时回落到 env（ConfigService 原行为）', () => {
    vi.stubEnv('LLM_API_URL', 'https://api.deepseek.com/v1');
    const svc = new SettingsAwareConfigService(makeSettings({}));
    expect(svc.get('LLM_API_URL')).toBe('https://api.deepseek.com/v1');
  });

  it('ENV_ONLY_KEYS 永不走 DB（含 JWT_SECRET、DATABASE_URL）', () => {
    vi.stubEnv('JWT_SECRET', 'env-jwt-secret');
    const settings = makeSettings({
      JWT_SECRET: 'hijacked-from-db',
      DATABASE_URL: 'postgres://evil',
    });
    const svc = new SettingsAwareConfigService(settings);
    expect(svc.get('JWT_SECRET')).toBe('env-jwt-secret');
    expect(settings.get).not.toHaveBeenCalledWith('JWT_SECRET');
    expect(svc.get('DATABASE_URL')).toBeUndefined();
  });

  it('支持默认值参数', () => {
    const svc = new SettingsAwareConfigService(makeSettings({}));
    expect(svc.get('WX_APP_ID', 'fallback')).toBe('fallback');
  });
});

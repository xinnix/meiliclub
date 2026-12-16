import { afterEach, describe, expect, it, vi } from 'vitest';
import { SettingsService } from '../../settings/settings.service';
import { WecomCryptoService } from '../../wecom/services/wecom-crypto.service';
import { WechatKfCryptoService } from './kf-crypto.service';

const MAIN_AES_KEY = 'abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG';
const KF_AES_KEY = 'GFEDCBA9876543210zyxwvutsrqponmlkjihgfedcba';

async function makeKfCrypto(
  rows: { key: string; value: string; isSecret: boolean; group: string }[] = [],
) {
  const prisma = {
    systemSetting: { findMany: vi.fn(async () => rows) },
  } as any;
  const settings = new SettingsService(prisma);
  await settings.onModuleInit();
  const wecomCrypto = new WecomCryptoService();
  const kfCrypto = new WechatKfCryptoService(wecomCrypto, settings);
  return { kfCrypto, wecomCrypto, settings };
}

describe('WechatKfCryptoService 回调凭据回退', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('WX_WORK_KF_TOKEN / AES_KEY 未配置时回退主应用 WX_WORK_CALLBACK_TOKEN / AES_KEY', async () => {
    const { kfCrypto, wecomCrypto } = await makeKfCrypto([
      { key: 'WX_WORK_CORP_ID', value: 'ww_main', isSecret: false, group: 'wecom' },
      { key: 'WX_WORK_CALLBACK_TOKEN', value: 'main-cb-token', isSecret: true, group: 'wecom' },
      { key: 'WX_WORK_CALLBACK_AES_KEY', value: MAIN_AES_KEY, isSecret: true, group: 'wecom' },
    ]);

    expect(kfCrypto.token).toBe('main-cb-token');
    expect(kfCrypto.encodingAESKey).toBe(MAIN_AES_KEY);

    const encrypted = wecomCrypto.encryptMessage(MAIN_AES_KEY, 'ww_main', 'ping-kf');
    const sig = wecomCrypto.generateSignature('main-cb-token', '1700000000', 'n1', encrypted);
    expect(kfCrypto.verifySignatureWithEncrypt('1700000000', 'n1', encrypted, sig)).toBe(true);
    expect(kfCrypto.decryptMessage(encrypted)).toBe('ping-kf');
  });

  it('WX_WORK_KF_TOKEN / AES_KEY 显式配置时优先使用显式值（兼容旧独立版）', async () => {
    const { kfCrypto } = await makeKfCrypto([
      { key: 'WX_WORK_CALLBACK_TOKEN', value: 'main-cb-token', isSecret: true, group: 'wecom' },
      { key: 'WX_WORK_CALLBACK_AES_KEY', value: MAIN_AES_KEY, isSecret: true, group: 'wecom' },
      { key: 'WX_WORK_KF_TOKEN', value: 'legacy-kf-token', isSecret: true, group: 'kf_access' },
      {
        key: 'WX_WORK_KF_ENCODING_AES_KEY',
        value: KF_AES_KEY,
        isSecret: true,
        group: 'kf_access',
      },
    ]);

    expect(kfCrypto.token).toBe('legacy-kf-token');
    expect(kfCrypto.encodingAESKey).toBe(KF_AES_KEY);
  });
});

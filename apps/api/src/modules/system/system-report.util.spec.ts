import * as crypto from 'crypto';
import { describe, expect, it } from 'vitest';
import {
  AIBOT_KEYS,
  checkWechatPayPrivateKey,
  DIRECT_PAY_KEYS,
  PARTNER_PAY_KEYS,
  resolveFieldOptional,
} from './system-report.util';

function generatePemPrivateKey(): string {
  const pair = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  return pair.privateKey;
}

describe('resolveFieldOptional（体检可选口径）', () => {
  const direct = { payMode: 'direct' as const, aibotEnabled: false };
  const partner = { payMode: 'partner' as const, aibotEnabled: true };

  it('wepay：partner 模式直连凭据（含兼容路径）免检；direct 模式 sub_mch_id 免检', () => {
    for (const key of DIRECT_PAY_KEYS) {
      expect(resolveFieldOptional('wepay', key, false, direct)).toBe(false);
      expect(resolveFieldOptional('wepay', key, false, partner)).toBe(true);
    }
    expect(resolveFieldOptional('wepay', 'WX_PAY_SUB_MCH_ID', false, direct)).toBe(true);
    expect(resolveFieldOptional('wepay', 'WX_PAY_SUB_MCH_ID', false, partner)).toBe(false);
    expect(resolveFieldOptional('wepay', 'WX_PAY_MCH_ID', undefined, direct)).toBe(false);
  });

  it('wepay_sp：direct 模式服务商凭据免检；partner 模式仍需配置', () => {
    for (const key of PARTNER_PAY_KEYS) {
      expect(resolveFieldOptional('wepay_sp', key, undefined, direct)).toBe(true);
      expect(resolveFieldOptional('wepay_sp', key, undefined, partner)).toBe(false);
    }
  });

  it('aibot：AIBOT_ENABLED 未开启时机器人凭据免检；开启后必填', () => {
    for (const key of AIBOT_KEYS) {
      expect(resolveFieldOptional('aibot', key, undefined, direct)).toBe(true);
      expect(resolveFieldOptional('aibot', key, undefined, partner)).toBe(false);
    }
  });

  it('catalog 已标 optional 的字段在任何上下文均免检；其他字段不受影响', () => {
    expect(resolveFieldOptional('skin', 'SKIN_DAILY_LIMIT', true, direct)).toBe(true);
    expect(resolveFieldOptional('miniapp', 'WX_APP_SECRET', undefined, partner)).toBe(false);
  });
});

describe('checkWechatPayPrivateKey（canParsePrivateKey 暴露）', () => {
  const validPem = generatePemPrivateKey();

  it('未填写 PEM 与路径 → configured:false + 可读缺失提示', () => {
    const direct = checkWechatPayPrivateKey({ payMode: 'direct', pem: '', filePath: '' });
    expect(direct.configured).toBe(false);
    expect(direct.ok).toBe(false);
    expect(direct.message).toContain('apiclient_key.pem');

    const partner = checkWechatPayPrivateKey({ payMode: 'partner', pem: '', filePath: '' });
    expect(partner.configured).toBe(false);
    expect(partner.message).toContain('WX_PAY_SP_PRIVATE_KEY_PEM');
  });

  it('合法 PEM 内容（含单行 \\n 转义）→ ok:true', () => {
    const res = checkWechatPayPrivateKey({ payMode: 'direct', pem: validPem, filePath: '' });
    expect(res).toEqual({ configured: true, ok: true, message: '已配置且可解析' });

    const singleLine = validPem.trim().replace(/\r?\n/g, '\\n');
    const escaped = checkWechatPayPrivateKey({
      payMode: 'direct',
      pem: `"${singleLine}"`,
      filePath: '',
    });
    expect(escaped.ok).toBe(true);
  });

  it('非法 PEM 内容 → configured:true、ok:false，message 带解析原因', () => {
    const res = checkWechatPayPrivateKey({ payMode: 'direct', pem: 'not-a-pem', filePath: '' });
    expect(res.configured).toBe(true);
    expect(res.ok).toBe(false);
    expect(res.message).toContain('无法解析');
    expect(res.message).not.toContain('not-a-pem');
  });

  it('文件路径可读且合法 → ok:true；文件不存在 → ok:false', () => {
    const ok = checkWechatPayPrivateKey({
      payMode: 'partner',
      pem: '',
      filePath: '/app/certs/apiclient_key.pem',
      readFile: () => Buffer.from(validPem, 'utf8'),
    });
    expect(ok.ok).toBe(true);

    const missingFile = checkWechatPayPrivateKey({
      payMode: 'partner',
      pem: '',
      filePath: '/app/certs/missing.pem',
      readFile: () => null,
    });
    expect(missingFile.configured).toBe(true);
    expect(missingFile.ok).toBe(false);
    expect(missingFile.message).toContain('无法读取文件');
  });

  it('私钥 PEM 头成对的空内容不误判为已配置', () => {
    const res = checkWechatPayPrivateKey({ payMode: 'direct', pem: '   ', filePath: '' });
    expect(res.configured).toBe(false);
  });
});

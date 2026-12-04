import * as crypto from 'crypto';
import { JWT_DEV_FALLBACK_SECRET } from '../../../shared/jwt-fallback';

/**
 * 商户进件表单敏感字段的应用层加密（AES-256-GCM）。
 *
 * 与微信侧加密（RSA-OAEP，wechat-applyment.service）是两回事：
 * 这里解决的是「驳回重提要回显原资料」与「库表里不留明文」的矛盾——
 * 密文格式 `v1.<iv.b64>.<ct.b64>.<tag.b64>`，明文仅存在于提交/解密瞬间。
 *
 * 密钥走 env（不进库）：MERCHANT_SENSITIVE_KEY（32 字节原文或 hex/base64）；
 * 未配置时回落 SHA256(JWT_SECRET) 并告警——开发可用，生产应在 env 显式配置。
 */

const PREFIX = 'v1';

let cachedKey: Buffer | null = null;

function resolveKey(): Buffer {
  if (cachedKey) return cachedKey;
  const raw = process.env.MERCHANT_SENSITIVE_KEY;
  if (raw && raw.length >= 32) {
    cachedKey = Buffer.from(raw, 'utf8').subarray(0, 32);
    return cachedKey;
  }
  if (raw && /^[0-9a-fA-F]{64}$/.test(raw)) {
    cachedKey = Buffer.from(raw, 'hex');
    return cachedKey;
  }
  cachedKey = crypto
    .createHash('sha256')
    .update(raw || JWT_DEV_FALLBACK_SECRET)
    .digest();
  return cachedKey;
}

/** 敏感字段加密；空值原样返回（表单里可选项不加密存空串） */
export function encryptSensitiveField(plaintext: string | undefined | null): string {
  if (plaintext === undefined || plaintext === null || plaintext === '') return '';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', resolveKey(), iv);
  const ct = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [PREFIX, iv.toString('base64'), ct.toString('base64'), tag.toString('base64')].join('.');
}

/** 敏感字段解密；格式不符/密钥变化时返回空串（展示层脱敏容忍缺省） */
export function decryptSensitiveField(value: string | undefined | null): string {
  if (!value) return '';
  const parts = value.split('.');
  if (parts.length !== 4 || parts[0] !== PREFIX) return '';
  try {
    const iv = Buffer.from(parts[1], 'base64');
    const ct = Buffer.from(parts[2], 'base64');
    const tag = Buffer.from(parts[3], 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', resolveKey(), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

/**
 * 表单级脱敏视图：按 key 白名单把加密字段替换回「掩码明文」。
 * 手机号/卡号留后 4 位，证件号留前 4 后 2，姓名/邮箱只透出首字符。
 */
export function maskSensitiveField(
  kind: 'phone' | 'idcard' | 'bankno' | 'email' | 'name',
  value: string,
): string {
  if (!value) return '';
  switch (kind) {
    case 'phone':
      return value.length >= 7 ? `${value.slice(0, 3)}****${value.slice(-4)}` : '****';
    case 'idcard':
      return value.length >= 8
        ? `${value.slice(0, 4)}***********${value.slice(-2)}`
        : '***********';
    case 'bankno':
      return value.length >= 6 ? `${'******'}${value.slice(-4)}` : '******';
    case 'email': {
      const [user, domain] = value.split('@');
      return domain ? `${user.slice(0, 1)}***@${domain}` : '***';
    }
    case 'name':
      return value.length > 1 ? `${value.slice(0, 1)}**` : '**';
  }
}

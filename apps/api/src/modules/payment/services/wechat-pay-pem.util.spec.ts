import * as crypto from 'crypto';
import { describe, expect, it } from 'vitest';
import { canParsePrivateKey, normalizePemInput, normalizePemMaterial } from './wechat-pay-pem.util';

const BEGIN_PRIVATE = ['-----BEGIN', 'PRIVATE KEY-----'].join(' ');
const END_PRIVATE = ['-----END', 'PRIVATE KEY-----'].join(' ');

function generatePemPrivateKey(): string {
  const pair = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  return pair.privateKey;
}

describe('normalizePemInput', () => {
  it('正常多行 PEM 保持不变（含结尾换行）', () => {
    const pem = generatePemPrivateKey();
    expect(normalizePemInput(pem)).toBe(pem);
  });

  it('单行字面 \\n 转义还原为真换行', () => {
    const pem = generatePemPrivateKey();
    const singleLine = pem.trim().replace(/\r?\n/g, '\\n');
    expect(normalizePemInput(singleLine)).toBe(pem);
  });

  it('去掉成对外层单引号与双引号，并 trim 首尾空白', () => {
    const pem = generatePemPrivateKey();
    expect(normalizePemInput(`  "${pem.trim()}"  `)).toBe(pem);
    expect(normalizePemInput(`'${pem.trim()}'`)).toBe(pem);
    expect(normalizePemInput(`"${pem.trim().replace(/\r?\n/g, '\\n')}"`)).toBe(pem);
  });

  it('保证结尾有换行，且不成对引号不被误删', () => {
    expect(normalizePemInput('abc')).toBe('abc\n');
    expect(normalizePemInput('"abc')).toBe('"abc\n');
  });
});

describe('normalizePemMaterial', () => {
  it('PEM Buffer 转 utf8 并归一化，二进制 Buffer 原样返回', () => {
    const pem = generatePemPrivateKey();
    const singleLineBuf = Buffer.from(pem.trim().replace(/\r?\n/g, '\\n'), 'utf8');
    expect(normalizePemMaterial(singleLineBuf, 'PRIVATE KEY')).toBe(pem);

    const binary = Buffer.from([0x30, 0x82, 0x00, 0x01]);
    expect(normalizePemMaterial(binary, 'PRIVATE KEY')).toBe(binary);
  });
});

describe('canParsePrivateKey', () => {
  it('可解析的真实 RSA 私钥（字符串与 Buffer）返回 ok:true', () => {
    const pem = generatePemPrivateKey();
    expect(canParsePrivateKey(pem)).toEqual({ ok: true });
    expect(canParsePrivateKey(Buffer.from(pem, 'utf8'))).toEqual({ ok: true });
  });

  it('乱字符串与证书文本返回 ok:false，且 reason 不回显输入内容', () => {
    const garbage = 'not-a-private-key-0123456789';
    const garbageResult = canParsePrivateKey(garbage);
    expect(garbageResult.ok).toBe(false);
    if (!garbageResult.ok) {
      expect(garbageResult.reason).not.toContain(garbage);
    }

    const cert = [
      ['-----BEGIN', 'CERTIFICATE-----'].join(' '),
      'AAAA',
      ['-----END', 'CERTIFICATE-----'].join(' '),
    ].join('\n');
    expect(canParsePrivateKey(cert).ok).toBe(false);
  });

  it('畸形 PEM（有头但 base64 无法解析）返回 ok:false', () => {
    const malformed = [BEGIN_PRIVATE, 'AAAA', END_PRIVATE].join('\n');
    const result = canParsePrivateKey(malformed);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason.length).toBeGreaterThan(0);
    }
  });

  it('加密私钥（BEGIN ENCRYPTED PRIVATE KEY）返回 ok:false 且原因可读', () => {
    const { privateKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: {
        type: 'pkcs8',
        format: 'pem',
        cipher: 'aes-256-cbc',
        passphrase: 'test-passphrase',
      },
    });
    const result = canParsePrivateKey(privateKey);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toContain('加密私钥');
    }
  });
});

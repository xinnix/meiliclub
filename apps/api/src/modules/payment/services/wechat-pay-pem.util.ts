import { createPrivateKey } from 'node:crypto';

/**
 * 归一化 PEM 文本输入（环境变量 / 平台参数粘贴内容 / 文件内容）。
 * - trim；
 * - 去掉成对的外层单/双引号（仅首尾同时出现时）；
 * - 字面量 `\n`（反斜杠 + n）替换为真换行（PEM base64 内容不会出现反斜杠）；
 * - 保证结尾有换行。
 */
export function normalizePemInput(raw: string): string {
  let pem = raw.trim();
  if (
    pem.length >= 2 &&
    ((pem.startsWith('"') && pem.endsWith('"')) || (pem.startsWith("'") && pem.endsWith("'")))
  ) {
    pem = pem.slice(1, -1).trim();
  }
  pem = pem.replace(/\\n/g, '\n');
  if (pem.length > 0 && !pem.endsWith('\n')) {
    pem += '\n';
  }
  return pem;
}

/**
 * 文件内容若是 PEM 文本（含对应 marker）则归一化为字符串返回；
 * 二进制/非 PEM 内容原样返回（交由校验失败分支处理）。
 */
export function normalizePemMaterial(
  input: string | Buffer,
  marker: 'PRIVATE KEY' | 'PUBLIC KEY',
): string | Buffer {
  const text = typeof input === 'string' ? input : input.toString('utf8');
  if (!text.includes(marker)) return input;
  return normalizePemInput(text);
}

export interface PrivateKeyCheckResult {
  ok: boolean;
  /** 仅解析失败时存在 */
  reason?: string;
}

/**
 * 校验私钥 PEM 能否被 Node 解析。失败只返回可读原因，不回显私钥内容。
 */
export function canParsePrivateKey(pem: string | Buffer): PrivateKeyCheckResult {
  const text = typeof pem === 'string' ? pem : pem.toString('utf8');
  if (!text.includes('-----BEGIN') || !text.includes('PRIVATE KEY-----')) {
    return { ok: false, reason: '缺少 PEM 私钥头（-----BEGIN ... PRIVATE KEY-----）' };
  }
  if (text.includes('BEGIN ENCRYPTED PRIVATE KEY')) {
    return { ok: false, reason: '不支持加密私钥（BEGIN ENCRYPTED PRIVATE KEY），请导出未加密私钥' };
  }
  try {
    createPrivateKey(text);
    return { ok: true };
  } catch (error: any) {
    const raw = typeof error?.message === 'string' ? error.message : String(error);
    const reason = raw.split('\n')[0].trim().slice(0, 200) || '未知解析错误';
    return { ok: false, reason };
  }
}

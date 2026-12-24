import fs from 'node:fs';
import path from 'node:path';
import { canParsePrivateKey, normalizePemMaterial } from '../payment/services/wechat-pay-pem.util';

export type PayMode = 'direct' | 'partner';

/** 直连专属凭据：partner 模式复用 WX_PAY_SP_*，这些键不计入缺失 */
export const DIRECT_PAY_KEYS = new Set([
  'WX_PAY_MCH_ID',
  'WX_PAY_API_KEY',
  'WX_PAY_SERIAL_NO',
  'WX_PAY_PRIVATE_KEY_PEM',
  'WX_PAY_PUBLIC_KEY_ID',
  'WX_PAY_PUBLIC_KEY_PEM',
  'WX_PAY_PRIVATE_KEY_PATH',
  'WX_PAY_PUBLIC_KEY_PATH',
]);

/** 服务商专属凭据：direct 模式不参与体检缺失统计 */
export const PARTNER_PAY_KEYS = new Set([
  'WX_PAY_SP_MCH_ID',
  'WX_PAY_SP_API_KEY',
  'WX_PAY_SP_SERIAL_NO',
  'WX_PAY_SP_PRIVATE_KEY_PEM',
  'WX_PAY_SP_PUBLIC_KEY_ID',
  'WX_PAY_SP_PUBLIC_KEY_PEM',
]);

/** 经营洞察机器人长连接凭据：AIBOT_ENABLED 未开启时不要求配置 */
export const AIBOT_KEYS = new Set(['WX_WORK_AIBOT_ID', 'WX_WORK_AIBOT_SECRET']);

export interface OptionalContext {
  payMode: PayMode;
  aibotEnabled: boolean;
}

/**
 * 体检字段是否按「可选」处理（不计入缺失统计）：
 * - wepay：partner 模式下直连凭据免检；direct 模式下 partner 必填项（WX_PAY_SUB_MCH_ID）免检
 * - wepay_sp：direct 模式下服务商专属凭据免检
 * - aibot：AIBOT_ENABLED 未开启时机器人凭据免检
 */
export function resolveFieldOptional(
  groupKey: string,
  fieldKey: string,
  catalogOptional: boolean | undefined,
  ctx: OptionalContext,
): boolean {
  if (catalogOptional) return true;
  if (groupKey === 'wepay') {
    if (fieldKey === 'WX_PAY_SUB_MCH_ID') return ctx.payMode !== 'partner';
    if (ctx.payMode === 'partner' && DIRECT_PAY_KEYS.has(fieldKey)) return true;
  }
  if (groupKey === 'wepay_sp' && ctx.payMode !== 'partner') {
    return PARTNER_PAY_KEYS.has(fieldKey);
  }
  if (groupKey === 'aibot' && !ctx.aibotEnabled && AIBOT_KEYS.has(fieldKey)) return true;
  return false;
}

export interface PrivateKeyCheckResult {
  /** 是否已填写私钥来源（PEM 内容或路径） */
  configured: boolean;
  ok: boolean;
  message: string;
}

function defaultReadFile(filePath: string): Buffer | null {
  try {
    const resolved = path.resolve(filePath);
    if (!fs.existsSync(resolved)) return null;
    return fs.readFileSync(resolved);
  } catch {
    return null;
  }
}

/**
 * 微信支付私钥校验：存在性 + canParsePrivateKey 解析校验。
 * 语义与 WechatPayService / WechatPayPartnerClient 一致：PEM 内容优先，回落文件路径。
 */
export function checkWechatPayPrivateKey(opts: {
  payMode: PayMode;
  pem: string;
  filePath: string;
  readFile?: (filePath: string) => Buffer | null;
}): PrivateKeyCheckResult {
  const partner = opts.payMode === 'partner';
  const pem = opts.pem.trim();
  const filePath = opts.filePath.trim();
  const missingMessage = partner
    ? '需配置服务商私钥（WX_PAY_SP_PRIVATE_KEY_PEM 或路径）'
    : '需配置商户私钥（apiclient_key.pem 内容或路径）';

  if (!pem && !filePath) {
    return { configured: false, ok: false, message: missingMessage };
  }

  let material: string | Buffer | null = null;
  let sourceLabel = 'PEM 内容';
  if (pem && pem.includes('PRIVATE KEY')) {
    material = normalizePemMaterial(pem, 'PRIVATE KEY');
  } else if (filePath) {
    // 与 WechatPayService 一致：PEM 内容不含私钥头时回落文件路径
    sourceLabel = `私钥文件 ${filePath}`;
    const readFile = opts.readFile ?? defaultReadFile;
    material = readFile(filePath);
    if (material) material = normalizePemMaterial(material, 'PRIVATE KEY');
  } else if (pem) {
    // 无路径可回落：交给 canParsePrivateKey 给出可读原因
    material = normalizePemMaterial(pem, 'PRIVATE KEY');
  }

  if (!material) {
    return { configured: true, ok: false, message: `已填写私钥路径但无法读取文件：${filePath}` };
  }

  const parsed = canParsePrivateKey(material);
  if (!parsed.ok) {
    return {
      configured: true,
      ok: false,
      message: `私钥${sourceLabel}无法解析：${parsed.reason}`,
    };
  }
  return { configured: true, ok: true, message: '已配置且可解析' };
}

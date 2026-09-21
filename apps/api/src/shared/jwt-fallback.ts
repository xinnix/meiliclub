/**
 * JWT 密钥的开发环境兜底值与生产启动校验。
 *
 * 所有读取 JWT_SECRET 的位置必须引用这里的常量做兜底，
 * 禁止各自内联字符串（历史上曾散落两种不同的兜底串）。
 */
export const JWT_DEV_FALLBACK_SECRET = 'your-super-secret-jwt-key-change-in-production';

/** 历史上散落过的旧兜底串，生产校验时一并视为弱密钥拒绝 */
const KNOWN_WEAK_SECRETS = new Set([
  JWT_DEV_FALLBACK_SECRET,
  'your-secret-key-change-in-production',
]);

/**
 * 生产环境启动校验：JWT_SECRET 缺失、使用已知弱兜底值或长度不足 32 时
 * 直接抛错拒绝启动，避免静默用弱密钥签发 token。
 * 开发环境不校验（保留兜底不破坏本地 DX）。
 */
export function assertJwtSecretForProduction(): void {
  if (process.env.NODE_ENV !== 'production') return;
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32 || KNOWN_WEAK_SECRETS.has(secret)) {
    throw new Error(
      '[启动失败] 生产环境必须配置强 JWT_SECRET（至少 32 字符，且不得使用默认兜底值）。' +
        '可用 `openssl rand -base64 48` 生成后写入环境变量 JWT_SECRET。',
    );
  }
}

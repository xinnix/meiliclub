import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';

export const DEFAULT_CARD_COVER_FILE = 'default-card-cover.png';
/** 相对 UPLOAD_PATH 的托管路径，对应 wecom-card 的 /images/default-card-cover.png */
export const DEFAULT_CARD_COVER_REL_PATH = 'images/default-card-cover.png';

export type EnsureDefaultCardCoverResult = 'copied' | 'exists' | 'source-missing' | 'error';

/**
 * 启动时确保默认欢迎卡片封面存在于静态托管目录（UPLOAD_PATH/images/default-card-cover.png）。
 * wecom-card 拼装 `${SERVER_URL}/images/default-card-cover.png` 由 express.static(UPLOAD_PATH) 托管，
 * 源图在 apps/api/assets/ —— 新环境不复制会 404 导致企微卡片发送失败。幂等：已存在不覆盖。
 */
export function ensureDefaultCardCover(
  uploadPath: string,
  assetsDir: string,
): EnsureDefaultCardCoverResult {
  const target = path.resolve(uploadPath, DEFAULT_CARD_COVER_REL_PATH);
  if (existsSync(target)) return 'exists';
  const source = path.resolve(assetsDir, DEFAULT_CARD_COVER_FILE);
  if (!existsSync(source)) return 'source-missing';
  try {
    mkdirSync(path.dirname(target), { recursive: true });
    copyFileSync(source, target);
    return 'copied';
  } catch {
    return 'error';
  }
}

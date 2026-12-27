/**
 * 管理端顾客展示口径（统一回退链，避免各列表口径漂移）：
 * - 展示名：Contact 企微昵称 → User 昵称 → username（`wx_` 开头为微信静默注册占位，不直接露出，
 *   改为「微信顾客 · <userId 末 6 位>」）→ userId → '-'
 * - 手机号：User 手机号 → Contact 手机号 → '-'
 *
 * 背景：小程序静默登录只写 User.username=`wx_<openid>`，昵称/手机号为空；
 * 企微加好友回调把昵称/头像/手机号落在 Contact 侧，展示层需回退到 Contact 资料。
 */

export interface CustomerDisplayInput {
  userId?: string | null;
  nickname?: string | null;
  username?: string | null;
  contactNickname?: string | null;
}

export interface CustomerPhoneInput {
  phone?: string | null;
  contactPhone?: string | null;
}

function nonEmpty(v?: string | null): string | null {
  const t = v?.trim();
  return t ? t : null;
}

/** 微信静默登录生成的占位 username（wx_<openid>）：不可直接当作顾客名展示 */
export function isWechatPlaceholderUsername(username?: string | null): boolean {
  return nonEmpty(username)?.startsWith('wx_') ?? false;
}

/** 微信顾客短编号展示名：取 userId 末 6 位 */
export function wechatCustomerFallbackName(userId?: string | null): string {
  const id = nonEmpty(userId);
  if (!id) return '微信顾客';
  return `微信顾客 · ${id.slice(-6)}`;
}

export function resolveCustomerDisplayName(input: CustomerDisplayInput): string {
  const contactNickname = nonEmpty(input.contactNickname);
  if (contactNickname) return contactNickname;
  const nickname = nonEmpty(input.nickname);
  if (nickname) return nickname;
  const username = nonEmpty(input.username);
  if (username) {
    if (isWechatPlaceholderUsername(username)) {
      return wechatCustomerFallbackName(input.userId);
    }
    return username;
  }
  return nonEmpty(input.userId) ?? '-';
}

export function resolveCustomerDisplayPhone(input: CustomerPhoneInput): string {
  return nonEmpty(input.phone) ?? nonEmpty(input.contactPhone) ?? '-';
}

/** 主名下方的副行 username：与主名重复或为 wx_ 占位时不展示 */
export function resolveSecondaryUsername(input: CustomerDisplayInput): string | null {
  const username = nonEmpty(input.username);
  if (!username || isWechatPlaceholderUsername(username)) return null;
  return username === resolveCustomerDisplayName(input) ? null : username;
}

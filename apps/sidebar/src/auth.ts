/**
 * Member token 持久化与 OAuth 重登（存储唯一事实源）。
 *
 * 为什么 localStorage 而不是 sessionStorage：企微每个聊天的侧边栏是独立 webview，
 * sessionStorage 按 webview 隔离互不共享——换一个客户打开侧边栏就丢 token，
 * 每次都重走 OAuth 静默登录。localStorage 同源共享，登录一次直到过期/退出。
 *
 * 安全边界：token 为 2h 短期 Member JWT，仅可访问 /sidebar/* 数据面；
 * 过期由 http 层 401 → forceReauth 整页续登，无需长时效凭据。
 */
const TOKEN_KEY = 'meiliclub_member_token';
const OAUTH_GUARD_KEY = 'meiliclub_oauth_attempt_at';

export function readToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

function storeToken(token: string): void {
  localStorage.setItem(TOKEN_KEY, token);
}

export function clearToken(): void {
  localStorage.removeItem(TOKEN_KEY);
}

/** OAuth 防死循环标记（30s 内已尝试过则不再自动跳授权） */
export function lastOAuthAttempt(): number {
  return Number(sessionStorage.getItem(OAUTH_GUARD_KEY) || 0);
}

export function markOAuthAttempt(): void {
  sessionStorage.setItem(OAUTH_GUARD_KEY, String(Date.now()));
}

/** 401 无感续登防死循环：15s 内已续登过仍撞 401（token 签发/校验异常），不再整页跳转 */
const REAUTH_GUARD_KEY = 'meiliclub_reauth_at';

/** 强制重新走 OAuth（登录过期 401 时）：清 token + 清防死循环标记后整页跳授权 */
export function forceReauth(): void {
  const last = Number(sessionStorage.getItem(REAUTH_GUARD_KEY) || 0);
  if (Date.now() - last < 15_000) {
    throw new Error('登录态异常：续登后仍鉴权失败，请关闭侧边栏重新打开');
  }
  sessionStorage.setItem(REAUTH_GUARD_KEY, String(Date.now()));
  clearToken();
  sessionStorage.removeItem(OAUTH_GUARD_KEY);
  markNavReason('401 无感续登（整页跳 OAuth）');
  const next = encodeURIComponent(window.location.hash);
  window.location.href = `/api/sidebar/oauth/authorize${next ? `?next=${next}` : ''}`;
}

/**
 * 整页导航归因标记：任何主动触发整页跳转/reload 的出口先打标，
 * 新文档加载后读出（consumeNavReason），用于诊断「页面为什么被重新加载」
 */
const NAV_REASON_KEY = 'meiliclub_nav_reason';

export function markNavReason(reason: string): void {
  try {
    sessionStorage.setItem(NAV_REASON_KEY, JSON.stringify({ reason, at: Date.now() }));
  } catch {
    /* ignore */
  }
}

export function consumeNavReason(): string | null {
  try {
    const raw = sessionStorage.getItem(NAV_REASON_KEY);
    if (!raw) return null;
    sessionStorage.removeItem(NAV_REASON_KEY);
    const parsed = JSON.parse(raw) as { reason?: string; at?: number };
    if (!parsed?.reason || !parsed?.at || Date.now() - parsed.at > 60_000) return null;
    return parsed.reason;
  } catch {
    return null;
  }
}

/** 从地址栏解析 OAuth 回调带回的 token（兼容 query 与 hash 内 query） */
export function readTokenFromUrl(): string | null {
  const url = window.location;
  let params = new URLSearchParams(url.search);
  let token = params.get('token');
  if (token) return token;
  const hashQuery = url.hash.split('?')[1];
  if (hashQuery) {
    params = new URLSearchParams(hashQuery);
    token = params.get('token');
  }
  return token;
}

/**
 * 初始化 token：若 OAuth 回调携 token 则持久化并清理地址栏（防泄露）。
 * 返回 true 表示本次是回调落地，需刷新后进入主面板。
 */
export function initTokenFromUrl(): boolean {
  const urlToken = readTokenFromUrl();
  if (!urlToken) return false;
  storeToken(urlToken);
  // 保留 hash：OAuth 回调把 #/materials/… 深链带回来，只清 query 里的 token（防泄露），不洗路由
  const cleanUrl = window.location.origin + window.location.pathname + window.location.hash;
  window.history.replaceState({}, '', cleanUrl);
  return true;
}

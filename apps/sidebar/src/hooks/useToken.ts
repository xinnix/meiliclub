import {
  clearToken,
  initTokenFromUrl,
  lastOAuthAttempt,
  markOAuthAttempt,
  readToken,
} from '../auth';
import { DEV_TOKEN } from '../api/http';

export interface TokenState {
  token: string | null;
  clear: () => void;
}

/** Member JWT 管理：localStorage 持久（跨侧边栏 webview 共享）+ 落地后清理地址栏 token */
export function useToken(): TokenState {
  // dev 预览（#/dev 与 #/dev/materials）：绕过 OAuth 直接用 mock token，仅开发构建生效
  if (import.meta.env.DEV && window.location.hash.startsWith('#/dev')) {
    return { token: DEV_TOKEN, clear: () => {} };
  }
  const clear = () => {
    clearToken();
    // 打上 30s 防自动登录标记：退出后落在「手动重试」页而不是被静默授权立刻拉回
    markOAuthAttempt();
    window.location.reload();
  };
  return { token: readToken(), clear };
}

export { initTokenFromUrl, lastOAuthAttempt, markOAuthAttempt };

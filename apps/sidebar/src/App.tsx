import { initTokenFromUrl, lastOAuthAttempt, markOAuthAttempt, useToken } from './hooks/useToken';
import { isHandoffRoute } from './hooks/useWxAgent';
import { markNavReason } from './auth';
import { useWxAgent } from './hooks/useWxAgent';
import ProfilePanel from './pages/ProfilePanel';
import MaterialsPage from './pages/MaterialsPage';
import HandoffPage from './pages/HandoffPage';

// OAuth 回调落地：持久化 token 并清理地址栏（幂等，双调用无害）
void initTokenFromUrl();

/**
 * 静默授权自动跳转（snsapi_base 无感，不弹确认页）
 * 防死循环：30s 内已尝试过则停（OAuth 失败回来时不再无限重定向）
 * next 携当前 hash：OAuth 整页跳转会丢 #/materials/… 深链，服务端经 state 原样带回
 */
function autoAuthorize(): void {
  if (Date.now() - lastOAuthAttempt() < 30_000) return;
  markOAuthAttempt();
  markNavReason('无 token 自动跳授权');
  const next = encodeURIComponent(window.location.hash);
  window.location.href = `/api/sidebar/oauth/authorize${next ? `?next=${next}` : ''}`;
}

export default function App() {
  const { token, clear } = useToken();
  // 物料页（#/materials；dev 预览为 #/dev/materials）：内容维度路由，不进客户工具栏面板
  const isMaterials =
    window.location.hash.startsWith('#/materials') ||
    (import.meta.env.DEV && window.location.hash.startsWith('#/dev/materials'));
  // 交接深链页（#/handoff；dev 预览为 #/dev/handoff）：应用消息卡片打开，只读交接视图
  const isHandoff =
    isHandoffRoute() || (import.meta.env.DEV && window.location.hash.startsWith('#/dev/handoff'));
  const wx = useWxAgent(token);

  if (!token) {
    const retried = Date.now() - lastOAuthAttempt() < 30_000;
    if (!retried) {
      autoAuthorize();
      return (
        <div className="login-wrap">
          <h1>如故 Remo Copilot</h1>
          <p className="sub">正在自动登录…</p>
        </div>
      );
    }
    return (
      <div className="login-wrap">
        <h1>如故 Remo Copilot</h1>
        <p className="sub">自动登录未完成。请确认你在企业微信内打开本页面，或手动重试。</p>
        <button
          className="primary"
          onClick={() => {
            sessionStorage.removeItem('meiliclub_oauth_attempt_at');
            markNavReason('手动重试登录');
            const next = encodeURIComponent(window.location.hash);
            window.location.href = `/api/sidebar/oauth/authorize${next ? `?next=${next}` : ''}`;
          }}
        >
          重试登录
        </button>
      </div>
    );
  }

  if (isMaterials) {
    return (
      <div className="page-wrap">
        <MaterialsPage token={token} wx={wx} />
      </div>
    );
  }

  if (isHandoff) {
    return (
      <div className="page-wrap">
        <HandoffPage token={token} wx={wx} />
      </div>
    );
  }

  return <ProfilePanel token={token} wx={wx} onLogout={clear} />;
}

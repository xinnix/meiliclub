import { useEffect, useState, type ReactNode } from 'react';
import CopilotPanel from '../components/CopilotPanel';
import CustomerPanel from '../components/CustomerPanel';
import RecommendPanel from '../components/RecommendPanel';
import TagChips from '../components/TagChips';
import TaskPanel from '../components/TaskPanel';
import { fetchProfile, ProfileResponse } from '../api/profile';
import { useCopilotStream } from '../hooks/useCopilotStream';
import type { WxAgent } from '../hooks/useWxAgent';

/** 意向等级展示标签（ProfilePanel 徽章与交接深链页 HandoffPage 共用） */
export const INTENT_LABEL: Record<string, string> = {
  UNKNOWN: '意向未知',
  LOW: '低意向',
  MEDIUM: '中意向',
  HIGH: '高意向',
  CLOSING: '迫单期',
};

/** 速览行：行为标签 + 累计金额/积分 + 距上次下单天数（接口已有、前端计算） */
function quickLine(profile: ProfileResponse): string {
  const parts: string[] = [];
  const behavior = profile.tags.find((t) => t.source === 'BEHAVIOR');
  if (behavior) parts.push(behavior.name);
  const paidFen = profile.stats.totalPaidAmountFen;
  parts.push(paidFen > 0 ? `累计 ¥${Math.round(paidFen / 100).toLocaleString()}` : '暂无成交');
  if (profile.stats.pointsBalance > 0) parts.push(`积分 ${profile.stats.pointsBalance}`);
  if (profile.stats.lastOrderAt) {
    const days = Math.floor(
      (Date.now() - new Date(profile.stats.lastOrderAt).getTime()) / 86_400_000,
    );
    parts.push(days <= 0 ? '今天下单' : `${days} 天前下单`);
  }
  return parts.join(' · ');
}

type TabKey = 'follow' | 'recommend' | 'customer';

/* stroke 图标（15px 线性，currentColor）：铃铛=跟进 / 卡片=发卡 / 人像=客户 */
const TAB_ICONS: Record<TabKey, ReactNode> = {
  follow: (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M6 8a6 6 0 0 1 12 0c0 7 3 5 3 9H3c0-4 3-2 3-9" />
      <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
    </svg>
  ),
  recommend: (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <rect x="2" y="5" width="20" height="14" rx="2" />
      <path d="M2 10h20" />
    </svg>
  ),
  customer: (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" />
      <circle cx="12" cy="7" r="4" />
    </svg>
  ),
};

const TABS: { key: TabKey; label: string }[] = [
  { key: 'follow', label: '跟进' },
  { key: 'recommend', label: '发卡' },
  { key: 'customer', label: '客户' },
];

interface Props {
  token: string;
  /** JS-SDK 实例由 App 统一创建后传入：SDK 是全局单例，双实例 register 会互相
   * 覆盖回调，导致一方永远 ready=false、其超时定时器不断触发整页 reload（死循环） */
  wx: WxAgent;
  onLogout: () => void;
}

/** 加载骨架屏：贴近面板首屏布局（速览条/标签行/Tab 条/内容卡），撑满视口；
 * 底部状态条展示 loading 文案与 JS-SDK 阶段，出错时换错误文案 + 重试 */
function ProfileSkeleton({
  stage,
  diag,
  onRetry,
}: {
  stage: string;
  diag?: string | null;
  onRetry: () => void;
}) {
  return (
    <div className="sk-wrap">
      <div className="skeleton" aria-hidden>
        <div className="sk-quickbar">
          <div className="skel skel-circle" />
          <div className="sk-rows">
            <div className="skel sk-line" style={{ width: '42%' }} />
            <div className="skel sk-line" style={{ width: '68%' }} />
          </div>
        </div>
        <div className="sk-tags">
          <div className="skel sk-chip" />
          <div className="skel sk-chip" style={{ width: 64 }} />
          <div className="skel sk-chip" style={{ width: 44 }} />
        </div>
        <div className="sk-tabs">
          <div className="skel sk-tab" />
          <div className="skel sk-tab" />
          <div className="skel sk-tab" />
        </div>
        <div className="sk-card">
          <div className="skel sk-line" style={{ width: '30%' }} />
          <div className="skel sk-line" style={{ width: '92%' }} />
          <div className="skel sk-line" style={{ width: '76%' }} />
        </div>
        <div className="sk-card grow">
          <div className="skel sk-line" style={{ width: '38%' }} />
          <div className="skel sk-line" style={{ width: '84%' }} />
        </div>
      </div>
      <div className="sk-status">
        {diag ? (
          <>
            <p className="error-text diag">{diag}</p>
            <button onClick={onRetry}>重试</button>
          </>
        ) : (
          <>
            <div className="sk-dots" aria-hidden>
              <i />
              <i />
              <i />
            </div>
            <span className="sk-status-text">正在加载客户画像…</span>
            <p className="diag-subtle">JS-SDK：{stage}</p>
          </>
        )}
      </div>
    </div>
  );
}

/** 客户画像主面板：JS-SDK 签名 → 定位当前客户 → 拉画像 → 固定页头 + 3 Tab */
export default function ProfilePanel({ token, wx, onLogout }: Props) {
  const [profile, setProfile] = useState<ProfileResponse | null>(null);
  const [externalUserId, setExternalUserId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<TabKey>('follow');
  const [taskCount, setTaskCount] = useState(0);

  // 生成流提升到此处：CopilotPanel 渲染话术，RecommendPanel 复用 generationId 归因
  const stream = useCopilotStream(token);

  // 2. 聊天工具栏内定位当前客户
  useEffect(() => {
    if (!wx.ready) return;
    wx.getCurExternalContact()
      .then((r) => {
        if (!r.userId) throw new Error('未获取到当前会话客户');
        setExternalUserId(r.userId);
      })
      .catch((e) => setError(e.message));
  }, [wx.ready, wx]);

  // 3. 拉取客户画像（供自身与子面板「更新画像」后刷新复用）
  const refreshProfile = () => {
    if (!externalUserId) return;
    setLoading(true);
    fetchProfile(token, externalUserId)
      .then(setProfile)
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    refreshProfile();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalUserId, token]);

  if (error) {
    return (
      <div className="center feedback">
        <p className="error-text">{error}</p>
        <p className="diag">JS-SDK：{wx.stage}</p>
        <button onClick={() => window.location.reload()}>重试</button>
        <button onClick={onLogout}>重新登录</button>
      </div>
    );
  }

  if (loading || !profile) {
    const diag = wx.error || error;
    return (
      <ProfileSkeleton stage={wx.stage} diag={diag} onRetry={() => window.location.reload()} />
    );
  }

  return (
    <div className="panel">
      {/* 客户速览条：头像 + 姓名/意向徽章 + 一行关键信号，3 秒看清「这人是谁」 */}
      <header className="quickbar">
        <div className="quickbar-main">
          <div className="avatar">
            {profile.external?.avatarUrl ? (
              <img src={profile.external.avatarUrl} alt="" />
            ) : (
              (profile.contact.nickname?.[0] ?? '客')
            )}
          </div>
          <div className="meta">
            <div className="name-row">
              <span className="name">
                {profile.external?.userName ?? profile.contact.nickname ?? '未命名客户'}
              </span>
              <span className={`intent-badge intent-${profile.contact.intentLevel}`}>
                {INTENT_LABEL[profile.contact.intentLevel] ?? profile.contact.intentLevel}
              </span>
            </div>
            <div className="quick-line">{quickLine(profile)}</div>
          </div>
          <button className="icon-btn" title="退出登录" onClick={onLogout}>
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden
            >
              <path d="M18.36 6.64a9 9 0 1 1-12.73 0" />
              <line x1="12" y1="2" x2="12" y2="12" />
            </svg>
          </button>
        </div>
        <TagChips tags={profile.tags} />
      </header>

      <nav className="tab-bar">
        {TABS.map((t) => (
          <button
            key={t.key}
            className={`tab-item${activeTab === t.key ? ' active' : ''}`}
            onClick={() => setActiveTab(t.key)}
          >
            {TAB_ICONS[t.key]}
            {t.label}
            {t.key === 'follow' && taskCount > 0 && <span className="tab-badge">{taskCount}</span>}
          </button>
        ))}
      </nav>

      {/* tab 保活：display:none 切换（不卸载），SSE 流式生成到一半切走不中断 */}
      <div className={`tab-page${activeTab === 'follow' ? '' : ' hidden'}`}>
        {/* 待跟进置顶（F7：生命周期任务到期提醒） */}
        <TaskPanel
          token={token}
          wx={wx}
          externalUserId={externalUserId!}
          onCount={setTaskCount}
          onOpenCustomer={() => setActiveTab('customer')}
        />
        <CopilotPanel
          token={token}
          wx={wx}
          externalUserId={externalUserId!}
          stream={stream}
          onProfileUpdated={refreshProfile}
        />
      </div>
      <div className={`tab-page${activeTab === 'recommend' ? '' : ' hidden'}`}>
        <RecommendPanel token={token} wx={wx} externalUserId={externalUserId!} stream={stream} />
      </div>
      <div className={`tab-page${activeTab === 'customer' ? '' : ' hidden'}`}>
        <CustomerPanel profile={profile} token={token} externalUserId={externalUserId!} />
      </div>
    </div>
  );
}

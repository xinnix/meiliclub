import { useEffect, useRef, useState, type ReactNode } from 'react';
import CopilotPanel from '../components/CopilotPanel';
import Collapse from '../components/Collapse';
import CustomerProfileCard from '../components/CustomerProfileCard';
import OrderHistory from '../components/OrderHistory';
import RecentSession from '../components/RecentSession';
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

/** 速览两个关键数字：累计金额 + 距上次下单天数/积分（接口已有、前端计算） */
function quickStats(profile: ProfileResponse): { label: string; value: string }[] {
  const stats: { label: string; value: string }[] = [];
  const paidFen = profile.stats.totalPaidAmountFen;
  stats.push({
    label: '累计消费',
    value: paidFen > 0 ? `¥${Math.round(paidFen / 100).toLocaleString()}` : '—',
  });
  if (profile.stats.lastOrderAt) {
    const days = Math.floor(
      (Date.now() - new Date(profile.stats.lastOrderAt).getTime()) / 86_400_000,
    );
    stats.push({ label: '上次下单', value: days <= 0 ? '今天' : `${days} 天` });
  }
  if (profile.stats.pointsBalance > 0) {
    stats.push({ label: '积分', value: String(profile.stats.pointsBalance) });
  }
  return stats.slice(0, 3);
}

function fmtDate(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

type TabKey = 'follow' | 'recommend';

/* stroke 图标（15px 线性，currentColor）：铃铛=跟进 / 卡片=推荐 */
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
};

const TABS: { key: TabKey; label: string }[] = [
  { key: 'follow', label: '跟进' },
  { key: 'recommend', label: '推荐' },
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

/** 客户画像主面板：JS-SDK 签名 → 定位当前客户 → 拉画像 → 固定页头 + 两 Tab
 * ① 跟进：任务简卡 + AI 话术（首屏）+ 画像/记忆融合卡 + 订单/会话折叠
 * ② 推荐：画像推荐 + 全局产品搜索 + 发卡 */
export default function ProfilePanel({ token, wx, onLogout }: Props) {
  const [profile, setProfile] = useState<ProfileResponse | null>(null);
  const [externalUserId, setExternalUserId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<TabKey>('follow');
  const [sessionOpen, setSessionOpen] = useState(false);
  const sessionRef = useRef<HTMLDivElement>(null);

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

  // 切换客户 ⇒ 清空 AI 生成状态（中止在途流，意图 guard 重置）
  useEffect(() => {
    stream.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalUserId]);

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

  /** ESCALATION 卡「查看会话上下文」：切回跟进 Tab、展开最近会话并滚动到位
   * （TaskPanel 在 Tab 区之外，ESCALATION 的会话上下文在跟进 Tab 内） */
  const openSession = () => {
    setActiveTab('follow');
    setSessionOpen(true);
    // 双 rAF：等 tab-page 从 display:none 重排可见后再滚动（单帧可能早于重排）
    requestAnimationFrame(() =>
      requestAnimationFrame(() =>
        sessionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
      ),
    );
  };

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
      {/* 待跟进：销售跨客户全局待办，不属于任何 Tab，固定在面板最顶（quickbar 之上） */}
      <TaskPanel
        token={token}
        wx={wx}
        externalUserId={externalUserId!}
        onOpenSession={openSession}
      />

      {/* 客户速览卡：头像 + 姓名/意向徽章 + 两个关键数字 + 标签，3 秒看清「这人是谁」 */}
      <header className="card quickbar">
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
        <div className="qb-stats">
          {quickStats(profile).map((s) => (
            <div key={s.label} className="qb-stat">
              <b>{s.value}</b>
              <span>{s.label}</span>
            </div>
          ))}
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
          </button>
        ))}
      </nav>

      {/* tab 保活：display:none 切换（不卸载），SSE 流式生成到一半切走不中断 */}
      <div className={`tab-page${activeTab === 'follow' ? '' : ' hidden'}`}>
        {/* AI 话术：点选风格生成，保持在首屏可见 */}
        <CopilotPanel token={token} wx={wx} externalUserId={externalUserId!} stream={stream} />
        {/* 画像 + 记忆融合卡：画像段落 + 记忆紧凑单行（管理模式查改删） */}
        <CustomerProfileCard
          token={token}
          externalUserId={externalUserId!}
          profileSummary={profile.contact.profileSummary}
          profileUpdatedAt={profile.contact.profileUpdatedAt}
          profileLocked={profile.contact.profileLocked}
          memories={profile.memories ?? []}
          onProfileUpdated={refreshProfile}
        />
        {/* 低频查询区：默认收起 */}
        <Collapse
          title="历史订单"
          extra={`共 ${profile.orders.length} 单 · 首单 ${fmtDate(profile.stats.firstOrderAt)}`}
        >
          <OrderHistory orders={profile.orders} />
        </Collapse>
        <div ref={sessionRef}>
          <Collapse
            title="最近会话"
            extra={`${profile.recentMessages.length} 条`}
            open={sessionOpen}
            onOpenChange={setSessionOpen}
          >
            <RecentSession messages={profile.recentMessages} />
          </Collapse>
        </div>
      </div>
      <div className={`tab-page${activeTab === 'recommend' ? '' : ' hidden'}`}>
        <RecommendPanel token={token} wx={wx} externalUserId={externalUserId!} stream={stream} />
      </div>
    </div>
  );
}

import { useEffect, useState, type ReactNode } from 'react';
import CopilotPanel from '../components/CopilotPanel';
import CustomerPanel from '../components/CustomerPanel';
import RecommendPanel from '../components/RecommendPanel';
import TagChips from '../components/TagChips';
import TaskPanel from '../components/TaskPanel';
import { fetchProfile, ProfileResponse } from '../api/profile';
import { useCopilotStream } from '../hooks/useCopilotStream';
import { useWxAgent } from '../hooks/useWxAgent';

const INTENT_LABEL: Record<string, string> = {
  UNKNOWN: '未知',
  LOW: '低',
  MEDIUM: '中',
  HIGH: '高',
  CLOSING: '迫单',
};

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
  onLogout: () => void;
}

/** 客户画像主面板：JS-SDK 签名 → 定位当前客户 → 拉画像 → 固定页头 + 3 Tab */
export default function ProfilePanel({ token, onLogout }: Props) {
  const [profile, setProfile] = useState<ProfileResponse | null>(null);
  const [externalUserId, setExternalUserId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<TabKey>('follow');
  const [taskCount, setTaskCount] = useState(0);

  const wx = useWxAgent(token);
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
        <p className="diag">JS-SDK 阶段：{wx.stage}</p>
        <button onClick={() => window.location.reload()}>重试</button>
        <button onClick={onLogout}>重新登录</button>
      </div>
    );
  }

  if (loading || !profile) {
    const diag = wx.error || error;
    return (
      <div className="center feedback loading">
        <p>正在加载客户画像…</p>
        <p className="diag">JS-SDK 阶段：{wx.stage}</p>
        {diag && <p className="error-text diag">{diag}</p>}
        {diag && <button onClick={() => window.location.reload()}>重试</button>}
      </div>
    );
  }

  return (
    <div className="panel">
      <header className="contact-header">
        <div className="avatar">
          {profile.external?.avatarUrl ? (
            <img src={profile.external.avatarUrl} alt="" />
          ) : (
            (profile.contact.nickname?.[0] ?? '客')
          )}
        </div>
        <div className="meta">
          <div className="name">
            {profile.external?.userName ?? profile.contact.nickname ?? '未命名客户'}
          </div>
          <div className="sub">
            意向度：{INTENT_LABEL[profile.contact.intentLevel] ?? profile.contact.intentLevel}
          </div>
        </div>
        <button className="link" onClick={onLogout}>
          退出
        </button>
      </header>

      <TagChips tags={profile.tags} />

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

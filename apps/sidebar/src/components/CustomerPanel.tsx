import OrderHistory from './OrderHistory';
import RecentSession from './RecentSession';
import MemoryCard from './MemoryCard';
import type { ProfileResponse } from '../api/profile';

/** 相对时间（前端简版：n 分钟前/n 小时前/n 天前/n 个月前） */
function relativeTime(iso: string | null): string {
  if (!iso) return '';
  const ms = Date.now() - new Date(iso).getTime();
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return '刚刚';
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} 天前`;
  return `${Math.floor(days / 30)} 个月前`;
}

/** 客户资料面板：画像摘要卡（记忆库雏形）+ 结构化记忆卡 + 统计 + 历史订单 + 最近 KF 会话（低频查询区） */
export default function CustomerPanel({
  profile,
  token,
  externalUserId,
}: {
  profile: ProfileResponse;
  token: string;
  externalUserId: string;
}) {
  const stats = [
    { label: '累计订单', value: String(profile.stats.totalOrders) },
    { label: '已支付', value: String(profile.stats.paidOrders) },
    { label: '累计金额', value: `¥${(profile.stats.totalPaidAmountFen / 100).toFixed(2)}` },
    { label: '积分', value: String(profile.stats.pointsBalance) },
  ];
  const { profileSummary, profileUpdatedAt, profileLocked } = profile.contact;

  return (
    <>
      <section className="section profile-summary">
        <div className="section-title-row">
          <h3>客户画像</h3>
          <span className="summary-meta">
            {profileLocked && <span className="tag tag-locked">已锁定</span>}
            {profileUpdatedAt && (
              <span className="ghost">{relativeTime(profileUpdatedAt)}更新</span>
            )}
          </span>
        </div>
        {profileSummary ? (
          <p className="summary-body">{profileSummary}</p>
        ) : (
          <p className="ghost">
            暂无画像：粘贴对话后点「更新画像」立即生成，或随客户咨询/下单自动更新
          </p>
        )}
      </section>
      <MemoryCard
        token={token}
        externalUserId={externalUserId}
        initialMemories={profile.memories ?? []}
      />
      <section className="stats">
        {stats.map((s) => (
          <div key={s.label} className="stat">
            <div className="value">{s.value}</div>
            <div className="label">{s.label}</div>
          </div>
        ))}
      </section>
      <OrderHistory orders={profile.orders} />
      <RecentSession messages={profile.recentMessages} />
    </>
  );
}

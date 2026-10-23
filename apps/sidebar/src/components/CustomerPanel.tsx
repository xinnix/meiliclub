import { useState } from 'react';
import Collapse from './Collapse';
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

function fmtDate(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

/** 画像正文：默认限 4 行，长文「展开全部」（二级） */
function ClampText({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <p className={`summary-body clampable${open ? ' open' : ''}`}>{text}</p>
      {text.length > 100 && (
        <button className="link clamp-toggle" onClick={() => setOpen(!open)}>
          {open ? '收起' : '展开全部'}
        </button>
      )}
    </>
  );
}

/**
 * 客户资料面板（查询区，低频）：全部折叠二级化——
 * 画像默认展开（限高），记忆仅禁忌组展开，订单/会话默认收起、头部带数量与时间
 */
export default function CustomerPanel({
  profile,
  token,
  externalUserId,
}: {
  profile: ProfileResponse;
  token: string;
  externalUserId: string;
}) {
  const { profileSummary, profileUpdatedAt, profileLocked } = profile.contact;

  return (
    <>
      <Collapse
        title="客户画像"
        defaultOpen
        extra={
          <>
            {profileLocked && <span className="tag tag-locked">已锁定</span>}
            {profileUpdatedAt && <span>{relativeTime(profileUpdatedAt)}更新</span>}
          </>
        }
      >
        {profileSummary ? (
          <ClampText text={profileSummary} />
        ) : (
          <p className="ghost">
            暂无画像：在「跟进」页粘贴对话后点「更新画像」立即生成，或随客户咨询/下单自动更新
          </p>
        )}
      </Collapse>

      <MemoryCard
        token={token}
        externalUserId={externalUserId}
        initialMemories={profile.memories ?? []}
      />

      <Collapse
        title="历史订单"
        extra={`共 ${profile.orders.length} 单 · 首单 ${fmtDate(profile.stats.firstOrderAt)}`}
      >
        <OrderHistory orders={profile.orders} />
      </Collapse>

      <Collapse title="最近会话" extra={`${profile.recentMessages.length} 条`}>
        <RecentSession messages={profile.recentMessages} />
      </Collapse>
    </>
  );
}

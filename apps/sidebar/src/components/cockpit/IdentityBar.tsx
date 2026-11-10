import { useState } from 'react';
import { INTENT_LABEL } from '../../pages/ProfilePanel';
import ProfileBrief from './ProfileBrief';
import MemoryModal from './MemoryModal';
import { relativeTime } from '../../lib/reltime';
import type { ProfileResponse, MemoryBrief } from '../../api/profile';
import type { Lamp } from '../../lib/insight';

interface Props {
  profile: ProfileResponse;
  lamp: Lamp;
  lampText: string | null;
}

const DAY = 86_400_000;

/** 行程三数：累计消费 / 距上次下单 / 积分（接口已有，前端算） */
function tripLine(profile: ProfileResponse): string {
  const parts: string[] = [];
  const paid = profile.stats.totalPaidAmountFen;
  parts.push(paid > 0 ? `累计 ¥${Math.round(paid / 100).toLocaleString()}` : '未消费');
  if (profile.stats.lastOrderAt) {
    const days = Math.floor((Date.now() - new Date(profile.stats.lastOrderAt).getTime()) / DAY);
    parts.push(days <= 0 ? '今天下过单' : `${days} 天未购`);
  }
  if (profile.stats.pointsBalance > 0) parts.push(`${profile.stats.pointsBalance} 积分`);
  return parts.join(' · ');
}

/**
 * 身份卡（卡头「全景画像」）：谁 + 多重要 + 走到哪一步 + 她是什么样的人。
 * 画像两层：概览总结（默认一段连续的话，3 行内）→ 展开画像条目（每条形成时间+权重）；禁忌红标签行点击只读弹窗。
 * 结构化记忆在「客户动态记忆」手风琴（主存储 UI 归位），画像卡不重复渲染。
 * 告警灯只在有风险时出现，红=禁忌/转人工/投诉，橙=安全顾虑/复购到期。
 */
export default function IdentityBar({ profile, lamp, lampText }: Props) {
  const name = profile.external?.userName ?? profile.contact.nickname ?? '未命名客户';
  const [modalMemory, setModalMemory] = useState<MemoryBrief | null>(null);
  const taboos = profile.memories.filter((m) => m.type === 'TABOO');

  return (
    <header className="cx-identity">
      <div className="cx-card-head">
        <span className="cx-card-title">全景画像</span>
        {profile.contact.profileUpdatedAt && (
          <span className="cx-card-sub">
            更新于 {relativeTime(profile.contact.profileUpdatedAt)}
          </span>
        )}
      </div>
      <div className="cx-identity-row">
        <div className="cx-avatar">
          {profile.external?.avatarUrl ? (
            <img src={profile.external.avatarUrl} alt="" />
          ) : (
            (profile.contact.nickname?.[0] ?? '客')
          )}
        </div>
        <div className="cx-id-main">
          <div className="cx-id-namerow">
            <span className="cx-name">{name}</span>
            <span className={`intent-badge intent-${profile.contact.intentLevel}`}>
              {INTENT_LABEL[profile.contact.intentLevel] ?? profile.contact.intentLevel}
            </span>
          </div>
          <div className="cx-trip">{tripLine(profile)}</div>
        </div>
        {lamp && lampText && (
          <span className={`cx-lamp ${lamp === 'RED' ? 'red' : 'amber'}`} title={lampText}>
            <i aria-hidden />
            {lampText}
          </span>
        )}
      </div>
      <ProfileBrief
        profileSummary={profile.contact.profileSummary}
        points={profile.contact.profilePoints ?? []}
      />
      {taboos.length > 0 && (
        <div className="cx-taboo-chips">
          {taboos.map((m) => (
            <button key={m.id} className="cx-chip taboo" onClick={() => setModalMemory(m)}>
              {m.subject}
            </button>
          ))}
        </div>
      )}
      <MemoryModal memory={modalMemory} onClose={() => setModalMemory(null)} />
    </header>
  );
}

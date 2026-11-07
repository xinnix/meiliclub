import { INTENT_LABEL } from '../../pages/ProfilePanel';
import ProfileBrief from './ProfileBrief';
import type { ProfileResponse } from '../../api/profile';
import type { Lamp } from '../../lib/insight';

interface Props {
  profile: ProfileResponse;
  lamp: Lamp;
  lampText: string | null;
  onLogout: () => void;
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
 * 画像要点首页默认保留 1 条（风险置顶），其余走「展开其余 N 条」手动展开，不再整节折叠。
 * 告警灯只在有风险时出现，红=禁忌/转人工/投诉，橙=安全顾虑/复购到期。
 */
export default function IdentityBar({ profile, lamp, lampText, onLogout }: Props) {
  const name = profile.external?.userName ?? profile.contact.nickname ?? '未命名客户';
  return (
    <header className="cx-identity">
      <div className="cx-card-head">
        <span className="cx-card-title">全景画像</span>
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
      <ProfileBrief profileSummary={profile.contact.profileSummary} />
    </header>
  );
}

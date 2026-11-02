import { INTENT_LABEL } from '../../pages/ProfilePanel';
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
 * 身份条：谁 + 多重要 + 走到哪一步。两行封顶（身份 / 行程），
 * 不做第三行——标签已下沉为「记下了」里的事实，需要时由结论引用。
 * 告警灯只在有风险时出现，红=禁忌/转人工/投诉，橙=安全顾虑/复购到期。
 */
export default function IdentityBar({ profile, lamp, lampText, onLogout }: Props) {
  const name = profile.external?.userName ?? profile.contact.nickname ?? '未命名客户';
  return (
    <header className="cx-identity">
      <div className="cx-identity-row">
        <div className="cx-avatar">
          {profile.external?.avatarUrl ? (
            <img src={profile.external.avatarUrl} alt="" />
          ) : (
            (profile.contact.nickname?.[0] ?? '客')
          )}
        </div>
        <span className="cx-name">{name}</span>
        <span className={`intent-badge intent-${profile.contact.intentLevel}`}>
          {INTENT_LABEL[profile.contact.intentLevel] ?? profile.contact.intentLevel}
        </span>
        <span className="cx-spacer" />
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
      <div className="cx-trip">{tripLine(profile)}</div>
    </header>
  );
}

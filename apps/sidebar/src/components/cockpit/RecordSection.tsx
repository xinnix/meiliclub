import { useRef, useState } from 'react';
import CustomerProfileCard from '../CustomerProfileCard';
import OrderHistory from '../OrderHistory';
import RecentSession from '../RecentSession';
import type { ProfileResponse } from '../../api/profile';
import { EVIDENCE_LABEL, type Evidence } from '../../lib/insight';

interface Props {
  profile: ProfileResponse;
  evidence: Evidence[];
  token: string;
  externalUserId: string;
  /** 受控展开（ESCALATION「查看会话上下文」联动） */
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onProfileUpdated: () => void;
}

/** 时间线首屏最多几行（其余折叠，避免把页面拖长） */
const VISIBLE = 12;

function fmtDay(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

/**
 * 记下了：画像/记忆/订单/会话/待办不再各占一块，而是同一条时间线上的事实。
 * 默认折叠成一行（消费、会话、记忆各多少），需要时才展开；
 * 同一批事实也供「现在」的依据 chips 引用——只存一处，被引用时浮上来。
 */
export default function RecordSection({
  profile,
  evidence,
  token,
  externalUserId,
  open,
  onOpenChange,
  onProfileUpdated,
}: Props) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const [full, setFull] = useState<'none' | 'orders' | 'sessions'>('none');
  const sessions = evidence.filter((e) => e.kind === 'SESSION').length;
  const orders = evidence.filter((e) => e.kind === 'ORDER').length;
  const memories = profile.memories.length;
  const shown = evidence.filter((e) => e.kind !== 'PROFILE').slice(0, VISIBLE);

  return (
    <section className={`cx-record${open ? ' open' : ''}`}>
      <button className="cx-record-head" aria-expanded={open} onClick={() => onOpenChange(!open)}>
        <span className="cx-label">记下了</span>
        <span className="cx-record-meta">
          {sessions} 次会话 · {orders} 单 · {memories} 条记忆
        </span>
        <svg
          className="cx-record-chevron"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          <path d="M9 6l6 6-6 6" />
        </svg>
      </button>

      {open && (
        <div className="cx-record-body" ref={bodyRef}>
          {profile.contact.profileSummary && (
            <>
              <div className="cx-label">画像</div>
              <p className="cx-record-profile">{profile.contact.profileSummary}</p>
            </>
          )}

          <ol className="cx-timeline">
            {shown.map((e) => (
              <li key={e.id} className={e.kind === 'TABOO' ? 'taboo' : undefined}>
                <span className="cx-tl-date">
                  {e.at ? fmtDay(new Date(e.at).toISOString()) : '—'}
                </span>
                <span className="cx-tl-kind">{EVIDENCE_LABEL[e.kind]}</span>
                <span className="cx-tl-fact">{e.fact}</span>
              </li>
            ))}
            {shown.length === 0 && <li className="cx-empty">还没有留下什么记录</li>}
          </ol>
          {evidence.length > VISIBLE && (
            <div className="cx-empty">……另有 {evidence.length - VISIBLE} 条更早的记录</div>
          )}

          {/* 完整视图：时间线只给一句话事实，需要看单据/全文时才展开 */}
          <div className="cx-record-full">
            <button
              className={`cx-mini ${full === 'orders' ? 'primary' : 'plain'}`}
              onClick={() => setFull(full === 'orders' ? 'none' : 'orders')}
            >
              订单 {profile.orders.length}
            </button>
            <button
              className={`cx-mini ${full === 'sessions' ? 'primary' : 'plain'}`}
              onClick={() => setFull(full === 'sessions' ? 'none' : 'sessions')}
            >
              会话 {profile.recentMessages.length}
            </button>
          </div>
          {full === 'orders' && <OrderHistory orders={profile.orders} />}
          {full === 'sessions' && <RecentSession messages={profile.recentMessages} />}

          <CustomerProfileCard
            token={token}
            externalUserId={externalUserId}
            profileSummary={profile.contact.profileSummary}
            profileUpdatedAt={profile.contact.profileUpdatedAt}
            profileLocked={profile.contact.profileLocked}
            memories={profile.memories ?? []}
            onProfileUpdated={onProfileUpdated}
          />
        </div>
      )}
    </section>
  );
}

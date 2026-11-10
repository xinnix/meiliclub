import { useState } from 'react';
import MemoriesBlock from './MemoriesBlock';
import TagsBlock from './TagsBlock';
import SubHead from './SubHead';
import OrderHistory from '../OrderHistory';
import RecentSession from '../RecentSession';
import type { ProfileResponse } from '../../api/profile';

interface Props {
  profile: ProfileResponse;
  /** 受控展开（ESCALATION「查看会话上下文」联动）：外层折叠 + 会话节 */
  open: boolean;
  onOpenChange: (v: boolean) => void;
  sessionsOpen: boolean;
  onSessionsOpenChange: (v: boolean) => void;
}

/**
 * 客户动态记忆：记忆/订单/会话/标签的渐进展开（手风琴），画像卡只承载概览+画像条目。
 * 四节全收起，需要细看再展开——一次只铺一层，不把整段历史一次糊在脸上。会话节受控（转人工联动直达）。
 */
export default function RecordSection({
  profile,
  open,
  onOpenChange,
  sessionsOpen,
  onSessionsOpenChange,
}: Props) {
  const [memoryOpen, setMemoryOpen] = useState(false);
  const [ordersOpen, setOrdersOpen] = useState(false);
  const [tagsOpen, setTagsOpen] = useState(false);
  // 会话计数与 buildEvidence 同口径：客户原话 + 销售粘贴（客服话术不算）
  const sessionCount = profile.recentMessages.filter(
    (m) => m.role === 'user' || m.role === 'customer' || m.role === 'note',
  ).length;

  return (
    <section className={`cx-record${open ? ' open' : ''}`}>
      <button className="cx-record-head" aria-expanded={open} onClick={() => onOpenChange(!open)}>
        <span className="cx-card-title">客户动态记忆</span>
        <span className="cx-record-meta">
          {sessionCount} 次会话 · {profile.orders.length} 单 · {profile.memories.length} 条记忆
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
        <div className="cx-record-body">
          <div className="cx-sec">
            <SubHead
              label="记忆"
              meta={`${profile.memories.length} 条`}
              open={memoryOpen}
              onClick={() => setMemoryOpen(!memoryOpen)}
            />
            {memoryOpen && <MemoriesBlock memories={profile.memories ?? []} />}
          </div>

          <div className="cx-sec">
            <SubHead
              label="订单"
              meta={`${profile.orders.length} 单`}
              open={ordersOpen}
              onClick={() => setOrdersOpen(!ordersOpen)}
            />
            {ordersOpen && <OrderHistory orders={profile.orders} />}
          </div>

          <div className="cx-sec">
            <SubHead
              label="会话"
              meta={`${sessionCount} 条`}
              open={sessionsOpen}
              onClick={() => onSessionsOpenChange(!sessionsOpen)}
            />
            {sessionsOpen && <RecentSession messages={profile.recentMessages} />}
          </div>

          <div className="cx-sec">
            <SubHead
              label="标签"
              meta={`${profile.tags.length} 个`}
              open={tagsOpen}
              onClick={() => setTagsOpen(!tagsOpen)}
            />
            {tagsOpen && <TagsBlock tags={profile.tags ?? []} />}
          </div>
        </div>
      )}
    </section>
  );
}

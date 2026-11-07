import { useState } from 'react';
import type { MemoryBrief } from '../../api/profile';

/** 组序：禁忌置顶（健康安全优先），授权殿后（与 API 侧 formatForPrompt 同序） */
const TYPE_ORDER = ['TABOO', 'PREFERENCE', 'CYCLE', 'CONTEXT', 'HISTORY', 'AUTHORIZATION'] as const;

const TYPE_LABEL: Record<MemoryBrief['type'], string> = {
  TABOO: '禁忌',
  PREFERENCE: '偏好',
  CYCLE: '周期',
  CONTEXT: '场景',
  HISTORY: '历史',
  AUTHORIZATION: '授权',
};

/** 读模式下记忆单行条数上限（超出收起，点「展开其余」） */
const MEMORY_VISIBLE = 8;

interface Props {
  /** 全量记忆（profile.memories），只读展示：AI 随对话自动提取维护 */
  memories: MemoryBrief[];
}

/**
 * 记忆区（「客户动态记忆」第二层，单源）：ContactMemory 全量列表，只读。
 * 禁忌置顶红底（红线优先读）、待确认带 badge；行点击展开全文。
 */
export default function MemoriesBlock({ memories }: Props) {
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [showAll, setShowAll] = useState(false);

  const typeIndex = (t: string) => TYPE_ORDER.indexOf(t as (typeof TYPE_ORDER)[number]);
  const sorted = [...memories].sort((a, b) => typeIndex(a.type) - typeIndex(b.type));
  const visible = showAll ? sorted : sorted.slice(0, MEMORY_VISIBLE);

  const toggleExpand = (id: string) =>
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <div className="cx-sec-body">
      <div className="cp-memory-block">
        {sorted.length === 0 ? (
          <p className="ghost">暂无结构化记忆：AI 会随对话自动提取偏好/禁忌</p>
        ) : (
          visible.map((m) => {
            const open = expandedIds.has(m.id);
            return (
              <div
                key={m.id}
                className={`memory${m.type === 'TABOO' ? ' taboo' : ''}${m.status === 'NEEDS_REVIEW' ? ' review' : ''}${open ? ' open' : ''}`.trimEnd()}
              >
                <button
                  className="memory-main"
                  aria-expanded={open}
                  onClick={() => toggleExpand(m.id)}
                >
                  <span className="memory-type">{TYPE_LABEL[m.type]}</span>
                  <span className="memory-text">
                    <b>{m.subject}</b> {m.content}
                    {m.locked && <span className="lock">已锁</span>}
                  </span>
                  {m.status === 'NEEDS_REVIEW' && <span className="memory-flag">待确认</span>}
                  <svg
                    className="memory-chevron"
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
              </div>
            );
          })
        )}
        {!showAll && sorted.length > MEMORY_VISIBLE && (
          <button className="link cp-more-toggle" onClick={() => setShowAll(true)}>
            展开其余 {sorted.length - MEMORY_VISIBLE} 条
          </button>
        )}
      </div>
    </div>
  );
}

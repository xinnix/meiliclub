import { useEffect } from 'react';
import type { MemoryBrief } from '../../api/profile';
import { relativeTime } from '../../lib/reltime';

const TYPE_LABEL: Record<MemoryBrief['type'], string> = {
  TABOO: '禁忌',
  PREFERENCE: '偏好',
  CYCLE: '周期',
  CONTEXT: '场景',
  HISTORY: '历史',
  AUTHORIZATION: '授权',
};

/** 来源映射（sourceType → 展示）：run 级为 AI 提取，其余为人工通道 */
const SOURCE_LABEL: Record<string, string> = {
  profile_run: 'AI 提取',
  manual: '人工录入',
  admin: '人工录入',
  sidebar: '人工录入',
};

interface Props {
  /** null = 关闭（受控单 state，禁忌 chips 与细节行共用同一弹窗实例） */
  memory: MemoryBrief | null;
  onClose: () => void;
}

/**
 * 记忆详情弹窗（只读，禁牺牲红线 P1 无关）：全文 + 来源摘录 + 时间 + 置信 + 状态五要素溯源。
 * 侧边栏首个浮层——浮层影 --shadow-float 为 DESIGN.md 预留 token 的首个使用者。
 * 企微 WebView：fixed + 100dvh 防地址栏跳变；打开锁 body 滚动，遮罩/Esc/× 三通道关闭。
 */
export default function MemoryModal({ memory, onClose }: Props) {
  useEffect(() => {
    if (!memory) return;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = '';
      window.removeEventListener('keydown', onKey);
    };
  }, [memory, onClose]);

  if (!memory) return null;

  return (
    <div className="cx-modal" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="cx-modal-card" onClick={(e) => e.stopPropagation()}>
        <header className="cx-modal-head">
          <span className={`memory-type${memory.type === 'TABOO' ? ' taboo' : ''}`}>
            {TYPE_LABEL[memory.type]}
          </span>
          <b className="cx-modal-subject">{memory.subject}</b>
          <button className="cx-modal-close" aria-label="关闭" onClick={onClose}>
            ×
          </button>
        </header>
        <div className="cx-modal-meta">
          {memory.status === 'NEEDS_REVIEW' ? (
            <span className="memory-flag">待确认</span>
          ) : (
            <span className="cx-modal-state">已生效</span>
          )}
          {memory.locked && <span className="lock">已锁</span>}
          {memory.sourceType && <span>{SOURCE_LABEL[memory.sourceType] ?? memory.sourceType}</span>}
        </div>
        <p className="cx-modal-content">{memory.content}</p>
        {memory.note && <p className="cx-modal-note">{memory.note}</p>}
        {memory.excerpt && (
          <blockquote className="cx-modal-excerpt">
            <span className="cx-modal-excerpt-label">来源摘录</span>
            {memory.excerpt}
          </blockquote>
        )}
        <footer className="cx-modal-foot">
          首次记录 {relativeTime(memory.createdAt) || '—'} · 更新于{' '}
          {relativeTime(memory.updatedAt) || '—'} · 置信 {Math.round(memory.confidence * 100)}%
        </footer>
      </div>
    </div>
  );
}

import type { ReactNode } from 'react';
import type { CopilotTaskBrief } from '../api/tasks';
import { KF_TARGET_REASON_LABELS } from '@wesale/shared';

interface Props {
  task: CopilotTaskBrief;
  /** 操作区插槽（查看会话/完成接待/忽略按钮组）；交接深链页只读，不传即纯展示 */
  actions?: ReactNode;
}

/**
 * AI 转人工交接卡（TaskPanel 与交接深链页 HandoffPage 共享）：
 * 分类标签（OWNER/SKILLS/DEFAULT，转接路由显性化）+ 五字段摘要（无摘要降级升级原因）
 */
export default function EscalationCard({ task, actions }: Props) {
  const s = task.summary;
  const categoryLabel = task.targetReason
    ? (KF_TARGET_REASON_LABELS[task.targetReason] ?? task.targetReason)
    : null;
  return (
    <>
      {categoryLabel && (
        <div className="escalation-tags">
          <span className="tag">{categoryLabel}</span>
        </div>
      )}
      {s ? (
        <div className="task-body">
          {s.customerDemand && <div>诉求：{s.customerDemand}</div>}
          {s.aiAnswered && <div>AI 已答：{s.aiAnswered}</div>}
          {s.emotion && <div>情绪：{s.emotion}</div>}
          {s.suggestedAction && <div>建议：{s.suggestedAction}</div>}
          {s.keyMemory?.length > 0 && <div>记忆：{s.keyMemory.join('；')}</div>}
        </div>
      ) : (
        task.escalationReason && <div className="task-body">升级原因：{task.escalationReason}</div>
      )}
      {actions}
    </>
  );
}

import type { ReactNode } from 'react';
import type { CopilotTaskBrief } from '../api/tasks';
import { KF_TARGET_REASON_LABELS } from '@meiliclub/shared';

interface Props {
  task: CopilotTaskBrief;
  /** 操作区插槽（查看会话/完成接待/忽略按钮组）；交接深链页只读，不传即纯展示 */
  actions?: ReactNode;
}

/**
 * AI 转人工交接卡（「现在」的接管结论与交接深链页 HandoffPage 共享）：
 * 分类标签（OWNER/SKILLS/DEFAULT，转接路由显性化）+ 五字段键值摘要（无摘要降级升级原因）。
 * kv 键值化：label 灰小字 + 值墨字，可扫读（v2 设计语言）。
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
        <div className="esc-kv">
          {s.customerDemand && (
            <div className="kv">
              <b>诉求</b>
              <span>{s.customerDemand}</span>
            </div>
          )}
          {s.aiAnswered && (
            <div className="kv">
              <b>AI 已答</b>
              <span>{s.aiAnswered}</span>
            </div>
          )}
          {s.emotion && (
            <div className="kv">
              <b>情绪</b>
              <span>{s.emotion}</span>
            </div>
          )}
          {s.suggestedAction && (
            <div className="kv">
              <b>建议</b>
              <span>{s.suggestedAction}</span>
            </div>
          )}
          {s.keyMemory?.length > 0 && (
            <div className="kv">
              <b>记忆</b>
              <span>{s.keyMemory.join('；')}</span>
            </div>
          )}
        </div>
      ) : (
        task.escalationReason && (
          <div className="kv">
            <b>原因</b>
            <span>{task.escalationReason}</span>
          </div>
        )
      )}
      {actions}
    </>
  );
}

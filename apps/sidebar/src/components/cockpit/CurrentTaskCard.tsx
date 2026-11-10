import type { CopilotTaskBrief } from '../../api/tasks';
import { relativeTime } from './OthersStrip';

interface Props {
  task: CopilotTaskBrief;
  /** 接待态：null=未接待（出「AI 接待」按钮）；generating=草稿生成中；ready=草稿已在下方话术区 */
  receiving: 'generating' | 'ready' | null;
  onReceive: () => void;
  /** 人工收尾：完成接待（sent，跟进成功口径）/忽略（dismissed） */
  onComplete: () => void;
  onCoupon: () => void;
  onDismiss: () => void;
}

const TYPE_LABEL: Record<string, string> = {
  ESCALATION: '转人工',
  REPURCHASE: '复购',
  FOLLOW_UP: '跟进',
};

/**
 * 当前客户的待办卡：v5 把待办融进「现在」判断后销售反馈「跳过来就找不到任务」，
 * 这里恢复一张可见卡（ESCALATION 不走此卡，转人工接管卡在 NowSection）。
 * 只渲染 contactExternalUserId 匹配当前会话客户的任务——匹配当前对话即特殊展示
 * （淡蓝底 + 蓝细边 + 客户名主体前置），别的客户任务在顶部 OthersStrip 保持白底。
 * 接待流（2026-11-10 三改：草稿迁回下方「即时应答与话术」队列，任务卡只管状态）：
 * 「AI 接待」→ 任务进「接待中」（状态 pill），草稿生成在下方话术区；
 * 收尾全人工——「完成接待」/「忽略」点击才关任务，发送草稿不自动关。
 * 复购任务「发卡」直达推荐 Tab，接待前后都可用。
 */
export default function CurrentTaskCard({
  task,
  receiving,
  onReceive,
  onComplete,
  onCoupon,
  onDismiss,
}: Props) {
  const title = task.title ?? task.taskLabel ?? '待跟进';
  return (
    <div className="cx-curtask">
      <div className="cx-curtask-head">
        <span className="cx-kind">{TYPE_LABEL[task.taskType] ?? task.taskLabel ?? '任务'}</span>
        {task.contactNickname && <span className="cx-curtask-who">{task.contactNickname}</span>}
        <span className="cx-curtask-title">{title}</span>
        <span className="cx-curtask-meta">{relativeTime(task.triggerAt)}</span>
      </div>
      {task.note && <p className="cx-curtask-note">{task.note}</p>}
      <div className="cx-curtask-acts">
        {receiving ? (
          <span
            className={`cx-receiving${receiving === 'generating' ? ' busy' : ''}`}
            role="status"
          >
            <i aria-hidden />
            接待中
          </span>
        ) : (
          <button className="cx-mini" onClick={onReceive}>
            AI 接待
          </button>
        )}
        {receiving && (
          <button className="cx-mini plain" onClick={onComplete}>
            完成接待
          </button>
        )}
        {task.taskType === 'REPURCHASE' && (
          <button className="cx-mini" onClick={onCoupon}>
            发卡
          </button>
        )}
        <button className="cx-mini plain" onClick={onDismiss}>
          忽略
        </button>
      </div>
    </div>
  );
}

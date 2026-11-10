import { useState } from 'react';
import { openEnterpriseChat } from '@wecom/jssdk';
import type { CopilotTaskBrief } from '../../api/tasks';
import { DEV_TOKEN } from '../../api/http';

interface Props {
  /** 只含其他客户的待办（当前客户的待办已经变成「现在」的结论） */
  tasks: CopilotTaskBrief[];
  token: string;
  onDismiss: (id: string) => void;
}

const TYPE_LABEL: Record<string, string> = {
  ESCALATION: '转人工',
  REPURCHASE: '复购',
  FOLLOW_UP: '跟进',
};

export function relativeTime(iso: string): string {
  const ms = Date.now() - new Date(iso).getTime();
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return '刚刚';
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  return `${Math.floor(hours / 24)} 天前`;
}

/**
 * 别的客户：跨客户待办不再是一张常驻大卡——它与「这个人的下一步」无关，
 * 只配一行提示。常态静默，有告警才醒目；点开才展开列表。
 * 当前客户的同类待办不会出现在这里（已经变成「现在」的结论）。
 */
export default function OthersStrip({ tasks, token, onDismiss }: Props) {
  const [open, setOpen] = useState(false);
  if (tasks.length === 0) return null;

  const urgent = tasks.filter((t) => t.taskType === 'ESCALATION').length;
  const total = tasks.length;

  const jump = async (t: CopilotTaskBrief) => {
    if (!t.contactExternalUserId) return;
    if (token === DEV_TOKEN) return;
    try {
      await openEnterpriseChat({
        userIds: '',
        externalUserIds: [t.contactExternalUserId],
        groupName: '',
        chatId: '',
      } as never);
    } catch {
      /* 跳转失败不阻断主流程：销售可手动切会话 */
    }
  };

  return (
    <div className={`cx-others${open ? ' open' : ''}`}>
      <button className={`cx-others-bar${urgent ? ' urgent' : ''}`} onClick={() => setOpen(!open)}>
        <span>
          另有 {total} 位客户正在等你{urgent ? ` · ${urgent} 件转人工` : ''}
        </span>
        <svg
          className="cx-others-chevron"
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
        <ul className="cx-others-list">
          {tasks.map((t) => (
            <li key={t.id} className={`cx-other${t.taskType === 'ESCALATION' ? ' urgent' : ''}`}>
              <div className="cx-other-main">
                <span className="cx-other-who">{t.contactNickname ?? '客户'}</span>
                <span className="cx-other-type">
                  {TYPE_LABEL[t.taskType] ?? t.taskLabel ?? '任务'}
                </span>
                <span className="cx-other-title">
                  {t.taskType === 'REPURCHASE'
                    ? (t.productName ?? t.title ?? '复购提醒')
                    : (t.title ?? '待跟进')}
                </span>
                <span className="cx-other-meta">{relativeTime(t.triggerAt)}</span>
              </div>
              <div className="cx-other-acts">
                {t.contactExternalUserId && (
                  <button className="cx-mini" onClick={() => void jump(t)}>
                    去会话 ↗
                  </button>
                )}
                <button className="cx-mini plain" onClick={() => onDismiss(t.id)}>
                  忽略
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

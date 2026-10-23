import { useEffect, useState } from 'react';
import { fetchTasks, generateFollowup, completeTask, CopilotTaskBrief } from '../api/tasks';
import { reportSend } from '../api/copilot';
import type { WxAgent } from '../hooks/useWxAgent';

interface Props {
  token: string;
  wx: WxAgent;
  externalUserId: string;
  /** 任务数上报（tab bar badge 用） */
  onCount?: (n: number) => void;
  /** 打开「客户」Tab（ESCALATION 交接卡的「查看会话上下文」入口） */
  onOpenCustomer?: () => void;
}

/**
 * 待跟进面板（F7 / mvp.md 步骤 5）：生命周期任务置顶提醒
 * 生成 AI 跟进话术 → 一键发送（企微客户端人工确认，P1 红线内）→ 完成上报
 */
export default function TaskPanel({ token, wx, externalUserId, onCount, onOpenCustomer }: Props) {
  const [tasks, setTasks] = useState<CopilotTaskBrief[] | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const refresh = () => {
    fetchTasks(token, externalUserId)
      .then(setTasks)
      .catch(() => setTasks([]));
  };

  useEffect(refresh, [token, externalUserId]);

  // 待办数上报（tab badge）；列表为空/加载失败按 0 计
  useEffect(() => {
    if (tasks !== null) onCount?.(tasks.length);
  }, [tasks, onCount]);

  if (tasks === null) return null; // 加载中不占位
  if (tasks.length === 0) return null;

  /** 生成/换一条话术 */
  const doGenerate = async (t: CopilotTaskBrief, force: boolean) => {
    setBusy(`gen-${t.id}`);
    setStatus(null);
    try {
      const { suggestText } = await generateFollowup(token, t.id, externalUserId, force);
      setTasks((prev) => (prev ?? []).map((x) => (x.id === t.id ? { ...x, suggestText } : x)));
    } catch (e: any) {
      setStatus(`话术生成失败：${e.message}`);
    } finally {
      setBusy(null);
    }
  };

  /** 发送话术（D9：企微客户端逐条人工确认）→ 完成任务 + 采纳上报 */
  const doSend = async (t: CopilotTaskBrief) => {
    if (!t.suggestText) return;
    setBusy(`send-${t.id}`);
    setStatus(null);
    try {
      await wx.sendChatMessage({ msgtype: 'text', text: { content: t.suggestText } });
      await completeTask(token, t.id, externalUserId, 'sent');
      void reportSend(token, {
        externalUserId,
        msgType: 'text',
        adopted: true,
        contentSnapshot: t.suggestText,
      }).catch(() => {});
      setStatus('已调起发送并完成任务，请在企微客户端内确认');
      refresh();
    } catch (e: any) {
      setStatus(`发送失败：${e.message}`);
    } finally {
      setBusy(null);
    }
  };

  const doCopy = async (t: CopilotTaskBrief) => {
    if (!t.suggestText) return;
    try {
      await navigator.clipboard.writeText(t.suggestText);
      setStatus('已复制（发送后可手动点击「忽略」关闭任务）');
      void reportSend(token, {
        externalUserId,
        msgType: 'text',
        adopted: false,
        contentSnapshot: t.suggestText,
      }).catch(() => {});
    } catch {
      setStatus('复制失败，请手动选择文本');
    }
  };

  /** 忽略任务 */
  const doDismiss = async (t: CopilotTaskBrief) => {
    setBusy(`dismiss-${t.id}`);
    try {
      await completeTask(token, t.id, externalUserId, 'dismissed');
      refresh();
    } catch (e: any) {
      setStatus(`操作失败：${e.message}`);
    } finally {
      setBusy(null);
    }
  };

  const daysAgo = (t: CopilotTaskBrief): number | null => {
    if (!t.fulfilledAt) return null;
    return Math.max(0, Math.floor((Date.now() - new Date(t.fulfilledAt).getTime()) / 86_400_000));
  };

  /** 卡片标题：复购任务带商品名，通用任务显示标题 */
  const taskTitle = (t: CopilotTaskBrief): string => {
    if (t.taskType === 'REPURCHASE') {
      return `复购跟进${t.productName ? ` · ${t.productName}` : ''}`;
    }
    return t.taskLabel ?? t.title ?? '跟进提醒';
  };

  /** AI 转人工交接卡：摘要块（诉求/已答/情绪/建议/关键记忆）+ 查看会话/完成/忽略 */
  const renderEscalationCard = (t: CopilotTaskBrief) => {
    const s = t.summary;
    return (
      <>
        {s ? (
          <div className="task-body">
            {s.customerDemand && <div>诉求：{s.customerDemand}</div>}
            {s.aiAnswered && <div>AI 已答：{s.aiAnswered}</div>}
            {s.emotion && <div>情绪：{s.emotion}</div>}
            {s.suggestedAction && <div>建议：{s.suggestedAction}</div>}
            {s.keyMemory?.length > 0 && <div>记忆：{s.keyMemory.join('；')}</div>}
          </div>
        ) : (
          t.escalationReason && <div className="task-body">升级原因：{t.escalationReason}</div>
        )}
        <div className="strategy-actions">
          {onOpenCustomer && (
            <button className="mini primary" onClick={onOpenCustomer}>
              查看会话上下文
            </button>
          )}
          <button
            className="mini"
            disabled={busy === `done-${t.id}`}
            onClick={async () => {
              setBusy(`done-${t.id}`);
              try {
                await completeTask(token, t.id, externalUserId, 'sent');
                refresh();
              } catch (e: any) {
                setStatus(`操作失败：${e.message}`);
              } finally {
                setBusy(null);
              }
            }}
          >
            完成接待
          </button>
          <button
            className="mini ghost"
            disabled={busy === `dismiss-${t.id}`}
            onClick={() => doDismiss(t)}
          >
            忽略
          </button>
        </div>
      </>
    );
  };

  return (
    <section className="section">
      <h3>待跟进{tasks.length > 1 ? `（${tasks.length}）` : ''}</h3>
      {tasks.map((t) => {
        const days = daysAgo(t);
        return (
          <div key={t.id} className="task-card">
            <div className="task-head">
              <span className="task-title">{taskTitle(t)}</span>
              <span className="task-meta">
                {t.taskType === 'REPURCHASE' && days !== null ? `已购 ${days} 天` : ''}
              </span>
            </div>
            {t.taskType === 'ESCALATION' ? (
              renderEscalationCard(t)
            ) : t.suggestText ? (
              <>
                <div className="task-body">{t.suggestText}</div>
                <div className="strategy-actions">
                  <button
                    className="mini primary"
                    disabled={busy === `send-${t.id}`}
                    onClick={() => doSend(t)}
                  >
                    发送
                  </button>
                  <button className="mini" onClick={() => doCopy(t)}>
                    复制
                  </button>
                  <button
                    className="mini"
                    disabled={busy === `gen-${t.id}`}
                    onClick={() => doGenerate(t, true)}
                  >
                    {busy === `gen-${t.id}` ? '…' : '换一条'}
                  </button>
                  <button
                    className="mini ghost"
                    disabled={busy === `dismiss-${t.id}`}
                    onClick={() => doDismiss(t)}
                  >
                    忽略
                  </button>
                </div>
              </>
            ) : (
              <div className="strategy-actions">
                <button
                  className="mini primary"
                  disabled={busy === `gen-${t.id}`}
                  onClick={() => doGenerate(t, false)}
                >
                  {busy === `gen-${t.id}` ? '生成中…' : '生成跟进话术'}
                </button>
                <button
                  className="mini ghost"
                  disabled={busy === `dismiss-${t.id}`}
                  onClick={() => doDismiss(t)}
                >
                  忽略
                </button>
              </div>
            )}
          </div>
        );
      })}
      {status && <div className="status">{status}</div>}
    </section>
  );
}

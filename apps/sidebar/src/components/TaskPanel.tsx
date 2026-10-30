import { useEffect, useState } from 'react';
import { openEnterpriseChat } from '@wecom/jssdk';
import { fetchTasks, generateFollowup, completeTask, CopilotTaskBrief } from '../api/tasks';
import { reportSend } from '../api/copilot';
import { DEV_TOKEN } from '../api/http';
import { usePhaseHint } from '../hooks/usePhaseHint';
import type { WxAgent } from '../hooks/useWxAgent';
import EscalationCard from './EscalationCard';

interface Props {
  token: string;
  wx: WxAgent;
  /** 当前会话客户：判断任务是否跨客户（↗ 跳转、发送防呆）与采纳上报归因 */
  externalUserId: string;
  /** 当前客户 ESCALATION「查看会话上下文」入口（跨客户任务以 ↗ 跳转会话替代） */
  onOpenSession?: () => void;
}

/** 左侧状态条：红=转人工，蓝=复购，灰=普通跟进 */
const STATE_CLASS: Record<string, string> = {
  ESCALATION: 'urgent',
  REPURCHASE: 'blue',
};

/** 短标签（行内紧凑，完整名在标题里） */
const TYPE_LABEL: Record<string, string> = {
  ESCALATION: '转人工',
  REPURCHASE: '复购',
  FOLLOW_UP: '跟进',
};

/** 折叠预览条数：待办卡在面板第一屏，压缩自身高度，保 AI 话术卡留在 534px 最小高度首屏 */
const PREVIEW_COUNT = 2;

/** 跟进话术生成的拟人化阶段提示（单请求无阶段信号，前端轮换） */
const GEN_PHASES = ['正在回顾客户近况…', '正在组织跟进话术…', '正在斟酌措辞…'];

function relativeTime(iso: string | null): string {
  if (!iso) return '';
  const ms = Date.now() - new Date(iso).getTime();
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return '刚刚';
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} 天前`;
  return `${Math.floor(days / 30)} 个月前`;
}

/**
 * 待跟进面板（F7 / mvp.md 步骤 5）：销售跨客户全局待办，置顶于 Tab 之外。
 * 行 = 客户名 + 类型标签 + 标题 + meta，点击展开处理；
 * 跨客户任务带 ↗ 跳转（企微 openEnterpriseChat），且不显示「发送」——
 * sendChatMessage 只发当前打开的会话，跨客户直接发会话术发错人（P1 红线），
 * 改为复制后去目标客户会话粘贴发送。
 */
export default function TaskPanel({ token, wx, externalUserId, onOpenSession }: Props) {
  const [tasks, setTasks] = useState<CopilotTaskBrief[] | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const genPhase = usePhaseHint(Boolean(busy?.startsWith('gen-')), GEN_PHASES);
  /** 用户手动展开/覆盖记录；未触碰的任务走默认展开规则 */
  const [toggledOpen, setToggledOpen] = useState<Record<string, boolean>>({});
  /** 列表整体折叠：任务多时预览只露前 2 条（转人工置顶），避免把首屏的话术生成卡挤下去 */
  const [expandedAll, setExpandedAll] = useState(false);

  const refresh = () => {
    fetchTasks(token)
      .then(setTasks)
      .catch(() => setTasks([]));
  };

  useEffect(refresh, [token]);

  if (tasks === null) return null; // 加载中不占位
  if (tasks.length === 0) return null;

  /** 展示顺序：转人工（最高优）置顶，折叠预览时不被藏住 */
  const orderedTasks = [...tasks].sort(
    (a, b) => Number(b.taskType === 'ESCALATION') - Number(a.taskType === 'ESCALATION'),
  );
  const visibleTasks = expandedAll ? orderedTasks : orderedTasks.slice(0, PREVIEW_COUNT);
  const collapsible = tasks.length > PREVIEW_COUNT;

  /** 默认展开规则：ESCALATION 高优始终展开；仅一条任务时展开（其余折叠） */
  const defaultOpen = (t: CopilotTaskBrief) => t.taskType === 'ESCALATION' || tasks.length === 1;
  const isOpen = (t: CopilotTaskBrief) => toggledOpen[t.id] ?? defaultOpen(t);
  const toggle = (t: CopilotTaskBrief) =>
    setToggledOpen((prev) => ({ ...prev, [t.id]: !isOpen(t) }));

  /** 任务客户是否就是当前会话客户（externalUserId 缺失时保守按当前客户处理） */
  const isCurrent = (t: CopilotTaskBrief) =>
    !t.contactExternalUserId || t.contactExternalUserId === externalUserId;

  /** 生成/换一条话术（后端按任务归属客户生成，跨客户任务不取当前会话画像） */
  const doGenerate = async (t: CopilotTaskBrief, force: boolean) => {
    setBusy(`gen-${t.id}`);
    setStatus(null);
    try {
      const { suggestText } = await generateFollowup(token, t.id, force);
      setTasks((prev) => (prev ?? []).map((x) => (x.id === t.id ? { ...x, suggestText } : x)));
    } catch (e: any) {
      setStatus(`话术生成失败：${e.message}`);
    } finally {
      setBusy(null);
    }
  };

  /** 发送话术（仅当前客户任务出现；企微客户端逐条人工确认，P1 红线内）→ 完成任务 + 采纳上报 */
  const doSend = async (t: CopilotTaskBrief) => {
    if (!t.suggestText) return;
    setBusy(`send-${t.id}`);
    setStatus(null);
    try {
      await wx.sendChatMessage({ msgtype: 'text', text: { content: t.suggestText } });
      await completeTask(token, t.id, 'sent');
      void reportSend(token, {
        externalUserId,
        source: 'TASK',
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
      setStatus(
        isCurrent(t)
          ? '已复制（发送后可手动点击「忽略」关闭任务）'
          : `已复制，请到与「${t.contactNickname ?? '该客户'}」的会话中粘贴发送`,
      );
      // 采纳归因挂任务归属客户（跨客户任务的话术是为该客户写的）
      void reportSend(token, {
        externalUserId: t.contactExternalUserId ?? externalUserId,
        source: 'TASK',
        msgType: 'text',
        adopted: false,
        contentSnapshot: t.suggestText,
      }).catch(() => {});
    } catch {
      setStatus('复制失败，请手动选择文本');
    }
  };

  /** ↗ 跳转到任务客户的会话（企微 openEnterpriseChat；dev 模式仅提示） */
  const doJump = async (t: CopilotTaskBrief) => {
    if (!t.contactExternalUserId) return;
    if (token === DEV_TOKEN) {
      setStatus(`演示环境：模拟打开与「${t.contactNickname ?? '客户'}」的会话`);
      return;
    }
    try {
      await openEnterpriseChat({
        userIds: '',
        externalUserIds: [t.contactExternalUserId],
        groupName: '',
        chatId: '',
      } as never);
      setStatus(`已打开与「${t.contactNickname ?? '客户'}」的会话`);
    } catch (e: any) {
      setStatus(`跳转会话失败：${e?.errMsg || e?.message || '未知错误'}`);
    }
  };

  /** 忽略任务 */
  const doDismiss = async (t: CopilotTaskBrief) => {
    setBusy(`dismiss-${t.id}`);
    try {
      await completeTask(token, t.id, 'dismissed');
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

  /** 行标题：复购任务带商品名，其余显示标题 */
  const taskTitle = (t: CopilotTaskBrief): string => {
    if (t.taskType === 'REPURCHASE') return t.productName ?? '复购提醒';
    return t.title ?? t.taskLabel ?? '跟进提醒';
  };

  /** 行 meta：复购任务显「已购 N 天」，其余显触发时间 */
  const taskMeta = (t: CopilotTaskBrief): string => {
    const days = daysAgo(t);
    if (t.taskType === 'REPURCHASE' && days !== null) return `已购 ${days} 天`;
    return relativeTime(t.triggerAt);
  };

  const hasCross = tasks.some((t) => !isCurrent(t));

  return (
    <section className="card">
      <div className="sec-head">
        <h3>待跟进</h3>
        <span className="sec-sub">
          {tasks.length} 件 · 点击行展开{hasCross ? '，↗ 跳转客户会话' : ''}
        </span>
      </div>
      {visibleTasks.map((t) => {
        const open = isOpen(t);
        const current = isCurrent(t);
        return (
          <div
            key={t.id}
            className={`task${open ? ' open' : ''} ${STATE_CLASS[t.taskType] ?? ''}`.trimEnd()}
          >
            <div className="task-top">
              <button className="task-main" aria-expanded={open} onClick={() => toggle(t)}>
                <span className="task-who">{t.contactNickname ?? '客户'}</span>
                <span className="task-label">
                  {TYPE_LABEL[t.taskType] ?? t.taskLabel ?? '任务'}
                </span>
                <span className="task-title">{taskTitle(t)}</span>
                <span className="task-meta">{taskMeta(t)}</span>
                <svg
                  className="task-chevron"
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
              {!current && (
                <button
                  className="task-jump"
                  title={`跳转到${t.contactNickname ?? ''}的会话`}
                  onClick={() => void doJump(t)}
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden
                  >
                    <path d="M7 17L17 7" />
                    <path d="M9 7h8v8" />
                  </svg>
                </button>
              )}
            </div>

            {open && (
              <div className="task-body">
                {t.taskType === 'ESCALATION' ? (
                  <EscalationCard
                    task={t}
                    actions={
                      <div className="actions" style={{ marginTop: 10 }}>
                        {current && onOpenSession && (
                          <button className="btn-mini primary" onClick={onOpenSession}>
                            查看会话上下文
                          </button>
                        )}
                        <button
                          className="btn-mini plain"
                          disabled={busy === `done-${t.id}`}
                          onClick={async () => {
                            setBusy(`done-${t.id}`);
                            try {
                              await completeTask(token, t.id, 'sent');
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
                          className="btn-mini plain"
                          disabled={busy === `dismiss-${t.id}`}
                          onClick={() => doDismiss(t)}
                        >
                          忽略
                        </button>
                      </div>
                    }
                  />
                ) : t.suggestText ? (
                  <>
                    <p className="task-suggest">{t.suggestText}</p>
                    <div className="actions">
                      {current ? (
                        <button
                          className="btn-mini primary"
                          disabled={busy === `send-${t.id}`}
                          onClick={() => doSend(t)}
                        >
                          发送
                        </button>
                      ) : (
                        <span className="task-hint">↗ 打开会话后发送</span>
                      )}
                      <button className="btn-mini plain" onClick={() => doCopy(t)}>
                        复制
                      </button>
                      <button
                        className="btn-mini plain"
                        disabled={busy === `gen-${t.id}`}
                        onClick={() => doGenerate(t, true)}
                      >
                        {busy === `gen-${t.id}` ? '…' : '换一条'}
                      </button>
                      <button
                        className="btn-mini plain"
                        disabled={busy === `dismiss-${t.id}`}
                        onClick={() => doDismiss(t)}
                      >
                        忽略
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="actions">
                    <button
                      className="btn-mini primary"
                      disabled={busy === `gen-${t.id}`}
                      onClick={() => doGenerate(t, false)}
                    >
                      {busy === `gen-${t.id}` ? genPhase : '生成跟进话术'}
                    </button>
                    <button
                      className="btn-mini plain"
                      disabled={busy === `dismiss-${t.id}`}
                      onClick={() => doDismiss(t)}
                    >
                      忽略
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}
      {collapsible && (
        <button className="btn-mini plain task-more" onClick={() => setExpandedAll((v) => !v)}>
          {expandedAll ? '收起待办' : `还有 ${tasks.length - PREVIEW_COUNT} 件待办`}
        </button>
      )}
      {status && <div className="status">{status}</div>}
    </section>
  );
}

import { useEffect, useMemo, useRef, useState } from 'react';
import { fetchWorkStats, reportSend } from '../api/copilot';
import { fetchProfile, ProfileResponse } from '../api/profile';
import { completeTask, fetchTasks, generateFollowup, CopilotTaskBrief } from '../api/tasks';
import { useCopilotStream } from '../hooks/useCopilotStream';
import type { WxAgent } from '../hooks/useWxAgent';
import { buildEvidence, decide } from '../lib/insight';
import IdentityBar from '../components/cockpit/IdentityBar';
import OthersStrip from '../components/cockpit/OthersStrip';
import CurrentTaskCard from '../components/cockpit/CurrentTaskCard';
import PushSuggestions from '../components/cockpit/PushSuggestions';
import StatusLine from '../components/cockpit/StatusLine';
import NowSection from '../components/cockpit/NowSection';
import { type TextPayload } from '../components/cockpit/DeliverSection';
import RecommendSection from '../components/cockpit/RecommendSection';
import RecordSection from '../components/cockpit/RecordSection';

export { INTENT_LABEL } from '../lib/labels';

interface Props {
  token: string;
  /** JS-SDK 实例由 App 统一创建后传入：SDK 是全局单例，双实例 register 会互相
   * 覆盖回调，导致一方永远 ready=false、其超时定时器不断触发整页 reload（死循环） */
  wx: WxAgent;
  onLogout: () => void;
}

/** 加载骨架屏：贴近页面首屏布局（身份条 / 结论 / 队列），撑满视口；
 * 底部状态条展示 loading 文案与 JS-SDK 阶段，出错时换错误文案 + 重试 */
function ProfileSkeleton({
  stage,
  diag,
  onRetry,
}: {
  stage: string;
  diag?: string | null;
  onRetry: () => void;
}) {
  return (
    <div className="sk-wrap">
      <div className="skeleton" aria-hidden>
        <div className="sk-quickbar">
          <div className="skel skel-circle" />
          <div className="sk-rows">
            <div className="skel sk-line" style={{ width: '42%' }} />
            <div className="skel sk-line" style={{ width: '68%' }} />
          </div>
        </div>
        <div className="sk-card">
          <div className="skel sk-line" style={{ width: '30%' }} />
          <div className="skel sk-line" style={{ width: '92%' }} />
          <div className="skel sk-line" style={{ width: '76%' }} />
        </div>
        <div className="sk-card grow">
          <div className="skel sk-line" style={{ width: '38%' }} />
          <div className="skel sk-line" style={{ width: '84%' }} />
        </div>
      </div>
      <div className="sk-status">
        {diag ? (
          <>
            <p className="error-text diag">{diag}</p>
            <button onClick={onRetry}>重试</button>
          </>
        ) : (
          <>
            <div className="sk-dots" aria-hidden>
              <i />
              <i />
              <i />
            </div>
            <span className="sk-status-text">正在加载客户画像…</span>
            <p className="diag-subtle">JS-SDK：{stage}</p>
          </>
        )}
      </div>
    </div>
  );
}

/** 当前客户身上优先级最高的待办（转人工 > 复购 > 其他）；跨客户任务不参与结论 */
function pickCurrentTask(tasks: CopilotTaskBrief[], externalUserId: string) {
  const mine = tasks.filter(
    (t) => !t.contactExternalUserId || t.contactExternalUserId === externalUserId,
  );
  const rank = (t: CopilotTaskBrief) =>
    t.taskType === 'ESCALATION' ? 0 : t.taskType === 'REPURCHASE' ? 1 : 2;
  return [...mine].sort((a, b) => rank(a) - rank(b))[0] ?? null;
}

/**
 * 副驾主页面：一个主轴（现在）+ 三种关系（依据 / 递过去 / 客户动态记忆）。
 *
 * 一体化约定：
 * - 画像/记忆/订单/会话/待办 → 同一份事实（Evidence），既可当结论的依据，也是时间线一行；
 * - 当前客户的待办会变成「现在」的结论，别的客户的待办退成顶部一行提示；
 * - 任何发出去的东西（话术/商品/券）都是「递过去」里同一条产出物；
 * - 接待收尾全人工：任务在「接待中」期间发送草稿不自动关任务，完成/忽略由销售点击。
 * P1 红线不变：话术发送=ww.sendChatMessage 递企微客户端弹确认窗，销售点「发送」才
 * 真正进会话（与推荐卡商品/券同链路）；SDK 无写聊天输入框能力，改稿在企微确认窗撤回
 * 后于输入框手打完成。
 * 商品/券卡片同样走 ww.sendChatMessage 由销售在企微客户端逐条确认。
 */
export default function ProfilePanel({ token, wx, onLogout }: Props) {
  const [profile, setProfile] = useState<ProfileResponse | null>(null);
  const [externalUserId, setExternalUserId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tasks, setTasks] = useState<CopilotTaskBrief[]>([]);
  const [recordOpen, setRecordOpen] = useState(false);
  const [sessionsOpen, setSessionsOpen] = useState(false);
  const [status, setStatusState] = useState<{ text: string; error?: boolean } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  /** 接待中（会话内前端态，DB 仍 PENDING）：接待任务 id + 草稿（null=生成中）；切客户即清 */
  const [receiving, setReceiving] = useState<{ taskId: string; draft: string | null } | null>(null);
  const [tab, setTab] = useState<'follow' | 'recommend'>('follow');
  const [workStats, setWorkStats] = useState<{ generated: number; assisted: number } | null>(null);
  const recordRef = useRef<HTMLDivElement>(null);

  const stream = useCopilotStream(token);

  /** 回执通道：第二参 error=true 走红色（失败与成功同通道、不同语义色） */
  const setStatus = (text: string | null, error?: boolean) =>
    setStatusState(text === null ? null : { text, error });

  // 2. 聊天工具栏内定位当前客户
  useEffect(() => {
    if (!wx.ready) return;
    wx.getCurExternalContact()
      .then((r) => {
        if (!r.userId) throw new Error('未获取到当前会话客户');
        setExternalUserId(r.userId);
      })
      .catch((e) => setError(e.message));
  }, [wx.ready, wx]);

  // 3. 拉取客户画像；silent=静默刷新（不闪骨架屏）；note=静默成功回执文案（缺省为粘贴入库语义）
  const refreshProfile = (opts?: { silent?: boolean; note?: string | null }) => {
    if (!externalUserId) return;
    if (!opts?.silent) setLoading(true);
    fetchProfile(token, externalUserId)
      .then((p) => {
        setProfile(p);
        if (opts?.silent)
          setStatus(opts.note !== undefined ? opts.note : '已记下这段对话，画像已更新');
      })
      .catch((e) => setError(e.message))
      .finally(() => {
        if (!opts?.silent) setLoading(false);
      });
  };

  useEffect(() => {
    refreshProfile();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalUserId, token]);

  const refreshTasks = () => {
    fetchTasks(token)
      .then(setTasks)
      .catch(() => setTasks([]));
  };

  /** 跟进 Tab 数据刷新（任务 + 画像静默对齐）：切回 Tab 与刷新按钮共用 */
  const refreshFollow = () => {
    refreshTasks();
    refreshProfile({ silent: true, note: null });
  };

  // 切换客户 ⇒ 清空生成状态（读数/判断/话术不跨客户携带）
  useEffect(() => {
    stream.reset();
    setRecordOpen(false);
    setSessionsOpen(false);
    setStatus(null);
    setReceiving(null);
    refreshTasks();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalUserId]);

  // 意图自动分析：打开即预取（同客户只跑一次）
  useEffect(() => {
    if (externalUserId) stream.ensureIntent(externalUserId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalUserId]);

  // 事实只收当前客户名下的待办（别人的待办属于「别的客户」，不进这个人的时间线）
  const evidence = useMemo(() => {
    if (!profile) return [];
    const mine = externalUserId
      ? tasks.filter((t) => !t.contactExternalUserId || t.contactExternalUserId === externalUserId)
      : tasks;
    return buildEvidence(profile, mine);
  }, [profile, tasks, externalUserId]);

  const insight = useMemo(() => {
    if (!profile) return null;
    return decide({
      profile,
      category: stream.intent?.category,
      psych: stream.intent?.psychology,
      currentTask: externalUserId ? pickCurrentTask(tasks, externalUserId) : null,
      evidence,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile, tasks, evidence, stream.intent, externalUserId]);

  const currentTask =
    externalUserId && tasks.length ? pickCurrentTask(tasks, externalUserId) : null;
  const otherTasks = externalUserId
    ? tasks.filter((t) => t.contactExternalUserId && t.contactExternalUserId !== externalUserId)
    : [];

  // 合并动作的在途：读数（预取或本次重算）+ 流式生成，同一个按钮、同一条流水线
  const assistBusy = stream.intentLoading || stream.assistReading || stream.textStreaming;
  /** 阶段文案只描述本按钮自己的流水线（旧版把读数阶段当作生成阶段报，会谎报职责） */
  const generatingLabel =
    stream.assistReading || stream.intentLoading
      ? '正在读她的对话…'
      : stream.stage === 'retrieving'
        ? '正在检索知识库…'
        : stream.stage === 'thinking' || stream.briefStreaming
          ? '正在斟酌话术…'
          : '正在判断…';

  /**
   * 顶栏状态条相位（与按钮 generatingLabel 各说各的：状态条描述整块面板的工作信号）。
   * 「起草回复」= 出稿半场：textStreaming 且判断半已落（brief 非空），assist 出稿与
   * 换一版重写都命中；briefStreaming 在 assist 全程为 true，故须排在它前面截住出稿段。
   */
  const workPhase =
    busy === 'text'
      ? '正在递出话术…'
      : busy === 'receive'
        ? 'AI 接待中…'
        : stream.assistReading
          ? '正在读她的对话…'
          : stream.intentLoading
            ? '正在洞察意图…'
            : stream.stage === 'retrieving'
              ? '正在检索知识库…'
              : stream.textStreaming && stream.text !== null
                ? '正在起草回复…'
                : stream.stage === 'thinking' || stream.briefStreaming
                  ? '正在斟酌话术…'
                  : stream.running
                    ? '正在判断…'
                    : null;

  // 统计拉取：mount 一次；一轮工作收尾（相位 → null）数字刚变，重拉
  const prevPhaseRef = useRef<string | null>(null);
  useEffect(() => {
    fetchWorkStats(token)
      .then(setWorkStats)
      .catch(() => {});
  }, [token]);
  useEffect(() => {
    if (workPhase === null && prevPhaseRef.current !== null) {
      fetchWorkStats(token)
        .then(setWorkStats)
        .catch(() => {});
    }
    prevPhaseRef.current = workPhase;
  }, [workPhase, token]);

  if (error) {
    return (
      <div className="center feedback">
        <p className="error-text">{error}</p>
        <p className="diag">JS-SDK：{wx.stage}</p>
        <button onClick={() => window.location.reload()}>重试</button>
        <button onClick={onLogout}>重新登录</button>
      </div>
    );
  }

  if (loading || !profile || !insight) {
    return (
      <ProfileSkeleton
        stage={wx.stage}
        diag={wx.error || error}
        onRetry={() => window.location.reload()}
      />
    );
  }

  /**
   * 发送一条话术（2026-11-10 二次拍板，对齐推荐卡同链路）：ww.sendChatMessage 递给
   * 企微客户端弹确认窗——不主动发，销售点「发送」才进会话（想改稿在确认窗撤回后于
   * 输入框手打，SDK 无写输入框能力）。发送成功报强采纳；taskId 只用于采纳率口径
   * （source=TASK），任务关不关由销售在任务卡上人工点（完成接待/忽略）。
   */
  const sendText = async (content: string, strategy: string, taskId?: string) => {
    if (!content) return;
    setBusy('text');
    setStatus(null);
    try {
      await wx.sendChatMessage({ msgtype: 'text', text: { content } });
      setStatus('已递出，请在企微客户端内确认发送');
      void reportSend(token, {
        externalUserId: externalUserId!,
        generationId: stream.generationId ?? undefined,
        strategy,
        source: taskId ? 'TASK' : 'COPILOT',
        msgType: 'text',
        adopted: true,
        contentSnapshot: content,
      }).catch(() => {});
    } catch (e: any) {
      setStatus(`发送失败：${e.message}`, true);
    } finally {
      setBusy(null);
    }
  };

  // AI 起草的话术卡（接待中任务的草稿也住这条队列，见下方 unshift）
  const payloads: TextPayload[] = [];
  if (stream.text !== null) {
    payloads.push({
      id: 'text',
      meta: 'AI 起草',
      body: stream.text,
      streaming: stream.textStreaming,
      busy: busy === 'text',
      onSend: (c) => void sendText(c, 'AUTO', currentTask?.id),
      onRegenerate: () => void stream.generate(externalUserId!),
      onDrop: () => stream.drop(),
    });
  }
  // 接待中任务的跟进草稿（2026-11-10 三改：草稿进下方话术队列，meta「AI 接待」，置顶）
  if (receiving) {
    const rt = tasks.find((t) => t.id === receiving.taskId);
    payloads.unshift({
      id: 'task-text',
      meta: 'AI 接待',
      body: receiving.draft ?? '',
      streaming: receiving.draft === null,
      busy: busy === 'text',
      onSend: (c) => void sendText(c, 'AUTO', receiving.taskId),
      onRegenerate: rt ? () => void receiveTask(rt, true) : undefined,
      onDrop: () => setReceiving(null),
    });
  }

  /** 查看会话上下文：展开「客户动态记忆」直达会话节并滚动到位（双 rAF 等重排后再滚） */
  const openSession = () => {
    setRecordOpen(true);
    setSessionsOpen(true);
    requestAnimationFrame(() =>
      requestAnimationFrame(() =>
        recordRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
      ),
    );
  };

  const finishTask = async (id: string, action: 'sent' | 'dismissed') => {
    setBusy(action === 'sent' ? 'done' : 'dismiss');
    try {
      await completeTask(token, id, action);
      if (receiving?.taskId === id) setReceiving(null);
      refreshTasks();
    } catch (e: any) {
      setStatus(`操作失败：${e.message}`, true);
    } finally {
      setBusy(null);
    }
  };

  const dismissOther = async (id: string) => {
    try {
      await completeTask(token, id, 'dismissed');
      refreshTasks();
    } catch (e: any) {
      setStatus(`操作失败：${e.message}`, true);
    }
  };

  /** AI 接待：任务进「接待中」，跟进草稿生成进下方话术队列（force=换一版；失败回落未接待态） */
  const receiveTask = async (task: CopilotTaskBrief, force = false) => {
    setBusy('receive');
    setReceiving({ taskId: task.id, draft: null });
    try {
      const r = await generateFollowup(token, task.id, force);
      setReceiving({ taskId: task.id, draft: r.suggestText });
    } catch (e: any) {
      setReceiving(null);
      setStatus(`起草失败：${e.message}`, true);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="panel cx">
      <nav className="cx-tabs" role="tablist" aria-label="主面板视图">
        <span className="cx-brand" aria-hidden>
          meiliclub
        </span>
        <button
          role="tab"
          aria-selected={tab === 'follow'}
          className={`cx-tab${tab === 'follow' ? ' on' : ''}`}
          onClick={() => {
            setTab('follow');
            setStatus(null);
            refreshFollow();
          }}
        >
          跟进
        </button>
        <button
          role="tab"
          aria-selected={tab === 'recommend'}
          className={`cx-tab${tab === 'recommend' ? ' on' : ''}`}
          onClick={() => {
            setTab('recommend');
            setStatus(null);
          }}
        >
          推荐
        </button>
        {tab === 'follow' && (
          <button
            className="icon-btn cx-refresh"
            title="刷新任务与画像"
            aria-label="刷新任务与画像"
            onClick={refreshFollow}
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden
            >
              <path d="M21 12a9 9 0 1 1-2.64-6.36" />
              <polyline points="21 3 21 9 15 9" />
            </svg>
          </button>
        )}
      </nav>

      <StatusLine phase={workPhase} stats={workStats} />

      {tab === 'follow' ? (
        <>
          <OthersStrip tasks={otherTasks} token={token} onDismiss={(id) => void dismissOther(id)} />

          {currentTask && currentTask.taskType !== 'ESCALATION' && (
            <CurrentTaskCard
              task={currentTask}
              receiving={
                receiving?.taskId === currentTask.id
                  ? receiving.draft
                    ? 'ready'
                    : 'generating'
                  : null
              }
              onReceive={() => void receiveTask(currentTask)}
              onComplete={() => void finishTask(currentTask.id, 'sent')}
              onCoupon={() => setTab('recommend')}
              onDismiss={() => void finishTask(currentTask.id, 'dismissed')}
            />
          )}

          <IdentityBar profile={profile} lamp={insight.lamp} lampText={insight.lampText} />

          <NowSection
            insight={insight}
            evidence={evidence}
            intentCategory={stream.intent?.category ?? null}
            psychology={stream.intent?.psychology ?? null}
            reading={stream.intentLoading || stream.assistReading}
            brief={stream.brief}
            briefStreaming={stream.briefStreaming}
            generating={assistBusy}
            generatingLabel={generatingLabel}
            texts={payloads}
            status={status}
            suggestions={
              <PushSuggestions
                token={token}
                wx={wx}
                externalUserId={externalUserId!}
                hint={stream.pushHint}
                status={status}
                setStatus={setStatus}
              />
            }
            onApply={(text) => {
              if (currentTask?.taskType === 'ESCALATION') {
                // 转人工不出话术：这段只用来重算读数
                stream.ensureIntent(externalUserId!, { force: true, pastedConversation: text });
              } else {
                void stream.assist(externalUserId!, text);
              }
              // 粘贴已在服务端资产化，静默刷新画像进「客户动态记忆」时间线（不闪骨架屏）
              if (text) void refreshProfile({ silent: true });
            }}
            escalation={currentTask?.taskType === 'ESCALATION' ? currentTask : null}
            onOpenSession={openSession}
            onCompleteEscalation={() => currentTask && void finishTask(currentTask.id, 'sent')}
            onDismissEscalation={() => currentTask && void finishTask(currentTask.id, 'dismissed')}
            busy={busy}
            error={stream.error}
          />

          <div ref={recordRef}>
            <RecordSection
              profile={profile}
              open={recordOpen}
              onOpenChange={setRecordOpen}
              sessionsOpen={sessionsOpen}
              onSessionsOpenChange={setSessionsOpen}
            />
          </div>

          <p className="cx-foot">发送经企微客户端逐条人工确认</p>
        </>
      ) : (
        <RecommendSection
          token={token}
          wx={wx}
          externalUserId={externalUserId!}
          status={status}
          setStatus={setStatus}
        />
      )}
    </div>
  );
}

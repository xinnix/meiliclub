import { useEffect, useMemo, useRef, useState } from 'react';
import { reportSend } from '../api/copilot';
import { fetchProfile, ProfileResponse } from '../api/profile';
import { completeTask, fetchTasks, CopilotTaskBrief } from '../api/tasks';
import { useCopilotStream } from '../hooks/useCopilotStream';
import type { WxAgent } from '../hooks/useWxAgent';
import { GEAR_LABEL, GEAR_ORDER, GEAR_STRATEGY, type Gear } from '../lib/gear';
import { buildEvidence, decide } from '../lib/insight';
import IdentityBar from '../components/cockpit/IdentityBar';
import OthersStrip from '../components/cockpit/OthersStrip';
import NowSection from '../components/cockpit/NowSection';
import DeliverSection, { type TextPayload } from '../components/cockpit/DeliverSection';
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
 * 副驾主页面：一个主轴（现在）+ 三种关系（依据 / 递过去 / 记下了）。
 *
 * 一体化约定：
 * - 画像/记忆/订单/会话/待办 → 同一份事实（Evidence），既可当结论的依据，也是时间线一行；
 * - 当前客户的待办会变成「现在」的结论，别的客户的待办退成顶部一行提示；
 * - 任何发出去的东西（话术/商品/券）都是「递过去」里同一条产出物；
 * - 发出一条文字后，当前客户的待办自动关闭（不需要再单独点一次「完成」）。
 * P1 红线不变：全部经 ww.sendChatMessage 由销售在企微客户端逐条确认。
 */
export default function ProfilePanel({ token, wx, onLogout }: Props) {
  const [profile, setProfile] = useState<ProfileResponse | null>(null);
  const [externalUserId, setExternalUserId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tasks, setTasks] = useState<CopilotTaskBrief[]>([]);
  const [gearOverride, setGearOverride] = useState<Gear | null>(null);
  const [recordOpen, setRecordOpen] = useState(false);
  const [status, setStatusState] = useState<{ text: string; error?: boolean } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [tab, setTab] = useState<'follow' | 'recommend'>('follow');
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

  // 3. 拉取客户画像；silent=粘贴入库后的静默刷新（不闪骨架屏，成功有回执）
  const refreshProfile = (opts?: { silent?: boolean }) => {
    if (!externalUserId) return;
    if (!opts?.silent) setLoading(true);
    fetchProfile(token, externalUserId)
      .then((p) => {
        setProfile(p);
        if (opts?.silent) setStatus('已记下这段对话，画像已更新');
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

  // 切换客户 ⇒ 清空生成状态与手改档位（推荐档每次都按新读数重算）
  useEffect(() => {
    stream.reset();
    setGearOverride(null);
    setRecordOpen(false);
    setStatus(null);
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

  const gear: Gear = gearOverride ?? insight?.gear ?? 'CLARIFY';
  // 合并动作的在途：读数（预取或本次重算）+ 流式生成，同一个按钮、同一条流水线
  const assistBusy = stream.intentLoading || stream.assistReading || stream.streamingGear !== null;
  /** 阶段文案只描述本按钮自己的流水线（旧版把读数阶段当作生成阶段报，会谎报职责） */
  const generatingLabel =
    stream.assistReading || stream.intentLoading
      ? '正在读她的对话…'
      : stream.stage === 'retrieving'
        ? '正在检索知识库…'
        : stream.stage === 'thinking' || stream.briefStreaming
          ? '正在斟酌话术…'
          : '正在判断…';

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

  /** 发送一条文字：上报采纳 → 若当前客户有待办则一并关闭（一条话术 = 处理完这件事） */
  const sendText = async (content: string, strategy: string, taskId?: string) => {
    if (!content) return;
    setBusy('text');
    setStatus(null);
    try {
      await wx.sendChatMessage({ msgtype: 'text', text: { content } });
      setStatus('已递出，请在企微客户端内确认');
      void reportSend(token, {
        externalUserId: externalUserId!,
        generationId: stream.generationId ?? undefined,
        strategy,
        source: taskId ? 'TASK' : 'COPILOT',
        msgType: 'text',
        adopted: true,
        contentSnapshot: content,
      }).catch(() => {});
      if (taskId) {
        await completeTask(token, taskId, 'sent').catch(() => {});
        refreshTasks();
      }
    } catch (e: any) {
      setStatus(`发送失败：${e.message}`, true);
    } finally {
      setBusy(null);
    }
  };

  /** 复制兜底（弱采纳，也算处理了这条待办） */
  const copyText = async (content: string, strategy: string) => {
    try {
      await navigator.clipboard.writeText(content);
      setStatus('已复制，去会话里粘贴发送');
      void reportSend(token, {
        externalUserId: externalUserId!,
        generationId: stream.generationId ?? undefined,
        strategy,
        source: currentTask ? 'TASK' : 'COPILOT',
        msgType: 'text',
        adopted: false,
        contentSnapshot: content,
      }).catch(() => {});
    } catch {
      setStatus('复制失败，请手动选择文本', true);
    }
  };

  // 队列：当前客户待办的预置话术 + 已生成的档位话术（同一形状）
  const payloads: TextPayload[] = [];
  if (currentTask?.suggestText) {
    const content = currentTask.suggestText;
    payloads.push({
      id: `task-${currentTask.id}`,
      meta: '跟进',
      body: content,
      busy: busy === 'text',
      onSend: () => void sendText(content, 'B_EMOTIONAL', currentTask.id),
      onDrop: () => {
        setTasks((prev) =>
          prev.map((t) => (t.id === currentTask.id ? { ...t, suggestText: null } : t)),
        );
      },
      onCopy: () => void copyText(content, 'B_EMOTIONAL'),
    });
  }
  for (const g of GEAR_ORDER) {
    const body = stream.texts[g];
    if (body === undefined) continue;
    const streaming = stream.streamingGear === g;
    payloads.push({
      id: `text-${g}`,
      meta: GEAR_LABEL[g],
      body,
      streaming,
      busy: busy === 'text',
      onSend: () => void sendText(body, GEAR_STRATEGY[g], currentTask?.id),
      onCopy: () => void copyText(body, GEAR_STRATEGY[g]),
      onRegenerate: () => void stream.generate(externalUserId!, g),
      onDrop: () => stream.drop(g),
    });
  }

  /** 查看会话上下文：展开「记下了」并滚动到位（双 rAF 等重排后再滚） */
  const openSession = () => {
    setRecordOpen(false);
    requestAnimationFrame(() =>
      requestAnimationFrame(() =>
        recordRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
      ),
    );
  };

  const finishEscalation = async (action: 'sent' | 'dismissed') => {
    if (!currentTask) return;
    setBusy(action === 'sent' ? 'done' : 'dismiss');
    try {
      await completeTask(token, currentTask.id, action);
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

  return (
    <div className="panel cx">
      <nav className="cx-tabs" role="tablist" aria-label="主面板视图">
        <button
          role="tab"
          aria-selected={tab === 'follow'}
          className={`cx-tab${tab === 'follow' ? ' on' : ''}`}
          onClick={() => {
            setTab('follow');
            setStatus(null);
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
      </nav>

      {tab === 'follow' ? (
        <>
          <OthersStrip tasks={otherTasks} token={token} onDismiss={(id) => void dismissOther(id)} />

          <IdentityBar
            profile={profile}
            lamp={insight.lamp}
            lampText={insight.lampText}
            onLogout={onLogout}
          />

          <NowSection
            insight={insight}
            evidence={evidence}
            intent={stream.intent}
            reading={stream.intentLoading || stream.assistReading}
            brief={stream.brief}
            briefStreaming={stream.briefStreaming}
            gear={gear}
            recommended={insight.gear}
            onGearChange={setGearOverride}
            generating={assistBusy}
            generatingLabel={generatingLabel}
            onApply={(text) => {
              if (currentTask?.taskType === 'ESCALATION') {
                // 转人工不出话术：这段只用来重算读数
                stream.ensureIntent(externalUserId!, { force: true, pastedConversation: text });
              } else {
                void stream.assist(externalUserId!, gear, text);
              }
              // 粘贴已在服务端资产化，静默刷新画像进「记下了」时间线（不闪骨架屏）
              if (text) void refreshProfile({ silent: true });
            }}
            escalation={currentTask?.taskType === 'ESCALATION' ? currentTask : null}
            onOpenSession={openSession}
            onCompleteEscalation={() => void finishEscalation('sent')}
            onDismissEscalation={() => void finishEscalation('dismissed')}
            busy={busy}
            error={stream.error}
          />

          <DeliverSection texts={payloads} status={status} />

          <div ref={recordRef}>
            <RecordSection
              profile={profile}
              evidence={evidence}
              token={token}
              externalUserId={externalUserId!}
              open={recordOpen}
              onOpenChange={setRecordOpen}
              onProfileUpdated={refreshProfile}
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

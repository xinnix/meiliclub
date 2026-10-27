import { useEffect, useRef, useState } from 'react';
import { openEnterpriseChat } from '@wecom/jssdk';
import { fetchProfile, ProfileResponse } from '../api/profile';
import { fetchTasks, CopilotTaskBrief } from '../api/tasks';
import { readHandoffExternalUserId } from '../hooks/useWxAgent';
import { DEV_TOKEN } from '../api/http';
import type { WxAgent } from '../hooks/useWxAgent';
import EscalationCard from '../components/EscalationCard';
import CustomerPanel from '../components/CustomerPanel';
import { INTENT_LABEL } from './ProfilePanel';

/**
 * 交接深链页（#/handoff?externalUserId=…，企微应用消息 textcard 打开）：
 * 只读交接视图——分类标签 + 交接卡 + 客户画像/记忆/订单/最近会话，
 * 「打开聊天窗口」按钮经 openEnterpriseChat 直达该客户单聊（agentConfig 成功才可用）。
 */
export default function HandoffPage({ token, wx }: { token: string; wx: WxAgent }) {
  const externalUserId = readHandoffExternalUserId();
  // 通知卡片 URL 带 auto=1：鉴权完成后自动调 openEnterpriseChat（点卡片一步到聊天）
  const autoOpen = (window.location.hash.split('?')[1] ?? '').match(/(^|&)auto=1/) !== null;
  const [profile, setProfile] = useState<ProfileResponse | null>(null);
  const [escalation, setEscalation] = useState<CopilotTaskBrief | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [chatError, setChatError] = useState<string | null>(null);
  const autoTried = useRef(false);

  useEffect(() => {
    // dev 预览（DEV_TOKEN）也走 fetch：http 层拦截到本地 mock
    if (!externalUserId || !token) return;
    Promise.all([fetchProfile(token, externalUserId), fetchTasks(token, externalUserId)])
      .then(([p, tasks]) => {
        setProfile(p);
        const list = (Array.isArray(tasks) ? tasks : []).filter((t) => t.taskType === 'ESCALATION');
        // 取最新一条交接任务（多轮会话可能累积多条）
        setEscalation(list[0] ?? null);
      })
      .catch((e: any) => setError(e.message));
  }, [token, externalUserId]);

  const openChat = async () => {
    if (!externalUserId) return;
    setChatError(null);
    if (token === DEV_TOKEN) {
      setChatError('dev 预览：跳过 SDK 调用（真机验证跳转行为）');
      return;
    }
    try {
      await openEnterpriseChat({
        userIds: '',
        externalUserIds: [externalUserId],
        groupName: '',
        chatId: '',
      });
    } catch (e: any) {
      setChatError(formatErr(e));
    }
  };

  // auto=1：agentConfig 鉴权完成即自动跳聊天（一次；失败留在本页手动重试）
  useEffect(() => {
    if (!autoOpen || !wx.ready || autoTried.current) return;
    autoTried.current = true;
    void openChat();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoOpen, wx.ready]);

  if (!externalUserId) {
    return (
      <div className="center feedback">
        链接缺少客户参数（externalUserId），请从企微通知卡片打开
      </div>
    );
  }
  if (error) return <div className="center feedback">交接信息加载失败：{error}</div>;
  if (!profile) return <div className="center feedback">正在加载交接上下文…</div>;

  const nickname = profile.external?.userName || profile.contact.nickname || '微信客户';

  return (
    <div className="handoff-page">
      <div className="handoff-head">
        <span className="handoff-nickname">{nickname}</span>
        <span className="tag">
          {INTENT_LABEL[profile.contact.intentLevel] ?? profile.contact.intentLevel}
        </span>
        <button className="primary" disabled={!wx.ready} onClick={openChat}>
          打开聊天窗口
        </button>
      </div>
      {!wx.ready && (
        <p className="ghost">
          {wx.error ?? '企微鉴权中…鉴权完成后可一键跳转聊天；交接内容不受影响。'}
        </p>
      )}
      {chatError && (
        <p className="ghost">打开聊天失败：{chatError}（可重试；PC 端偶发失败稍后再试）</p>
      )}
      {escalation ? (
        <div className="task-card">
          <div className="task-head">
            <span className="task-title">
              {escalation.taskLabel ?? escalation.title ?? '转接交接'}
            </span>
          </div>
          <EscalationCard task={escalation} />
        </div>
      ) : (
        <p className="ghost">暂无交接任务（可能已完成或已忽略）</p>
      )}
      <CustomerPanel profile={profile} token={token} externalUserId={externalUserId} />
    </div>
  );
}

function formatErr(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (e && typeof e === 'object') {
    const o = e as Record<string, unknown>;
    return String(o.errMsg ?? o.message ?? JSON.stringify(e));
  }
  return String(e);
}

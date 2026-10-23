import { useCallback, useEffect, useState } from 'react';
import {
  register,
  getCurExternalContact as sdkGetCurExternalContact,
  sendChatMessage as sdkSendChatMessage,
  previewImage as sdkPreviewImage,
} from '@wecom/jssdk';
import { fetchJsapiConfig } from '../api/profile';
import { DEV_TOKEN, DEV_EXTERNAL_USERID } from '../api/http';

export interface WxAgent {
  ready: boolean;
  error: string | null;
  /** JS-SDK 初始化阶段（诊断用）：idle/fetch-config/registering/config-ok/agentconfig-ok/... */
  stage: string;
  /** 当前会话客户 external_userid（仅聊天工具栏内可用） */
  getCurExternalContact: () => Promise<{ userId?: string }>;
  /** 向当前会话发送（JS-SDK，销售在客户端内逐条确认） */
  sendChatMessage: (message: {
    msgtype: 'text' | 'miniprogram';
    text?: { content: string };
    miniprogram?: { appid: string; title: string; imgUrl: string; page: string };
  }) => Promise<{ errMsg: string }>;
  /** 原生图片预览（长按保存/转发；物料页用，非工具栏 webview 可能鉴权失败由调用方降级） */
  previewImage: (params: { current?: string; urls: string[] }) => Promise<void>;
}

/**
 * 企微 SDK 失败时 reject 普通对象（{errCode,errMsg} 等）——
 * 完整拼接全部诊断字段供页面原样展示，不丢 errCode / 未知字段
 */
function formatSdkError(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (e && typeof e === 'object') {
    const o = e as Record<string, unknown>;
    const parts = [
      o.errMsg,
      o.message,
      o.errCode !== undefined && o.errCode !== null ? `errCode=${o.errCode}` : null,
    ]
      .filter(Boolean)
      .map(String);
    if (parts.length > 0) return parts.join(' | ');
    try {
      return JSON.stringify(e);
    } catch {
      /* 循环引用等序列化失败兜底 */
    }
  }
  return String(e);
}

/**
 * 企微新版官方 JS-SDK（@wecom/jssdk，ww.register）：
 * 不再手动 wx.config/wx.agentConfig——register 内部按需拉取双签名（企业 + 应用），
 * SDK 自动完成两级鉴权；getCurExternalContact 等 Promise 化接口注册后直接可用。
 */
export function useWxAgent(token: string | null): WxAgent {
  const isDev = token === DEV_TOKEN;
  const [ready, setReady] = useState(isDev);
  const [error, setError] = useState<string | null>(null);
  const [stage, setStage] = useState(isDev ? 'dev-mock' : 'idle');

  useEffect(() => {
    if (!token || isDev) return;
    let cancelled = false;

    (async () => {
      try {
        setStage('fetch-config');
        const url = window.location.href.split('#')[0];
        const cfg = await fetchJsapiConfig(token, url);
        if (cancelled) return;

        setStage('registering');
        register({
          corpId: cfg.appId,
          agentId: cfg.agentid,
          jsApiList: ['getCurExternalContact', 'sendChatMessage', 'previewImage'],
          // 企业身份签名（wx.config 层）
          async getConfigSignature(signUrl: string) {
            const c = await fetchJsapiConfig(token, signUrl);
            return { timestamp: c.timestamp, nonceStr: c.nonceStr, signature: c.signature };
          },
          // 应用身份签名（wx.agentConfig 层）
          async getAgentConfigSignature(signUrl: string) {
            const c = await fetchJsapiConfig(token, signUrl);
            return { timestamp: c.timestamp, nonceStr: c.nonceStr, signature: c.agentSignature };
          },
          onConfigSuccess: () => setStage('config-ok'),
          onConfigFail: (res) => {
            setStage(`config-fail: ${JSON.stringify(res)}`);
            setError('企微 config 失败：' + JSON.stringify(res));
          },
          onAgentConfigSuccess: () => {
            setStage('agentconfig-ok');
            setReady(true);
            setError(null);
          },
          onAgentConfigFail: (res) => {
            setStage(`agentconfig-fail: ${JSON.stringify(res)}`);
            setError('企微 agentConfig 失败：' + JSON.stringify(res));
          },
        });
      } catch (e: any) {
        setStage('register-fail');
        setError('企微 SDK 注册失败：' + e.message);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [token]);

  // 超时保护：鉴权回调静默时给出可见错误而非无限 loading
  useEffect(() => {
    if (!token || ready) return;
    const timer = setTimeout(() => {
      setError((prev) => prev ?? `JS-SDK 初始化超时（stage=${stage}）`);
    }, 12000);
    return () => clearTimeout(timer);
  }, [token, ready, stage]);

  const getCurExternalContact = useCallback(async () => {
    if (token === DEV_TOKEN) return { userId: DEV_EXTERNAL_USERID };
    try {
      const r = await sdkGetCurExternalContact();
      if (r.userId) return { userId: r.userId };
      throw new Error(r.errMsg || `errCode=${(r as any).errCode ?? '?'}`);
    } catch (e: any) {
      throw new Error(formatSdkError(e));
    }
  }, [token]);

  const sendChatMessage = useCallback(
    async (message: {
      msgtype: 'text' | 'miniprogram';
      text?: { content: string };
      miniprogram?: { appid: string; title: string; imgUrl: string; page: string };
    }) => {
      if (token === DEV_TOKEN) return { errMsg: 'dev:ok' };
      try {
        const r = await sdkSendChatMessage(message as any);
        if (r.errMsg?.includes('ok')) return { errMsg: r.errMsg };
        throw new Error(formatSdkError(r));
      } catch (e: any) {
        throw new Error(formatSdkError(e));
      }
    },
    [token],
  );

  const previewImage = useCallback(
    async (params: { current?: string; urls: string[] }) => {
      if (token === DEV_TOKEN) {
        window.open(params.current, '_blank');
        return;
      }
      try {
        const r = await sdkPreviewImage(params as any);
        if (r.errMsg?.includes('ok')) return;
        throw new Error(formatSdkError(r));
      } catch (e: any) {
        throw new Error(formatSdkError(e));
      }
    },
    [token],
  );

  return { ready, error, stage, getCurExternalContact, sendChatMessage, previewImage };
}

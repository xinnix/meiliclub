import { useCallback, useEffect, useRef, useState } from 'react';
import {
  register,
  getCurExternalContact as sdkGetCurExternalContact,
  sendChatMessage as sdkSendChatMessage,
  previewImage as sdkPreviewImage,
} from '@wecom/jssdk';
import { fetchJsapiConfig } from '../api/profile';
import { consumeNavReason, markNavReason } from '../auth';
import { DEV_TOKEN, DEV_EXTERNAL_USERID } from '../api/http';

export interface WxAgent {
  ready: boolean;
  error: string | null;
  /** JS-SDK 初始化阶段（诊断用，最新一条）：idle/fetch-config/registering/signing-*... */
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
 * 签名 URL 变体：agentConfig 提交给客户端的参数不含 URL，客户端按它自己 webview
 * 记录的页面 URL 重算签名比对——若与页面 location 不一致（OAuth 302 落地的干净 URL
 * vs 直接加载的配置 URL 带参数），客户端对鉴权静默不回调。剥 query 的裸 URL 是
 * 最常见的对齐变体，重试时轮换尝试。
 */
function variantUrl(signUrl: string, variant: number): string {
  if (variant === 0) return signUrl;
  try {
    const u = new URL(signUrl);
    return u.origin + u.pathname;
  } catch {
    return signUrl;
  }
}

/**
 * JS-SDK 注册尝试计数（sessionStorage，30s 窗口）。
 *
 * 为什么超时后必须整页 reload 而不是原地重试：SDK 的 ensureAgentConfigReady 会复用
 * 上一次未决的 ConfigTask（getAgentConfigTask().checkValid() 为真直接返回旧 promise），
 * 客户端静默挂起时原地 register 不会重新发起鉴权，签名回调永远不再触发。
 * 整页 reload 重建文档与 SDK 实例，是社区验证的解法。
 */
const SDK_ATTEMPT_KEY = 'meiliclub_sdk_register_attempt';
const SDK_ATTEMPT_WINDOW_MS = 30_000;

function readSdkAttempt(): number {
  try {
    const raw = sessionStorage.getItem(SDK_ATTEMPT_KEY);
    if (!raw) return 0;
    const parsed = JSON.parse(raw) as { at?: number; n?: number };
    if (!parsed?.at || Date.now() - parsed.at > SDK_ATTEMPT_WINDOW_MS) return 0;
    return parsed.n ?? 0;
  } catch {
    return 0;
  }
}

function bumpSdkAttempt(): number {
  const n = readSdkAttempt() + 1;
  try {
    sessionStorage.setItem(SDK_ATTEMPT_KEY, JSON.stringify({ at: Date.now(), n }));
  } catch {
    /* 存储不可用时退化为单轮内无记忆 */
  }
  return n;
}

function clearSdkAttempt(): void {
  try {
    sessionStorage.removeItem(SDK_ATTEMPT_KEY);
  } catch {
    /* ignore */
  }
}

/**
 * 加载时间线（sessionStorage，跨 reload 延续）：阶段日志追加不覆盖，
 * reload 前后能连成完整链——用于诊断「成功后又被谁重新加载」这类问题。
 */
const TIMELINE_KEY = 'meiliclub_sdk_timeline';
const TIMELINE_T0_KEY = 'meiliclub_sdk_timeline_t0';
const TIMELINE_MAX = 40;

function timelineAppend(line: string): void {
  try {
    let t0 = Number(sessionStorage.getItem(TIMELINE_T0_KEY) ?? '0');
    if (!t0) {
      t0 = Date.now();
      sessionStorage.setItem(TIMELINE_T0_KEY, String(t0));
    }
    const arr = JSON.parse(sessionStorage.getItem(TIMELINE_KEY) ?? '[]') as string[];
    arr.push(`[+${((Date.now() - t0) / 1000).toFixed(1)}s] ${line}`);
    sessionStorage.setItem(TIMELINE_KEY, JSON.stringify(arr.slice(-TIMELINE_MAX)));
  } catch {
    /* 存储不可用时时间线仅剩当前文档内存态 */
  }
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
 * 交接深链页（#/handoff?externalUserId=…）：企微应用消息卡片打开，不在聊天工具栏 webview 内。
 * 客户 id 单点取 URL 参数（getCurExternalContact 仅工具栏可用）；仍走 register 注册
 * openEnterpriseChat（「打开聊天」按钮需要 agentConfig 鉴权），但注册超时不做 reload
 * 重试（交接内容不重载，按钮置灰降级）。
 */
export function isHandoffRoute(): boolean {
  return window.location.hash.startsWith('#/handoff');
}

export function readHandoffExternalUserId(): string | null {
  const hash = window.location.hash;
  // dev 预览路由（#/dev/handoff?…）与生产深链（#/handoff?…）同参解析
  if (!hash.startsWith('#/handoff') && !hash.startsWith('#/dev/handoff')) return null;
  const q = hash.split('?')[1];
  return q ? new URLSearchParams(q).get('externalUserId') : null;
}

/**
 * 企微新版官方 JS-SDK（@wecom/jssdk，ww.register）：
 * 不再手动 wx.config/wx.agentConfig——register 内部按需拉取双签名（企业 + 应用），
 * SDK 自动完成两级鉴权；getCurExternalContact 等 Promise 化接口注册后直接可用。
 */
export function useWxAgent(token: string | null): WxAgent {
  const isDev = token === DEV_TOKEN;
  // hash 在整个生命周期不变（无前端路由器），求值一次
  const isHandoff = isHandoffRoute();
  const [ready, setReady] = useState(isDev);
  const [error, setError] = useState<string | null>(null);
  const [stage, setStageState] = useState(isDev ? 'dev-mock' : 'idle');
  // 时间线只写 sessionStorage（跨 reload 延续，诊断用），不进 React state / UI
  const pushStage = useCallback((line: string) => {
    timelineAppend(line);
    setStageState(line);
  }, []);
  // reload 延迟句柄：成功回调在途时取消 reload，避免「面板闪现又被刷新」的竞态
  const reloadTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // 错误文案用的 stage 快照：超时 effect 依赖不含 stage（见下），经 ref 读最新值
  const stageRef = useRef(stage);
  stageRef.current = stage;

  useEffect(() => {
    if (!token || isDev) return;
    // 30s 窗口内已 reload 重试 3 轮仍静默：不再反复挂 8s，落在手动指引
    const attempt = readSdkAttempt();
    if (attempt >= 3) {
      pushStage('give-up');
      setError(
        '企微鉴权连续未响应（JS-SDK 注册超时）。请关闭侧边栏后重新打开；若仍失败，请检查企微客户端版本或联系管理员。',
      );
      return;
    }
    let cancelled = false;

    // 归因：上一次整页跳转/reload 是谁触发的（401 续登 / SDK 超时 reload / 自动授权）
    const navReason = consumeNavReason();
    if (navReason) pushStage(`← 上次整页跳转：${navReason}`);
    pushStage(`── 新文档加载（attempt=${attempt}）──`);

    (async () => {
      try {
        pushStage('fetch-config');
        const url = window.location.href.split('#')[0];
        const cfg = await fetchJsapiConfig(token, url);
        if (cancelled) return;

        // 官方文档：企微 iOS/Mac 端过早调用 agentConfig 层会静默失败，建议异步延迟注册
        await new Promise((r) => setTimeout(r, 150));
        if (cancelled) return;

        // attempt 0/2 用 SDK 默认签名 URL，attempt 1 轮换剥 query 变体（见 variantUrl 注释）
        const variant = attempt % 2;

        pushStage(`registering（attempt=${attempt}${variant ? ',noquery' : ''}）`);
        setError(null);
        register({
          corpId: cfg.appId,
          agentId: cfg.agentid,
          // openEnterpriseChat：交接深链页「打开聊天」按钮需要（工具栏内注册多余但无副作用）
          jsApiList: [
            'getCurExternalContact',
            'sendChatMessage',
            'previewImage',
            'openEnterpriseChat',
          ],
          // 企业身份签名（wx.config 层）——stage 记录 SDK 是否真的调了签名回调与传入的 signUrl，
          // 静默卡死时用于区分「SDK 未发起鉴权（环境/状态机）」vs「签名请求失败」vs「鉴权静默」
          async getConfigSignature(signUrl: string) {
            const effective = variantUrl(signUrl, variant);
            pushStage(
              `signing-config：url=${effective.slice(0, 90)}${variant ? '（noquery）' : ''}`,
            );
            try {
              const c = await fetchJsapiConfig(token, effective);
              pushStage('signing-config-ok');
              return { timestamp: c.timestamp, nonceStr: c.nonceStr, signature: c.signature };
            } catch (e: any) {
              pushStage(`signing-config-fail：${e.message}`);
              throw e;
            }
          },
          // 应用身份签名（wx.agentConfig 层）
          async getAgentConfigSignature(signUrl: string) {
            const effective = variantUrl(signUrl, variant);
            pushStage(
              `signing-agent：url=${effective.slice(0, 90)}${variant ? '（noquery）' : ''}`,
            );
            try {
              const c = await fetchJsapiConfig(token, effective);
              pushStage('signing-agent-ok');
              return { timestamp: c.timestamp, nonceStr: c.nonceStr, signature: c.agentSignature };
            } catch (e: any) {
              pushStage(`signing-agent-fail：${e.message}`);
              throw e;
            }
          },
          onConfigSuccess: () => pushStage('config-ok'),
          onConfigFail: (res) => {
            pushStage(`config-fail: ${JSON.stringify(res)}`);
            setError('企微 config 失败：' + JSON.stringify(res));
          },
          onAgentConfigSuccess: () => {
            clearSdkAttempt();
            if (reloadTimerRef.current) {
              clearTimeout(reloadTimerRef.current);
              reloadTimerRef.current = null;
            }
            pushStage('agentconfig-ok');
            setReady(true);
            setError(null);
          },
          onAgentConfigFail: (res) => {
            pushStage(`agentconfig-fail: ${JSON.stringify(res)}`);
            setError('企微 agentConfig 失败：' + JSON.stringify(res));
          },
        });
      } catch (e: any) {
        pushStage('register-fail');
        setError('企微 SDK 注册失败：' + e.message);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [token]);

  // 超时保护：客户端对 agentConfig 静默不回调时，原地重试会被 SDK 的挂起 task 复用
  // 挡住（见 readSdkAttempt 注释），必须整页 reload 重建鉴权通道。30s 窗口内最多
  // 3 轮（默认 URL → 剥 query 变体 → 默认），仍失败由初始化 effect 落在手动指引。
  // 首轮 2.5s：reload 后总能成功的观测说明首轮多为「webview 上下文未就绪」，早 reload
  // 早成功；reload 延迟 400ms 执行，给在途的成功回调留取消窗口。
  // 依赖不含 stage：超时回调里禁止更新 stage/state——那会重排本 effect 并在 cleanup
  // 里取消刚排期的 reload（自我抵消，还会引起计时反复重置），诊断走 timelineAppend 直写
  useEffect(() => {
    if (!token || isDev || ready) return;
    // 交接深链页不 reload（交接内容不能反复重载）：超时仅标记失败，按钮置灰降级
    if (isHandoff) {
      const timer = setTimeout(() => {
        setError(
          (prev) =>
            prev ??
            '企微鉴权未完成，「打开聊天」不可用；交接内容不受影响。请确认在企微客户端内打开。',
        );
      }, 8000);
      return () => clearTimeout(timer);
    }
    const attempt = readSdkAttempt();
    const timer = setTimeout(
      () => {
        const next = bumpSdkAttempt();
        if (next < 3) {
          markNavReason(`SDK 注册超时 reload（第 ${next} 轮）`);
          timelineAppend(
            `→ 整页 reload（第 ${next} 轮，签名变体 ${next % 2 ? 'noquery' : '默认'}）`,
          );
          reloadTimerRef.current = setTimeout(() => window.location.reload(), 400);
        } else {
          setError(
            (prev) =>
              prev ??
              `JS-SDK 初始化超时（stage=${stageRef.current}，已整页重试 2 次）。请关闭侧边栏重新打开。`,
          );
        }
      },
      attempt === 0 ? 2500 : 8000,
    );
    return () => {
      clearTimeout(timer);
      if (reloadTimerRef.current) {
        clearTimeout(reloadTimerRef.current);
        reloadTimerRef.current = null;
      }
    };
  }, [token, isDev, isHandoff, ready]);

  const getCurExternalContact = useCallback(async () => {
    if (token === DEV_TOKEN) return { userId: DEV_EXTERNAL_USERID };
    // 交接深链页：客户 id 从 URL 参数取（getCurExternalContact 仅聊天工具栏内可用）
    const handoff = readHandoffExternalUserId();
    if (handoff) return { userId: handoff };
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
      if (isHandoff) throw new Error('交接页为只读，不支持发送消息');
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

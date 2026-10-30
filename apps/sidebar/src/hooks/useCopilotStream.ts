import { useCallback, useEffect, useRef, useState } from 'react';
import { analyzeIntent, CopilotReference, strategyStream, STRATEGY_ORDER } from '../api/copilot';

export type StyleKey = (typeof STRATEGY_ORDER)[number];

type Psychology = { anxiety: number; priceSensitivity: number; trust: number };

export interface CopilotState {
  intent: { category: string; psychology: Psychology } | null;
  /** /intent 铸造的归因锚点，跨面板共享（RecommendPanel 发卡上报也用它） */
  generationId: string | null;
  /** 多风格生成的参考来源，按 url 合并去重 */
  references: CopilotReference[];
  /** 已生成风格缓存（切风格不清空；结果卡只渲染存在的键） */
  texts: Partial<Record<StyleKey, string>>;
  streamingStyle: StyleKey | null;
  /** 在途生成的真实阶段（SSE stage 事件）：retrieving/thinking；null=阶段未上报 */
  stage: string | null;
  intentLoading: boolean;
  /** intent 或任一策略在途（按钮统一禁用态） */
  running: boolean;
  error: string | null;
  /**
   * 意图分析（mount 自动触发；本地同客户只跑一次，服务端另有 120s Redis 节流兜底）。
   * 粘贴对话提交时传 force+文本：成功后已生成话术作废（上下文已变）。
   */
  ensureIntent: (
    externalUserId: string,
    opts?: { force?: boolean; pastedConversation?: string },
  ) => void;
  /**
   * 生成话术；带 pastedConversation 时先强制重跑意图（资产化落库+覆写缓存）再按新上下文生成。
   * 返回是否进入/完成生成（意图分析失败返回 false，调用方据此保留粘贴内容供重试）。
   */
  generate: (
    externalUserId: string,
    style: StyleKey,
    opts?: { tone?: number; pastedConversation?: string },
  ) => Promise<boolean>;
  /** 切换客户时清空全部状态并中止在途流 */
  reset: () => void;
}

/** 侧边栏 AI 状态：意图（自动分析）+ 按风格点选的单策略流式生成。
 * hook 实例提升在 ProfilePanel 层（tab 保活 + generationId 跨面板归因） */
export function useCopilotStream(token: string): CopilotState {
  const [intent, setIntent] = useState<CopilotState['intent']>(null);
  const [generationId, setGenerationId] = useState<string | null>(null);
  const [references, setReferences] = useState<CopilotReference[]>([]);
  const [texts, setTexts] = useState<Partial<Record<StyleKey, string>>>({});
  const [streamingStyle, setStreamingStyle] = useState<StyleKey | null>(null);
  const [stage, setStage] = useState<string | null>(null);
  const [intentLoading, setIntentLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const intentForRef = useRef<string | null>(null); // 已完成意图分析的客户（本地 guard）
  const abortRef = useRef<AbortController | null>(null);

  const abortStream = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
  }, []);

  const reset = useCallback(() => {
    abortStream();
    intentForRef.current = null;
    setIntent(null);
    setGenerationId(null);
    setReferences([]);
    setTexts({});
    setStreamingStyle(null);
    setStage(null);
    setIntentLoading(false);
    setError(null);
  }, [abortStream]);

  /** 意图分析核心（返回 promise 供 generate 串行复用）；force 成功后清空旧话术（上下文已变） */
  const runIntent = useCallback(
    async (
      externalUserId: string,
      opts?: { force?: boolean; pastedConversation?: string },
    ): Promise<{ category: string; generationId?: string }> => {
      const r = await analyzeIntent(token, externalUserId, {
        pastedConversation: opts?.pastedConversation,
        force: opts?.force,
      });
      setIntent({ category: r.category || 'GENERAL', psychology: r.psychology });
      setGenerationId(r.generationId || null);
      if (opts?.force) {
        setTexts({});
        setReferences([]);
      }
      return r;
    },
    [token],
  );

  /**
   * 意图分析。并发场景（连点/双挂载）用 intentForRef 同步占位防重；
   * 失败时清占位允许重试。
   */
  const ensureIntent = useCallback(
    (externalUserId: string, opts?: { force?: boolean; pastedConversation?: string }) => {
      const force = Boolean(opts?.force) || Boolean(opts?.pastedConversation?.trim());
      if (!force && intentForRef.current === externalUserId) return;
      intentForRef.current = externalUserId;
      setIntentLoading(true);
      setError(null);
      runIntent(externalUserId, opts)
        .catch((e: any) => {
          intentForRef.current = null; // 允许重试
          setError(e.message || '意图分析失败');
        })
        .finally(() => setIntentLoading(false));
    },
    [runIntent],
  );

  /**
   * 生成话术：换风格时旧流 abort；同风格重跑 = 换一条（清空重写）。
   * 粘贴对话 ⇒ 先强制重跑意图（资产化+覆写缓存），失败返回 false 不生成。
   * tone：理性↔感性滑杆 0-100（仅 A/B 策略传入，后端注入风格倾向）。
   */
  const generate = useCallback(
    async (
      externalUserId: string,
      style: StyleKey,
      opts?: { tone?: number; pastedConversation?: string },
    ): Promise<boolean> => {
      abortStream();
      const pasted = opts?.pastedConversation?.trim() || undefined;
      let genId = generationId;
      if (pasted) {
        intentForRef.current = externalUserId;
        setIntentLoading(true);
        setError(null);
        try {
          const r = await runIntent(externalUserId, { force: true, pastedConversation: pasted });
          genId = r.generationId || null;
        } catch (e: any) {
          intentForRef.current = null; // 允许重试
          setError(e.message || '意图分析失败');
          return false;
        } finally {
          setIntentLoading(false);
        }
      }
      if (!genId) return false; // 意图未就绪（按钮已禁用，防御）
      const controller = new AbortController();
      abortRef.current = controller;
      setStreamingStyle(style);
      setStage(null);
      setError(null);
      setTexts((prev) => ({ ...prev, [style]: '' }));
      let refs: CopilotReference[] = [];
      try {
        await strategyStream(
          token,
          externalUserId,
          style,
          genId,
          (e) => {
            if (e.type === 'strategy' && e.strategy === style && e.delta) {
              setTexts((prev) => ({ ...prev, [style]: (prev[style] ?? '') + e.delta }));
            } else if (e.type === 'stage') {
              setStage(e.stage ?? null);
            } else if (e.type === 'error' && e.message) {
              setError(e.message);
            } else if (e.type === 'done') {
              refs = e.references ?? [];
              if (e.generationId) setGenerationId(e.generationId);
            }
          },
          controller.signal,
          opts?.tone,
        );
      } catch (err: any) {
        if (err.name !== 'AbortError') setError(err.message || '生成失败');
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
        setStreamingStyle(null);
        setStage(null);
        // 参考来源按 url 合并去重（多风格命中可能重叠）
        if (refs.length > 0) {
          setReferences((prev) => {
            const seen = new Set(prev.map((r) => r.url));
            return [...prev, ...refs.filter((r) => !seen.has(r.url))];
          });
        }
      }
      return true;
    },
    [token, generationId, abortStream, runIntent],
  );

  // 卸载时中止在途流
  useEffect(() => abortStream, [abortStream]);

  return {
    intent,
    generationId,
    references,
    texts,
    streamingStyle,
    stage,
    intentLoading,
    running: intentLoading || streamingStyle !== null,
    error,
    ensureIntent,
    generate,
    reset,
  };
}

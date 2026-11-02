import { useCallback, useEffect, useRef, useState } from 'react';
import { analyzeIntent, assistStream, CopilotReference, gearStream } from '../api/copilot';
import type { Gear } from '../lib/gear';

type Psychology = { anxiety: number; priceSensitivity: number; trust: number };

/**
 * 读数归一化：三维不全是有限数就当没读到（null）。
 * 侧边栏跑在企微 WKWebView 里，一个脏响应不能白屏整个面板；
 * 拿不到读数时不拿 0.5 充数——那会把结论引擎骗到假中间值上。
 */
function normPsych(p?: Partial<Psychology> | null): Psychology | null {
  if (!p) return null;
  const v = [p.anxiety, p.priceSensitivity, p.trust];
  if (!v.every((n) => typeof n === 'number' && Number.isFinite(n))) return null;
  return {
    anxiety: p.anxiety as number,
    priceSensitivity: p.priceSensitivity as number,
    trust: p.trust as number,
  };
}

export interface CopilotState {
  /** psychology=null ⇒ 读到类别但没读到三维（结论引擎自动降级到意向等级） */
  intent: { category: string; psychology: Psychology | null } | null;
  /** /intent 铸造的归因锚点，跨面板共享（发卡上报也用它） */
  generationId: string | null;
  /** 多档生成的参考来源，按 url 合并去重 */
  references: CopilotReference[];
  /** 已生成的档位缓存（切档不清空；队列里每档一条） */
  texts: Partial<Record<Gear, string>>;
  /**
   * 给销售看的判断半（合并流产出）。null = 本轮没拿到（未点、或模型没按协议出标记），
   * 现在段降级用规则引擎的 headline/detail。
   */
  brief: string | null;
  /** 判断半在途（逐字进面板） */
  briefStreaming: boolean;
  /** 读数重算在途（intent 事件前）：合并动作的最前置阶段 */
  assistReading: boolean;
  streamingGear: Gear | null;
  /** 在途生成的真实阶段（SSE stage 事件）：retrieving/thinking；null=阶段未上报 */
  stage: string | null;
  intentLoading: boolean;
  /** intent 或任一档在途（按钮统一禁用态） */
  running: boolean;
  error: string | null;
  /**
   * 意图分析（mount 自动触发；本地同客户只跑一次，服务端另有 120s Redis 节流兜底）。
   * 贴对话提交时传 force+文本：结论会按新上下文重算。
   */
  ensureIntent: (
    externalUserId: string,
    opts?: { force?: boolean; pastedConversation?: string },
  ) => void;
  /** 生成某一档话术（「递过去」队列里的「换一版」：不重算意图，只重写这一档） */
  generate: (externalUserId: string, gear: Gear) => Promise<boolean>;
  /**
   * 一个按钮跑完：重算读数（带粘贴则服务端强制重算）+ 出判断 + 出话术。
   * 判断进本段面板，话术进「递过去」队列；读数事件回写 intent（推荐档位随之刷新）。
   */
  assist: (externalUserId: string, gear: Gear, pastedConversation?: string) => Promise<boolean>;
  /** 从队列里撤掉某一档（「不用」） */
  drop: (gear: Gear) => void;
  /** 切换客户时清空全部状态并中止在途流 */
  reset: () => void;
}

/**
 * 副驾状态：意图（自动分析）+ 按档位点选的单策略流式生成。
 * hook 实例提升在 ProfilePanel 层（切客户才重置；结论引擎在页面层按需重算）。
 */
export function useCopilotStream(token: string): CopilotState {
  const [intent, setIntent] = useState<CopilotState['intent']>(null);
  const [generationId, setGenerationId] = useState<string | null>(null);
  const [references, setReferences] = useState<CopilotReference[]>([]);
  const [texts, setTexts] = useState<Partial<Record<Gear, string>>>({});
  const [brief, setBrief] = useState<string | null>(null);
  const [briefStreaming, setBriefStreaming] = useState(false);
  const [assistReading, setAssistReading] = useState(false);
  const [streamingGear, setStreamingGear] = useState<Gear | null>(null);
  const [stage, setStage] = useState<string | null>(null);
  const [intentLoading, setIntentLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const intentForRef = useRef<string | null>(null); // 已完成意图分析的客户（本地 guard）
  const abortRef = useRef<AbortController | null>(null);

  const abortStream = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setStreamingGear(null);
    setStage(null);
  }, []);

  const ensureIntent = useCallback(
    (externalUserId: string, opts?: { force?: boolean; pastedConversation?: string }) => {
      if (!externalUserId) return;
      if (!opts?.force && intentForRef.current === externalUserId) return;
      intentForRef.current = externalUserId;
      setIntentLoading(true);
      setError(null);
      analyzeIntent(token, externalUserId, opts)
        .then((r) => {
          setIntent({
            category: r.category || 'GENERAL',
            psychology: normPsych(r.psychology),
          });
          setGenerationId(r.generationId);
        })
        .catch((e) => {
          setError(`意图分析失败：${e.message}`);
          intentForRef.current = null; // 失败允许重试
        })
        .finally(() => setIntentLoading(false));
    },
    [token],
  );

  const generate = useCallback(
    async (externalUserId: string, gear: Gear): Promise<boolean> => {
      if (!generationId) {
        setError('意图未就绪，请稍后重试');
        return false;
      }
      abortStream();
      const controller = new AbortController();
      abortRef.current = controller;
      setError(null);
      setStage(null);
      setStreamingGear(gear);
      setTexts((prev) => ({ ...prev, [gear]: '' }));

      try {
        await gearStream(
          token,
          externalUserId,
          gear,
          generationId,
          (e) => {
            if (e.type === 'stage' && e.stage) {
              setStage(e.stage);
              return;
            }
            if (e.type === 'strategy' && e.delta && e.strategy) {
              setStage(null);
              setTexts((prev) => ({ ...prev, [gear]: (prev[gear] ?? '') + e.delta }));
              return;
            }
            if (e.type === 'error') {
              setError(e.message ?? '生成失败');
              return;
            }
            if (e.type === 'done') {
              if (e.generationId) setGenerationId(e.generationId);
              if (e.references?.length) {
                setReferences((prev) => {
                  const seen = new Set(prev.map((r) => r.url));
                  return [...prev, ...e.references!.filter((r) => !seen.has(r.url))];
                });
              }
            }
          },
          controller.signal,
        );
      } catch (e: any) {
        if (e?.name !== 'AbortError') setError(e.message ?? '生成失败');
        setTexts((prev) => {
          if (!prev[gear]) return prev;
          const next = { ...prev };
          delete next[gear];
          return next;
        });
        return false;
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
        setStreamingGear(null);
        setStage(null);
      }
      return true;
    },
    [token, generationId, abortStream],
  );

  /**
   * 一个按钮跑完：读数（带粘贴 ⇒ 服务端强制重算）→ 判断半 → 话术半。
   * 与 generate 的区别：generate 不重算意图（「换一版」只重写同一档）。
   * 降级链：模型没按协议出标记 ⇒ 本轮无 brief ⇒ 现在段用规则文案（不白屏）。
   */
  const assist = useCallback(
    async (externalUserId: string, gear: Gear, pastedConversation?: string): Promise<boolean> => {
      abortStream();
      const controller = new AbortController();
      abortRef.current = controller;
      setError(null);
      setStage(null);
      setAssistReading(true);
      setBriefStreaming(true);
      setBrief(null);
      setStreamingGear(gear);
      // 话术条目不在这里建：判断半还在写时先插一张空卡，等于在「递过去」里提前报一次状态
      // （条目由首条 strategy delta 的 append 自然生成）

      let briefText = '';

      try {
        await assistStream(
          token,
          externalUserId,
          gear,
          pastedConversation?.trim() || undefined,
          (e) => {
            if (e.type === 'intent' && e.category) {
              setAssistReading(false);
              // 读数刷新：推荐档位与风险灯随本次点击重算（三维脏/缺 ⇒ null，不拿它当 0.5）
              setIntent({ category: e.category, psychology: normPsych(e.psychology) });
              intentForRef.current = externalUserId; // 本轮已重算，不让 mount 预取再跑一次
              if (e.generationId) setGenerationId(e.generationId);
              return;
            }
            if (e.type === 'stage' && e.stage) {
              setAssistReading(false);
              setStage(e.stage);
              return;
            }
            if (e.type === 'brief' && e.delta) {
              briefText += e.delta;
              setBrief(briefText);
              return;
            }
            if (e.type === 'strategy' && e.delta && e.strategy) {
              setAssistReading(false);
              setStage(null);
              // 首条 delta 才建条目（?? '' 开坑），后续累加
              setTexts((prev) => ({ ...prev, [gear]: (prev[gear] ?? '') + e.delta }));
              return;
            }
            if (e.type === 'error') {
              setError(e.message ?? '生成失败');
              return;
            }
            if (e.type === 'done') {
              if (e.generationId) setGenerationId(e.generationId);
              if (e.references?.length) {
                setReferences((prev) => {
                  const seen = new Set(prev.map((r) => r.url));
                  return [...prev, ...e.references!.filter((r) => !seen.has(r.url))];
                });
              }
            }
          },
          controller.signal,
        );
      } catch (e: any) {
        if (e?.name !== 'AbortError') setError(e.message ?? '生成失败');
        return false;
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
        setAssistReading(false);
        setBriefStreaming(false);
        setBrief(briefText || null);
        setStreamingGear(null);
        setStage(null);
      }
      return true;
    },
    [token, abortStream],
  );

  const drop = useCallback((gear: Gear) => {
    setTexts((prev) => {
      if (prev[gear] === undefined) return prev;
      const next = { ...prev };
      delete next[gear];
      return next;
    });
  }, []);

  const reset = useCallback(() => {
    abortStream();
    intentForRef.current = null;
    setIntent(null);
    setGenerationId(null);
    setReferences([]);
    setTexts({});
    setBrief(null);
    setBriefStreaming(false);
    setAssistReading(false);
    setError(null);
    setIntentLoading(false);
  }, [abortStream]);

  useEffect(() => () => abortStream(), [abortStream]);

  return {
    intent,
    generationId,
    references,
    texts,
    brief,
    briefStreaming,
    assistReading,
    streamingGear,
    stage,
    intentLoading,
    running: intentLoading || assistReading || briefStreaming || streamingGear !== null,
    error,
    ensureIntent,
    generate,
    assist,
    drop,
    reset,
  };
}

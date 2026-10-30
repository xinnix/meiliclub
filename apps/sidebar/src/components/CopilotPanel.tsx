import { useEffect, useState } from 'react';
import {
  INTENT_LABELS,
  reportSend,
  STRATEGY_LABELS,
  STRATEGY_ORDER,
  strategyForTone,
  toneLabel,
} from '../api/copilot';
import type { CopilotState } from '../hooks/useCopilotStream';
import { usePhaseHint } from '../hooks/usePhaseHint';
import type { WxAgent } from '../hooks/useWxAgent';

/** 滑杆默认位置：偏理性侧（与旧 chips A 在前的默认顺序一致） */
const TONE_DEFAULT = 40;

/** 意图分析等待的拟人化阶段提示（单请求无阶段信号，前端轮换） */
const INTENT_PHASES = ['正在阅读对话…', '正在分析客户意图…', '正在评估心理信号…'];

/** 生成阶段（SSE stage 真实信号）→ 文案；首事件前的空窗按整理要点展示 */
const STAGE_LABELS: Record<string, string> = {
  retrieving: '正在检索知识库…',
  thinking: '正在斟酌话术…',
};

interface Props {
  token: string;
  wx: WxAgent;
  externalUserId: string;
  stream: CopilotState;
}

function fmt(v?: number): string {
  return typeof v === 'number' ? v.toFixed(1) : '—';
}

/**
 * AI 话术（v2 设计：意图上标题行 + 心理三格 + 滑杆 + 大主按钮，话术正文全页最大）：
 * 意图自动分析（mount 触发）→ 滑杆连续选择风格倾向（<50 理性策略、≥50 感性策略，程度注入
 * prompt）→ 生成按钮触发；粘贴框非空时点生成 = 一键完成「提交对话（资产化+重跑意图）→
 * 按新上下文生成」。「搭售升级」无程度概念，保留点选即生成。
 * 发送走 ww.sendChatMessage，销售在企微客户端逐条确认（P1 红线）
 * stream 状态由 ProfilePanel 提升（tab 保活 + generationId 跨面板归因）
 */
export default function CopilotPanel({ token, wx, externalUserId, stream }: Props) {
  const {
    intent,
    intentLoading,
    texts,
    streamingStyle,
    stage,
    generationId,
    references,
    error,
    ensureIntent,
    generate,
  } = stream;
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [pasted, setPasted] = useState('');
  const [tone, setTone] = useState(TONE_DEFAULT);
  const intentPhase = usePhaseHint(intentLoading, INTENT_PHASES);

  // 意图自动分析：面板常驻挂载（tab 保活），打开即预取；hook 内同客户只跑一次
  useEffect(() => {
    ensureIntent(externalUserId);
  }, [externalUserId, ensureIntent]);

  /** 生成（粘贴框非空 = 先提交对话重跑意图再生成）；意图失败保留粘贴内容供重试 */
  const doGenerate = (style: 'A_RATIONAL' | 'B_EMOTIONAL' | 'C_UPSELL') => {
    const pastedText = pasted.trim();
    void generate(externalUserId, style, {
      tone: style === 'C_UPSELL' ? undefined : tone,
      pastedConversation: pastedText || undefined,
    }).then((ok) => {
      if (ok && pastedText) setPasted(''); // 对话已消费（落库+意图刷新）
    });
  };

  const psychology = intent?.psychology;

  const send = async (strategy: string, content: string) => {
    if (!content) return;
    setBusy(strategy);
    setStatus(null);
    try {
      await wx.sendChatMessage({ msgtype: 'text', text: { content } });
      setStatus(`已调起发送（${STRATEGY_LABELS[strategy]}），请在企微客户端内确认`);
      void reportSend(token, {
        externalUserId,
        generationId: generationId ?? undefined,
        strategy,
        source: 'COPILOT',
        msgType: 'text',
        adopted: true,
        contentSnapshot: content,
      }).catch(() => {});
    } catch (e: any) {
      setStatus(`发送失败：${e.message}`);
    } finally {
      setBusy(null);
    }
  };

  const copy = async (strategy: string, content: string) => {
    try {
      await navigator.clipboard.writeText(content);
      setStatus(`已复制（${STRATEGY_LABELS[strategy]}）`);
      void reportSend(token, {
        externalUserId,
        generationId: generationId ?? undefined,
        strategy,
        source: 'COPILOT',
        msgType: 'text',
        adopted: false,
        contentSnapshot: content,
      }).catch(() => {});
    } catch {
      setStatus('复制失败，请手动选择文本');
    }
  };

  // 新生成的卡在上（prepend 语义）
  const generatedStyles = STRATEGY_ORDER.filter((s) => texts[s] !== undefined).reverse();
  const generating = streamingStyle !== null;
  const generatingLabel = stage ? (STAGE_LABELS[stage] ?? '正在斟酌话术…') : '正在整理对话要点…';

  return (
    <section className="card">
      <div className="sec-head">
        <h3>AI 话术</h3>
        <span className="spacer" />
        {intentLoading && !intent && <span className="sec-sub">{intentPhase}</span>}
        {intent && (
          <span className="intent-chip">{INTENT_LABELS[intent.category] ?? intent.category}</span>
        )}
      </div>

      {/* 心理三格：意图就绪即渲染，一眼三个信号 */}
      {psychology && (
        <div className="mind">
          <div className="mind-cell">
            <b>{fmt(psychology.anxiety)}</b>
            <span>焦虑</span>
          </div>
          <div className="mind-cell">
            <b>{fmt(psychology.priceSensitivity)}</b>
            <span>价格敏感</span>
          </div>
          <div className="mind-cell">
            <b>{fmt(psychology.trust)}</b>
            <span>信任</span>
          </div>
        </div>
      )}

      {/* 粘贴框：非空时点生成 = 先提交对话重跑意图，再按新上下文生成 */}
      <textarea
        className="paste-box"
        rows={2}
        style={{ marginTop: 12 }}
        placeholder="粘贴客户当前对话，生成更贴的话术（可选）"
        value={pasted}
        onChange={(e) => setPasted(e.target.value)}
      />

      {/* 理性↔感性滑杆：当前档位居中大字，两端档名高亮 */}
      <div className="tone">
        <div className="tone-ends">
          <span className={tone < 50 ? 'on' : ''}>理性科普</span>
          <span className={tone >= 50 ? 'on' : ''}>感性逼单</span>
        </div>
        <div className="tone-cur">{toneLabel(tone)}</div>
        <input
          type="range"
          min={0}
          max={100}
          step={5}
          value={tone}
          disabled={generating}
          onChange={(e) => setTone(Number(e.target.value))}
          aria-label="风格倾向：左偏理性科普，右偏感性逼单"
        />
      </div>

      {/* 生成行：主按钮占主导，搭售是次动作 */}
      <div className="gen-row">
        <button
          className="btn-primary"
          disabled={intentLoading || generating}
          onClick={() => doGenerate(strategyForTone(tone))}
        >
          {intentLoading && pasted.trim()
            ? intentPhase
            : generating && streamingStyle !== 'C_UPSELL'
              ? generatingLabel
              : `${pasted.trim() ? '按新对话生成' : '生成话术'} · ${toneLabel(tone)}`}
        </button>
        <button
          className="btn-ghost"
          disabled={intentLoading || streamingStyle === 'C_UPSELL'}
          onClick={() => doGenerate('C_UPSELL')}
        >
          搭售升级{streamingStyle === 'C_UPSELL' ? '…' : texts.C_UPSELL !== undefined ? ' ✓' : ''}
        </button>
      </div>

      {error && <div className="error-text">{error}</div>}

      {/* 结果卡：话术是全页最大的正文；流式完成后出现操作行 */}
      {generatedStyles.map((s) => (
        <div key={s} className="strategy">
          <div className="strategy-head">
            <span className="done-dot" />
            <span>
              {s === 'C_UPSELL' ? STRATEGY_LABELS[s] : `${STRATEGY_LABELS[s]} · ${toneLabel(tone)}`}
            </span>
            <span className="sp" />
            {streamingStyle !== s && (
              <span className="strategy-acts">
                <button
                  className="btn-mini primary"
                  disabled={!texts[s] || busy === s}
                  onClick={() => send(s, texts[s]!)}
                >
                  发送
                </button>
                <button
                  className="btn-mini plain"
                  disabled={!texts[s]}
                  onClick={() => copy(s, texts[s]!)}
                >
                  复制
                </button>
                <button
                  className="btn-mini plain"
                  disabled={generating}
                  onClick={() => doGenerate(s)}
                >
                  换一条
                </button>
              </span>
            )}
          </div>
          <div className="strategy-text">
            {texts[s] ||
              (streamingStyle === s ? <span className="ghost">{generatingLabel}</span> : null)}
          </div>
        </div>
      ))}

      {/* 来源：单行平铺（v2 去折叠块） */}
      {references.length > 0 && (
        <div className="ref-line">
          来源 ·{' '}
          {references.map((r, i) => (
            <span key={r.url}>
              {i > 0 && '、'}
              <a href={r.url} target="_blank" rel="noreferrer">
                {r.title}
              </a>
            </span>
          ))}
        </div>
      )}

      {status && <div className="status">{status}</div>}
      <p className="p1-note">发送经企微客户端逐条人工确认</p>
    </section>
  );
}

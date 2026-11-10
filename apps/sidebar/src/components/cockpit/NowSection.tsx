import { useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { CopilotTaskBrief } from '../../api/tasks';
import { INTENT_LABELS, type IntentPsychology } from '../../api/copilot';
import { EVIDENCE_LABEL, type Evidence, type Insight } from '../../lib/insight';
import DeliverSection, { type StatusNotice, type TextPayload } from './DeliverSection';

interface Props {
  insight: Insight;
  /** 全域事实（refs 里存的是 id，渲染时查表） */
  evidence: Evidence[];
  /** 意图分类（/intent 与合并流的 intent 事件共有来源）；null=还没读出来 */
  intentCategory: string | null;
  /** 心理读数三格（LLM 实时）；null=没读到（仪表不画，不白屏） */
  psychology: IntentPsychology | null;
  /** 读数在途（合并动作的第一阶段，或 mount 预取） */
  reading: boolean;
  /** 给销售看的判断半（LLM 动态）；null=本轮没拿到，降级用规则 detail */
  brief: string | null;
  briefStreaming: boolean;
  generating: boolean;
  generatingLabel: string;
  /** 产出物队列 + 递送回执：内嵌渲染于「即时应答与话术」卡底部 */
  texts: TextPayload[];
  status: StatusNotice | null;
  /** 洞察建议推送条目（pushHint 驱动）：紧跟话术卡下方；undefined=不渲染 */
  suggestions?: ReactNode;
  /**
   * 一个按钮：判断 + 生成。text 非空 = 用这段粘贴对话作最新上下文。
   * 转人工态下 ProfilePanel 把它接到「只重算读数」。
   */
  onApply: (text?: string) => void;
  /** 当前客户身上的转人工待办：结论直接接管，不出话术 */
  escalation?: CopilotTaskBrief | null;
  onOpenSession?: () => void;
  onCompleteEscalation?: () => void;
  onDismissEscalation?: () => void;
  busy?: string | null;
  error?: string | null;
}

/** 依据 chip 点击展开的完整事实列表 */
function RefsChips({ refs }: { refs: Evidence[] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className={`cx-refs${open ? ' open' : ''}`} onClick={() => setOpen(!open)}>
        <span className="cx-refs-key">依据</span>
        <span className="cx-refs-chips">
          {refs.map((r) => (
            <span key={r.id} className={`cx-chip${r.kind === 'TABOO' ? ' taboo' : ''}`}>
              {r.short ?? r.fact}
            </span>
          ))}
        </span>
        <svg
          className="cx-refs-chevron"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          <path d="M9 6l6 6-6 6" />
        </svg>
      </button>
      {open && (
        <ul className="cx-refs-full">
          {refs.map((r) => (
            <li key={r.id} className={r.kind === 'TABOO' ? 'taboo' : undefined}>
              <span className="cx-refs-kind">{EVIDENCE_LABEL[r.kind]}</span>
              <span className="cx-refs-fact">{r.fact}</span>
              {r.meta && <span className="cx-refs-meta">{r.meta}</span>}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/**
 * 心理读数三格仪表：label + 数值语义词 + 进度条（灰底内嵌块，三等分）。
 * 越线维度（阈值对齐 decide()）：条与读数转橙、词换警示（哪个亮看哪个）。
 */
function PsychRow({ p }: { p: IntentPsychology }) {
  const items: [string, number, boolean, string][] = [
    ['焦虑', p.anxiety, p.anxiety >= 0.65, '偏高'],
    ['价敏', p.priceSensitivity, p.priceSensitivity >= 0.7, '比价'],
    ['信任', p.trust, p.trust <= 0.4, '待建'],
  ];
  return (
    <div className="cx-psych">
      {items.map(([label, v, hot, hotWord]) => (
        <span
          key={label}
          className={`cx-psych-item${hot ? ' hot' : ''}`}
          title={`${label} ${v.toFixed(2)}`}
        >
          <span className="cx-psych-top">
            <i>{label}</i>
            <b>
              {v.toFixed(1)}{' '}
              {hot ? hotWord : label === '信任' ? '稳固' : label === '焦虑' ? '平稳' : '一般'}
            </b>
          </span>
          <b className="cx-psych-bar">
            <span style={{ width: `${Math.round(Math.min(1, Math.max(0, v)) * 100)}%` }} />
          </b>
        </span>
      ))}
    </div>
  );
}

/**
 * 「现在」两卡：信息层「实时心理洞察」（读数胶囊 + 三格仪表 + 判断 + 依据）与
 * 动作层「即时应答与话术」（贴对话输入 + 起草按钮 + 话术产出物/回执）。
 *
 * 分层规矩：一层只说一层的词。
 * - 打法不预设：档位下拉已下线，策略由 LLM 按对话自定（AUTO）；
 * - 判断主位是合并流的 brief（策略块，情绪解读开头），规则文案 detail 只做降级兜底；
 * - 话术产出物内嵌在本卡底部（DeliverSection，无壳），不再单独占一张卡。
 * 旧版的坑留在注释里当警示：读数在途写在生成按钮上（正在整理对话要点…）会谎报职责；
 * 一个按钮串完读数+判断+话术，阶段文案只描述这个按钮自己的流水线。
 */
export default function NowSection({
  insight,
  evidence,
  intentCategory,
  psychology,
  reading,
  brief,
  briefStreaming,
  generating,
  generatingLabel,
  texts,
  status,
  suggestions,
  onApply,
  escalation,
  onOpenSession,
  onCompleteEscalation,
  onDismissEscalation,
  busy,
  error,
}: Props) {
  const [pasted, setPasted] = useState('');
  const boxRef = useRef<HTMLTextAreaElement>(null);

  /** auto-grow：有换行就撑高，封顶交给 CSS max-height + overflow-y */
  const autoGrow = () => {
    const el = boxRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  };

  const byId = new Map(evidence.map((e) => [e.id, e]));
  const refs = insight.refs.map((id) => byId.get(id)).filter((e): e is Evidence => Boolean(e));

  /** 上下文变了就交给一次合并动作：贴的文本随按钮一起提交，提交后清空内容（框保留） */
  const submit = (text?: string) => {
    onApply(text);
    if (text) {
      setPasted('');
      // 高度交还 auto：值清空后随重渲染收回一行
      if (boxRef.current) boxRef.current.style.height = 'auto';
    }
  };

  return (
    <>
      {/* 卡一：实时心理洞察（信息层）：她在问什么 + 心理三格 + 判断 + 依据 */}
      <section className="cx-card cx-insight">
        <div className="cx-card-head">
          <span className="cx-card-title">实时心理洞察</span>
          {intentCategory ? (
            <span className="cx-card-head-side">
              <span className="cx-intent-pill">
                她在问 · {INTENT_LABELS[intentCategory] ?? intentCategory}
              </span>
              {/* 更新中才亮 loading，读数或判断在途都算；平时不留常显文案 */}
              {(reading || briefStreaming) && (
                <span className="cx-loading" role="status" aria-label="洞察更新中">
                  <i aria-hidden />
                  <i aria-hidden />
                  <i aria-hidden />
                </span>
              )}
            </span>
          ) : (
            <span className="cx-card-sub">{reading ? '正在读她的对话…' : '还没读到她的意图'}</span>
          )}
        </div>

        {/* 心理三格仪表：越线维度条转橙——图形+色彩双编码，看不看都不挡下一步 */}
        {intentCategory && psychology && <PsychRow p={psychology} />}

        {/* 判断：这一轮怎么打（LLM 动态，缺则降级到规则文案） */}
        {brief !== null || briefStreaming ? (
          <p className="cx-brief">
            {brief}
            {briefStreaming && <i className="cx-caret" aria-hidden />}
          </p>
        ) : (
          <p className="cx-detail">{insight.detail}</p>
        )}

        {refs.length > 0 && <RefsChips refs={refs} />}
      </section>

      {/* 卡二：即时应答与话术（动作层）：上下文 → 一个动作 → 产出物 */}
      <section className="cx-card cx-action">
        <div className="cx-card-head">
          <span className="cx-card-title">即时应答与话术</span>
          <span className="cx-card-sub">实时分析</span>
        </div>

        {/* ① 上下文：意图必须基于最新对话，常驻输入框（Enter 换行不提交，贴对话需要多行） */}
        <div className="cx-paste">
          <textarea
            ref={boxRef}
            className="cx-paste-box"
            rows={1}
            placeholder="把她刚说的话贴进来；不贴就按最近的会话判断"
            value={pasted}
            onChange={(e) => {
              setPasted(e.target.value);
              autoGrow();
            }}
          />
          {/* 转人工不出话术：这段粘贴只用来重算读数（onApply 由 ProfilePanel 分流到 ensureIntent(force)） */}
          {escalation && (
            <div className="cx-paste-acts">
              <button
                className="cx-mini"
                disabled={!pasted.trim() || generating}
                onClick={() => submit(pasted.trim())}
              >
                用这段重算读数
              </button>
            </div>
          )}
        </div>

        {/* ② 一个动作（策略由 LLM 自主定，档位下拉已下线） */}
        {escalation ? (
          <div className="cx-acts-stack">
            <div className="cx-acts">
              {onOpenSession && (
                <button className="cx-primary" onClick={onOpenSession}>
                  查看会话上下文
                </button>
              )}
            </div>
            <div className="cx-subacts">
              <button
                className="cx-mini plain"
                disabled={busy === 'done'}
                onClick={onCompleteEscalation}
              >
                {busy === 'done' ? '…' : '完成接待'}
              </button>
              <button
                className="cx-mini plain"
                disabled={busy === 'dismiss'}
                onClick={onDismissEscalation}
              >
                忽略
              </button>
            </div>
          </div>
        ) : (
          <div className="cx-acts">
            <button
              className="cx-primary cx-insight"
              disabled={generating}
              onClick={() => submit(pasted.trim() || undefined)}
            >
              <svg
                className="cx-primary-icon"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden
              >
                <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z" />
                <circle cx="12" cy="12" r="3" />
              </svg>
              {generating ? generatingLabel : pasted.trim() ? '按这段起草' : '洞察'}
            </button>
          </div>
        )}

        {error && <div className="cx-error">{error}</div>}

        {/* ③ 产出物（话术）与递送回执，无产出无回执时 DeliverSection 返回 null */}
        <DeliverSection texts={texts} status={status} />

        {/* ④ 洞察建议推送条目（pushHint 驱动）：AI 判断适合推就出独立条目，紧跟话术卡下方 */}
        {suggestions}
      </section>
    </>
  );
}

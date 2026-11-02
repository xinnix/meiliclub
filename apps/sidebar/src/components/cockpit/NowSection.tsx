import { useEffect, useRef, useState } from 'react';
import type { CopilotTaskBrief } from '../../api/tasks';
import { INTENT_LABELS, type IntentPsychology } from '../../api/copilot';
import { GEAR_HINT, GEAR_LABEL, GEAR_ORDER, type Gear } from '../../lib/gear';
import { EVIDENCE_LABEL, type Evidence, type Insight } from '../../lib/insight';

interface Props {
  insight: Insight;
  /** 全域事实（refs 里存的是 id，渲染时查表） */
  evidence: Evidence[];
  /** 意图读数（/intent 与合并流的 intent 事件共有来源）；null=还没读出来 */
  intent: { category: string; psychology: IntentPsychology | null } | null;
  /** 读数在途（合并动作的第一阶段，或 mount 预取） */
  reading: boolean;
  /** 给销售看的判断半（LLM 动态）；null=本轮没拿到，降级用规则 detail */
  brief: string | null;
  briefStreaming: boolean;
  /** 当前选中档位（销售手动改过就用销售的，否则跟随推荐） */
  gear: Gear;
  /** AI 推荐档位（下拉里带 ★） */
  recommended: Gear;
  onGearChange: (g: Gear) => void;
  generating: boolean;
  generatingLabel: string;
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

/** 心理读数三维：淡化到一行 11px 细条，看得懂就行，不邀请销售跟阈值讨价还价 */
function PsychRow({ p }: { p: IntentPsychology }) {
  const rows: [string, number][] = [
    ['焦虑', p.anxiety],
    ['价敏', p.priceSensitivity],
    ['信任', p.trust],
  ];
  return (
    <span className="cx-psych">
      {rows.map(([label, v]) => (
        <span key={label} className="cx-psych-item" title={`${label} ${v.toFixed(2)}`}>
          <i>{label}</i>
          <b className="cx-psych-bar">
            <span style={{ width: `${Math.round(Math.min(1, Math.max(0, v)) * 100)}%` }} />
          </b>
        </span>
      ))}
    </span>
  );
}

/**
 * 现在：整页唯一的主轴，自上而下四段——上下文（贴对话）→ 读数（她在问什么）→
 * 判断（该怎么做，给销售看）→ 一个动作（判断并生成）。
 *
 * 分层规矩（本轮重排的原因）：一层只说一层的词。
 * 旧版把「读数在途」写在生成按钮上（正在整理对话要点…），销售以为话术在生成；
 * 现在一个按钮串完读数+判断+话术，阶段文案描述的就是这个按钮自己的流水线。
 * 话术产出物不在本段显示，一律进「递过去」。
 */
export default function NowSection({
  insight,
  evidence,
  intent,
  reading,
  brief,
  briefStreaming,
  gear,
  recommended,
  onGearChange,
  generating,
  generatingLabel,
  onApply,
  escalation,
  onOpenSession,
  onCompleteEscalation,
  onDismissEscalation,
  busy,
  error,
}: Props) {
  const [gearOpen, setGearOpen] = useState(false);
  const gearRef = useRef<HTMLDivElement>(null);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasted, setPasted] = useState('');

  // 点外部 / Esc 收起档位菜单（下拉不锁页面）
  useEffect(() => {
    if (!gearOpen) return;
    const onDown = (e: MouseEvent) => {
      if (!gearRef.current?.contains(e.target as Node)) setGearOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setGearOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [gearOpen]);

  const byId = new Map(evidence.map((e) => [e.id, e]));
  const refs = insight.refs.map((id) => byId.get(id)).filter((e): e is Evidence => Boolean(e));

  /** 上下文变了就交给一次合并动作：贴的文本随按钮一起提交，提交后收起输入框 */
  const submit = (text?: string) => {
    onApply(text);
    if (text) {
      setPasteOpen(false);
      setPasted('');
    }
  };

  return (
    <section className="cx-now">
      <div className="cx-label">现在</div>

      {/* ① 上下文：意图必须基于最新对话，所以贴对话在主轴最上方 */}
      <div className="cx-ctx">
        {pasteOpen ? (
          <div className="cx-paste">
            <textarea
              className="cx-paste-box"
              rows={3}
              placeholder="把聊天窗口里最近的对话贴进来，判断和话术都按这段重算"
              value={pasted}
              onChange={(e) => setPasted(e.target.value)}
            />
            <div className="cx-paste-acts">
              <button
                className="cx-mini primary"
                disabled={!pasted.trim() || generating}
                onClick={() => submit(pasted.trim())}
              >
                {generating ? '重算中…' : escalation ? '用这段重新判断' : '用这段判断并生成'}
              </button>
              <button className="cx-mini plain" onClick={() => setPasteOpen(false)}>
                收起
              </button>
            </div>
          </div>
        ) : (
          <button className="cx-ctx-entry" onClick={() => setPasteOpen(true)}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
              <path d="M9 4h6a1 1 0 0 1 1 1v2H8V5a1 1 0 0 1 1-1z" />
              <path d="M8 7H6a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8a1 1 0 0 0-1-1h-2" />
            </svg>
            贴她最新的对话
          </button>
        )}
      </div>

      {/* ② 读数：她在问什么（淡化成一行，看不看都行） */}
      <div className="cx-reading">
        {intent ? (
          <>
            <span className="cx-reading-cat">
              她在问 · {INTENT_LABELS[intent.category] ?? intent.category}
            </span>
            {/* 三维读数缺失只不画条，不让整段白屏（后端旧形状/脏响应路径） */}
            {intent.psychology && <PsychRow p={intent.psychology} />}
          </>
        ) : (
          <span className="cx-reading-wait">
            {reading ? '正在读她的对话…' : '还没读到她的意图'}
          </span>
        )}
      </div>

      {/* ③ 判断：这一轮怎么打（LLM 动态，缺则降级到规则文案） */}
      <h1 className="cx-headline">{insight.headline}</h1>
      {brief !== null || briefStreaming ? (
        <p className="cx-brief">
          {brief}
          {briefStreaming && <i className="cx-caret" aria-hidden />}
        </p>
      ) : (
        <p className="cx-detail">{insight.detail}</p>
      )}

      {refs.length > 0 && <RefsChips refs={refs} />}

      {/* ④ 一个动作 */}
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
          <button className="cx-primary" disabled={generating} onClick={() => submit()}>
            {generating ? generatingLabel : pasteOpen ? '判断并生成（按这段）' : '判断并生成这句话'}
          </button>
          <div className="cx-gear" ref={gearRef}>
            <button
              className={`cx-ghost${gearOpen ? ' open' : ''}`}
              title="换一种打法"
              aria-haspopup="menu"
              aria-expanded={gearOpen}
              onClick={() => setGearOpen(!gearOpen)}
            >
              {GEAR_LABEL[gear]}
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden
              >
                <path d="M6 9l6 6 6-6" />
              </svg>
            </button>
            {gearOpen && (
              <div className="cx-gear-menu" role="menu">
                {GEAR_ORDER.map((g) => (
                  <button
                    key={g}
                    role="menuitemradio"
                    aria-checked={g === gear}
                    className={`cx-gear-item${g === gear ? ' on' : ''}`}
                    onClick={() => {
                      onGearChange(g);
                      setGearOpen(false);
                    }}
                  >
                    <span className="cx-gear-name">
                      {GEAR_LABEL[g]}
                      {g === recommended && <span className="cx-star">AI 推荐</span>}
                    </span>
                    <span className="cx-gear-hint">{GEAR_HINT[g]}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {error && <div className="cx-error">{error}</div>}
    </section>
  );
}

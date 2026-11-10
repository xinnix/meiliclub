interface Props {
  /** 工作中阶段文案（洞察意图/起草回复…）；null=静息 */
  phase: string | null;
  /** 静息累计数据；null=尚未拉到（整行不渲染，不留空位） */
  stats: { generated: number; assisted: number } | null;
}

/** 四芒星：AI 在场信号。工作时蓝色旋转（生成态光标同族蓝），静息退灰静止 */
function Spark() {
  return (
    <span className="cx-status-spark" aria-hidden>
      <svg viewBox="0 0 24 24">
        <path d="M12 1.5l2.6 7.9 7.9 2.6-7.9 2.6L12 22.5l-2.6-7.9-7.9-2.6 7.9-2.6z" />
      </svg>
    </span>
  );
}

/**
 * 顶栏工作状态条（Claude Code 式）：AI 干活时「✦ 正在洞察意图…」一条活线；
 * 静息退成一行灰字累计（已起草 N 条 · 协助 M 次），数字即价值感的锚。
 * 只陈述、不可点——不占蓝色（蓝=可点），工作态的蓝只落在旋转火花上。
 */
export default function StatusLine({ phase, stats }: Props) {
  if (phase) {
    return (
      <div className="cx-statusline busy" role="status" aria-live="polite">
        <Spark />
        <span className="cx-status-text">{phase}</span>
      </div>
    );
  }
  if (!stats) return null;
  return (
    <div className="cx-statusline" role="status">
      <Spark />
      <span className="cx-status-text">
        已起草 {stats.generated} 条 · 协助 {stats.assisted} 次
      </span>
    </div>
  );
}

import { useEffect, useState } from 'react';

/**
 * AI 等待期间的拟人化阶段提示：active 期间每 2 秒轮换一条短语，结束归零。
 * 用于单请求生成（无真实阶段信号）的等待场景，替代静态「生成中…」。
 */
export function usePhaseHint(active: boolean, phrases: string[], intervalMs = 2000): string {
  const [idx, setIdx] = useState(0);
  const count = phrases.length;
  // active 翻转时在渲染期重置轮换起点（React 认可的 state 调整模式，
  // 避免 effect 内同步 setState 触发级联渲染）
  const [prevActive, setPrevActive] = useState(active);
  if (active !== prevActive) {
    setPrevActive(active);
    setIdx(0);
  }
  useEffect(() => {
    if (!active || count === 0) return;
    const timer = setInterval(() => setIdx((i) => (i + 1) % count), intervalMs);
    return () => clearInterval(timer);
  }, [active, count, intervalMs]);
  return active && count > 0 ? phrases[idx % count] : '';
}

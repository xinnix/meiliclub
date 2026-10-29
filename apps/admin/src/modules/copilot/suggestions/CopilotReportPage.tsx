import { CopilotAnalyticsPage } from '../analytics/CopilotAnalyticsPage';

/**
 * Copilot 报表页（2026-10-29 起单一视图）。
 *
 * 沿革：原 /copilot（策略效果）与 /copilot-analytics（采纳率趋势）两个菜单项先合并为
 * 双 Tab 页；侧边栏两 Tab 改版后评估维度从 A/B/C 策略切换为来源（AI 话术/任务跟进/卡片），
 * 聚合单源到 getCopilotAnalytics，两 Tab 内容不再有分野，直接渲染采纳率报表
 * （汇总卡 + 趋势 + 按来源/风格/销售细分 + 发送流水）。
 */
export function CopilotReportPage() {
  return <CopilotAnalyticsPage />;
}

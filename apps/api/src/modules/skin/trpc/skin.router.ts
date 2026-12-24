import { router } from '../../../trpc/trpc';
import { skinReportRouter } from './skin-report.router';

/**
 * 测肤域管理端只读路由（Phase 3 盲区 1）：
 * 挂载 skin.report.{list, stats, getOne}，复用 contact:read 权限。
 */
export const skinRouter = router({
  report: skinReportRouter,
});

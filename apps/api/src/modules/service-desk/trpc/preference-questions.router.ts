import { TRPCError } from '@trpc/server';
import { PreferenceQuestionsDocSchema } from '@meiliclub/shared';
import { router, protectedProcedure, getPreferenceQuestionsService } from '../../../trpc/trpc';

/**
 * 小程序偏好题目配置 router —— 系统设置（rules 规则域）。
 *
 * 权限粒度与平台参数一致：`setting:rules:read` / `setting:rules:update`
 * （管理端「偏好题目配置」页，见 shared admin-nav /preference-questions）。
 * 判定逻辑内联（固定域，不走 settings-permission 的 groupKey 动态映射），
 * super_admin 直通语义与 permissionProcedure / settings-permission 对齐。
 */

const requireRulesPermission = (
  user: { permissions?: string[]; roles?: Array<{ slug?: string } | null> | null } | undefined,
  action: 'read' | 'update',
): void => {
  const permission = `setting:rules:${action}`;
  const hasSuperAdminRole = user?.roles?.some((r) => r?.slug === 'super_admin') || false;
  if (hasSuperAdminRole || (user?.permissions ?? []).includes(permission)) return;
  throw new TRPCError({ code: 'FORBIDDEN', message: `Missing permission: ${permission}` });
};

export const preferenceQuestionsRouter = router({
  /** 回显当前配置（含禁用题；未配置返回 doc=null，前端可展示出厂默认） */
  get: protectedProcedure.query(({ ctx }) => {
    requireRulesPermission(ctx.user, 'read');
    return getPreferenceQuestionsService().getDoc();
  }),

  /** 整份保存（防脏 parse；成功后 SettingsService.reload 热生效） */
  save: protectedProcedure.input(PreferenceQuestionsDocSchema).mutation(async ({ ctx, input }) => {
    requireRulesPermission(ctx.user, 'update');
    await getPreferenceQuestionsService().saveDoc(input);
    return { saved: true };
  }),
});

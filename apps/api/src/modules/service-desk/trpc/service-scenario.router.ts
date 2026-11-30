import { z } from 'zod';
import {
  SERVICE_SCENARIO_DEFAULTS,
  SERVICE_SCENARIO_KEYS,
  SERVICE_SCENARIO_SAMPLES,
  ServiceScenarioKeySchema,
  makeUpdateServiceScenarioSchema,
} from '@meiliclub/shared';
import { router, permissionProcedure } from '../../../trpc/trpc';
import {
  ErrorCodes,
  NotFoundBusinessException,
  ValidationException,
} from '../../../core/exceptions';

/**
 * 服务场景（ServiceScenario）管理端路由——「场景注册表」的展示与有限编辑。
 * 场景 key 白名单来自 shared，getMany 以 shared 定义为准补齐（库未 seed 也完整可见）；
 * update 只放行启停/偏移/窗口/文案模板（变量白名单校验在 schema 层），
 * key/触发方式不可改。模板渲染在派发时（落库快照），改动只影响未来提醒。
 */
export const serviceScenarioRouter = router({
  getMany: permissionProcedure('serviceScenario', 'read')
    .input(z.void().optional())
    .query(async ({ ctx }) => {
      let rows: Array<{
        id: string;
        key: string;
        name: string;
        triggerKind: string;
        eventType: string | null;
        offsetDays: number | null;
        windowDays: number | null;
        enabled: boolean;
        titleTemplate: string;
        bodyTemplate: string;
        internalNote: string | null;
        updatedAt: Date;
      }> = [];
      try {
        rows = await ctx.prisma.serviceScenario.findMany();
      } catch {
        // 场景表异常时仍返回 shared 默认（管理端可见性优先）
      }
      return SERVICE_SCENARIO_KEYS.map((key) => {
        const def = SERVICE_SCENARIO_DEFAULTS[key];
        const row = rows.find((r) => r.key === key);
        return {
          id: row?.id ?? '',
          key,
          name: row?.name ?? def.name,
          triggerKind: row?.triggerKind ?? def.triggerKind,
          eventType: row?.eventType ?? def.eventType,
          offsetDays: row?.offsetDays ?? def.offsetDays,
          windowDays: row?.windowDays ?? def.windowDays,
          enabled: row?.enabled ?? true,
          titleTemplate: row?.titleTemplate ?? def.titleTemplate,
          bodyTemplate: row?.bodyTemplate ?? def.bodyTemplate,
          internalNote: row?.internalNote ?? def.internalNote,
          vars: def.vars,
          sampleVars: SERVICE_SCENARIO_SAMPLES[key],
          updatedAt: (row?.updatedAt ?? new Date(0)).toISOString(),
        };
      });
    }),

  update: permissionProcedure('serviceScenario', 'update')
    .input(z.object({ key: ServiceScenarioKeySchema, data: z.unknown() }))
    .mutation(async ({ ctx, input }) => {
      const parsed = makeUpdateServiceScenarioSchema(input.key).safeParse(input.data);
      if (!parsed.success) {
        throw new ValidationException(
          parsed.error.issues.map((i) => `${i.path.join('.') || 'data'}: ${i.message}`).join('；'),
        );
      }
      const row = await ctx.prisma.serviceScenario.findUnique({ where: { key: input.key } });
      if (!row) {
        throw new NotFoundBusinessException('ServiceScenario', input.key, ErrorCodes.NOT_FOUND);
      }
      return ctx.prisma.serviceScenario.update({
        where: { key: input.key },
        data: { ...parsed.data, updatedById: ctx.user?.id ?? null },
      });
    }),
});

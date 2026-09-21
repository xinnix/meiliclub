import {
  GetSettingGroupInputSchema,
  SaveSettingGroupSchema,
  SETTING_GROUPS,
} from '@opencode/shared';
import { router, permissionProcedure, getSettingsService } from '../../../trpc/trpc';

/**
 * 平台参数配置 router。
 *
 * getGroup 返回目录 + 脱敏视图（敏感值永不回传明文）；
 * saveGroup 的 isSecret 字段传空串/null = 留空不修改。
 */
export const settingsRouter = router({
  groups: permissionProcedure('setting', 'read').query(() =>
    SETTING_GROUPS.map(({ key, label, description, guideLabel, guideUrl }) => ({
      key,
      label,
      description,
      guideLabel,
      guideUrl,
      fieldKeys: SETTING_GROUPS.find((g) => g.key === key)!.fields.map((f) => f.key),
    })),
  ),

  getGroup: permissionProcedure('setting', 'read')
    .input(GetSettingGroupInputSchema)
    .query(({ input }) => {
      return {
        group: input.group,
        fields: getSettingsService().getGroupView(input.group),
      };
    }),

  saveGroup: permissionProcedure('setting', 'update')
    .input(SaveSettingGroupSchema)
    .mutation(async ({ input }) => {
      await getSettingsService().setMany(input.group, input.values);
      return {
        success: true,
        fields: getSettingsService().getGroupView(input.group),
      };
    }),
});

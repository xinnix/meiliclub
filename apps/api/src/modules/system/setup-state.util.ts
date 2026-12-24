import {
  SETUP_WIZARD_STATE_KEY,
  parseSetupWizardState,
  type SetupWizardState,
} from '@meiliclub/shared';

/** setup 模块依赖的最小 SettingsService 形状（便于单测替身） */
export interface SetupSettingsLike {
  get(key: string): string | undefined;
  getVersion(): number;
  reload(): Promise<void>;
}

/**
 * 读取初始化引导 UX 状态（SystemSetting 单条 JSON key）。
 * 业务完成态不在这里——由 setup-status.util 实时派生。
 */
export function readSetupState(settings: Pick<SetupSettingsLike, 'get'>): SetupWizardState {
  return parseSetupWizardState(settings.get(SETUP_WIZARD_STATE_KEY) ?? null);
}

/**
 * 写入初始化引导 UX 状态。
 * SETUP_WIZARD_STATE 不在 SETTING_GROUPS 目录中，setMany 白名单会静默丢弃，因此直接写 Prisma；
 * 写完必须 reload SettingsService 缓存，否则后续同请求链读到旧值（且 version 不递增）。
 */
export async function writeSetupState(
  prisma: {
    systemSetting: {
      upsert(args: unknown): Promise<unknown>;
    };
  },
  settings: Pick<SetupSettingsLike, 'reload'>,
  state: SetupWizardState,
): Promise<void> {
  const value = JSON.stringify(state);
  await prisma.systemSetting.upsert({
    where: { key: SETUP_WIZARD_STATE_KEY },
    update: { value, group: 'base', isSecret: false },
    create: { key: SETUP_WIZARD_STATE_KEY, value, group: 'base', isSecret: false },
  });
  await settings.reload();
}

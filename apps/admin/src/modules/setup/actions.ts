import type { LooseValue } from '../../types/api';

export interface SetupSyncActionResult {
  ok: boolean;
  message: string;
}

export interface SetupSyncAction {
  key: string;
  label: string;
  description: string;
  /** 所需权限（超管始终允许；页内按钮按权限裁剪） */
  permission: string;
  run: (trpc: LooseValue) => Promise<SetupSyncActionResult>;
}

const outcomeFromDictSync = (res: unknown): SetupSyncActionResult => {
  const o = (res ?? {}) as {
    skippedReason?: string;
    upserts?: number;
    deactivated?: number;
    truncated?: boolean;
  };
  if (o.skippedReason) return { ok: false, message: `未同步：${o.skippedReason}` };
  return {
    ok: true,
    message: `同步完成：更新 ${o.upserts ?? 0} 条，下线 ${o.deactivated ?? 0} 条${
      o.truncated ? '（分页截断，未拉完）' : ''
    }`,
  };
};

const summarizeObject = (res: unknown): string => {
  if (res === null || res === undefined) return '完成';
  if (typeof res === 'string') return res;
  if (typeof res === 'object') {
    const entries = Object.entries(res as Record<string, unknown>).filter(
      ([, v]) => typeof v === 'number' || typeof v === 'boolean',
    );
    if (entries.length > 0) {
      return entries
        .slice(0, 8)
        .map(([k, v]) => `${k}=${String(v)}`)
        .join('、');
    }
  }
  return '完成';
};

/**
 * 步骤内可一键触发的同步/配对动作（均为幂等或可重复执行的既有 Mutation）。
 * 权限与各 mutation 的 permissionProcedure 对齐；缺权限时按钮禁用并提示。
 */
export const STEP_SYNC_ACTIONS: Record<string, SetupSyncAction[]> = {
  'org.dealers': [
    {
      key: 'sync-dealers',
      label: '同步中台 dealers → 经销商/门店（全量）',
      description:
        '调用 itemcode.triggerSync(dictType=dealers, mode=full)，把中台经销商与门店落到本地 Dealer/Store。',
      permission: 'itemcode:update',
      run: async (trpc) =>
        outcomeFromDictSync(
          await trpc.itemcode.triggerSync.mutate({ dictType: 'dealers', mode: 'full' }),
        ),
    },
  ],
  'org.wecom_org': [
    {
      key: 'sync-wecom-org',
      label: '同步企微组织与员工',
      description: '调用 employee.syncFromWecom()，拉取企微部门与成员到 WecomDepartment/Employee。',
      permission: 'employee:create',
      run: async (trpc) => ({
        ok: true,
        message: `同步完成：${summarizeObject(await trpc.employee.syncFromWecom.mutate())}`,
      }),
    },
  ],
  'org.phones': [
    {
      key: 'sync-employee-phones',
      label: '同步企微手机号',
      description:
        '调用 channel.syncEmployeePhones()，回填 Employee.phone（美容师配对的钥匙）；仅 2022-06-20 之前创建的自建应用会返回手机号，拿不到时请到「渠道组织 → 美容师配对」使用「维护员工手机号」手工填写。',
      permission: 'channel:update',
      run: async (trpc) => ({
        ok: true,
        message: `同步完成：${summarizeObject(await trpc.channel.syncEmployeePhones.mutate())}`,
      }),
    },
  ],
  'org.experts': [
    {
      key: 'sync-experts',
      label: '同步中台 experts → 美容师（全量）',
      description:
        '调用 itemcode.triggerSync(dictType=experts, mode=full)，把中台专家落到 StoreStaff。',
      permission: 'itemcode:update',
      run: async (trpc) =>
        outcomeFromDictSync(
          await trpc.itemcode.triggerSync.mutate({ dictType: 'experts', mode: 'full' }),
        ),
    },
  ],
  'org.person_map': [
    {
      key: 'reconcile-person-master',
      label: '人员主映射对账（person_map）',
      description:
        '调用 itemcode.reconcilePersonMaster()，用 mono 人员主档主键 personExtId 只补空不覆盖地回填 StoreStaff / StaffAccount / Employee；多命中/无命中/冲突进人工清单。需凭据已勾选 query:person_map scope。',
      permission: 'itemcode:update',
      run: async (trpc) => {
        const res = (await trpc.itemcode.reconcilePersonMaster.mutate()) as {
          skippedReason?: string;
          scanned?: number;
          filled?: number;
          manual?: unknown[];
        };
        if (res?.skippedReason) return { ok: false, message: `未对账：${res.skippedReason}` };
        return {
          ok: true,
          message: `对账完成：扫描 ${res?.scanned ?? 0}，补空 ${res?.filled ?? 0}，人工清单 ${
            res?.manual?.length ?? 0
          } 条`,
        };
      },
    },
  ],
  'org.pairing': [
    {
      key: 'auto-pair',
      label: '自动配对美容师 ↔ 企微员工',
      description: '调用 channel.autoPair()，按手机号/姓名自动配对；未配对的到业务页人工指认。',
      permission: 'channel:update',
      run: async (trpc) => ({
        ok: true,
        message: `自动配对完成：${summarizeObject(await trpc.channel.autoPair.mutate())}`,
      }),
    },
  ],
  'org.store_livecode': [
    {
      key: 'batch-store-livecode',
      label: '批量生成门店活码',
      description:
        '调用 liveCode.batchExecuteForStores()，为已映射且有员工的门店批量生成门店活码（已绑定门店自动跳过）。',
      permission: 'livecode:create',
      run: async (trpc) => ({
        ok: true,
        message: `批量生成完成：${summarizeObject(
          await trpc.liveCode.batchExecuteForStores.mutate({}),
        )}`,
      }),
    },
  ],
};

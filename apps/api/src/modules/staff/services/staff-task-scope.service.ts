import { Injectable } from '@nestjs/common';
import { Prisma } from '@meiliclub/database';
import type { StaffIdentity } from '../staff.tokens';

/**
 * 员工端任务范围解析（拆分方案 §3.3 / §4.2；口径照 StaffSessionService 的 tier）。
 *
 * - HQ：全部品牌下的任务和顾客 → 不加范围条件；
 * - DEALER：本级加全部下级 → dealerExternalId 命中本级，或 dealerPath 链包含本级；
 * - STORE/SELF：本店本人 → 本店（storeId / dealerExternalId / dealerPath）
 *   且只派给本人（staffAccountId / beauticianExternalId）或无主本店任务。
 *
 * 纯函数 buildStaffTaskScopeWhere 单测覆盖四种 tier（范围过滤 spec）。
 * 恒带 surface=STAFFAPP：存量企微侧栏任务不出现在员工端（陷阱 1 零破坏）。
 */
export function buildStaffTaskScopeWhere(staff: StaffIdentity): Prisma.CopilotTaskWhereInput {
  const base: Prisma.CopilotTaskWhereInput = { surface: 'STAFFAPP' };
  if (staff.scope === 'HQ') return base;

  if (staff.scope === 'DEALER') {
    return {
      ...base,
      OR: [
        { dealerExternalId: staff.dealerId },
        { dealerPath: { array_contains: [staff.dealerId] } },
      ],
    };
  }

  // STORE / SELF：本店本人
  // 范围键取会话里的 dealerExternalId / dealerPath（票 org.dealerId/path，不由客户端传）；
  // storeId 为商城内部 id，无法与中台 dealerId 直接比较，故不进范围条件。
  return {
    ...base,
    OR: [
      { staffAccountId: staff.accountId },
      { beauticianExternalId: staff.staffExtId },
      {
        AND: [
          {
            OR: [
              { dealerExternalId: staff.dealerId },
              { dealerPath: { array_contains: [staff.dealerId] } },
            ],
          },
          { staffAccountId: null, beauticianExternalId: null },
        ],
      },
    ],
  };
}

/** 合并额外筛选（status 等），保持范围条件不被覆盖 */
export function withStaffTaskScope(
  staff: StaffIdentity,
  extra: Prisma.CopilotTaskWhereInput = {},
): Prisma.CopilotTaskWhereInput {
  return { AND: [buildStaffTaskScopeWhere(staff), extra] };
}

@Injectable()
export class StaffTaskScopeService {
  build(staff: StaffIdentity): Prisma.CopilotTaskWhereInput {
    return buildStaffTaskScopeWhere(staff);
  }

  with(
    staff: StaffIdentity,
    extra: Prisma.CopilotTaskWhereInput = {},
  ): Prisma.CopilotTaskWhereInput {
    return withStaffTaskScope(staff, extra);
  }
}

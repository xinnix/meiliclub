import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@meiliclub/database';
import { PrismaService } from '../../../prisma/prisma.service';
import { StaffTaskScopeService } from './staff-task-scope.service';
import type { StaffIdentity } from '../staff.tokens';

/**
 * 「我的顾客」范围解析（M3-C，拍点 3：绑定 ∪ 企微客户归属，并集去重）。
 *
 * 两维度（拆分方案 §4.1 / 方案 §四）：
 * ① 渠道绑定 ChannelBinding（唯一 ACTIVE）——
 *    SELF：绑定本人（storeStaffId = 我的门店员工身份）；
 *    STORE：绑定本店（storeId = 我的美容师缓存行归属门店）；
 *    DEALER：绑定店 ∈ 辖区（dealerExternalId ∈ 本级+下级子树）；
 *    HQ：全量（不加范围条件）。
 *    「我的门店员工身份」桥接：会话 identities[type=expert].extId = StoreStaff.externalId
 *    （一物一码 user_expert.id），不造第二套；配对关系读 StoreStaff.employeeId
 *    （ChannelPairingService 手机号自动配对/admin 指认的产物）。
 * ② 企微客户归属——会话手机号（StaffAccount.phone，只落库配对用）→ Employee.phone
 *    唯一命中（同号多员工=歧义不猜，fail-closed）∪ StoreStaff.employeeId 已配对行 →
 *    Contact.ownerEmployeeId ∈ 该 Employee 集 → 归并出 userId 集合。
 *
 * 无绑定且无归属的顾客仅在任务挂靠时可只读（assertDetailAccess 放行、列表不含）。
 * 手机号永不进模型上下文（红线 1）——本服务只在服务端使用会话/库内手机号。
 */

/** 范围解析结果：userIds=null = 全量（HQ）；数组 = 可见顾客白名单（空数组 = 一无可看） */
export interface StaffCustomerScope {
  userIds: string[] | null;
}

/** 「我的门店员工身份」（StoreStaff 缓存行子集，测试可直构） */
interface MyStoreStaff {
  id: string;
  storeId: string | null;
  employeeId: string | null;
}

/**
 * 纯函数：会话身份 + 已解析的门店员工身份 + 辖区子树 → 绑定维度 WHERE 条件。
 * 单测覆盖四档 tier（范围矩阵 spec）；企微归属维度需查库，由 service 层合并。
 */
export function buildBindingScopeWhere(
  staff: StaffIdentity,
  myStore: MyStoreStaff | null,
  dealerSubtreeIds: number[] | null,
): Prisma.ChannelBindingWhereInput {
  if (staff.scope === 'HQ') return { status: 'ACTIVE' };
  if (staff.scope === 'DEALER') {
    return {
      status: 'ACTIVE',
      dealerExternalId: dealerSubtreeIds ? { in: dealerSubtreeIds } : { in: [staff.dealerId] },
    };
  }
  // STORE / SELF：绑定本人 ∪ 绑定本店（无门店缓存行时只剩绑定本人，fail-closed）
  return {
    status: 'ACTIVE',
    OR: [
      ...(myStore ? [{ storeStaffId: myStore.id }] : []),
      ...(myStore?.storeId ? [{ storeId: myStore.storeId }] : []),
    ],
  };
}

/**经销商辖区子树展开（本级+下级；全量 dealer 内存展开，规模数百——mono dealerSubtree 同款） */
export function expandDealerSubtree(
  all: Array<{ externalId: number; parentExternalId: number | null }>,
  rootId: number,
): number[] {
  const children = new Map<number, number[]>();
  for (const d of all) {
    if (d.parentExternalId == null) continue;
    const list = children.get(d.parentExternalId) ?? [];
    list.push(d.externalId);
    children.set(d.parentExternalId, list);
  }
  const ids: number[] = [];
  const stack = [rootId];
  const guard = 10_000;
  while (stack.length > 0 && ids.length < guard) {
    const cur = stack.pop() as number;
    ids.push(cur);
    for (const c of children.get(cur) ?? []) stack.push(c);
  }
  return ids;
}

@Injectable()
export class StaffCustomerScopeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly taskScope: StaffTaskScopeService,
  ) {}

  /**
   * 列表/搜索范围：绑定 ∪ 企微客户归属并集去重（HQ 全量）。
   * 每次列表调用两三个轻查询（绑定行/联系人归属按需），规模与门店顾客数同阶。
   */
  async resolveListScope(staff: StaffIdentity): Promise<StaffCustomerScope> {
    if (staff.scope === 'HQ') return { userIds: null };

    const [account, myStore, subtreeIds] = await this.resolveSessionContext(staff);

    // 维度①渠道绑定
    const bindings = await this.prisma.channelBinding.findMany({
      where: buildBindingScopeWhere(staff, myStore, subtreeIds),
      select: { userId: true },
    });

    // 维度②企微客户归属：配对 Employee 集 → 名下 Contact → userId
    const employeeIds = await this.resolveEmployeeIds(account, myStore);
    const owned = employeeIds.length
      ? await this.prisma.contact.findMany({
          where: { ownerEmployeeId: { in: employeeIds }, userId: { not: null } },
          select: { userId: true },
        })
      : [];

    const userIds = new Set<string>();
    for (const b of bindings) userIds.add(b.userId);
    for (const c of owned) if (c.userId) userIds.add(c.userId);
    return { userIds: [...userIds] };
  }

  /**
   * 详情放行判定：列表范围命中 ∪ 任务挂靠可读（无绑定无归属但有我的范围内任务）。
   * 不命中抛 404（不泄露存在性，总纲 M2「越权拒答」）。
   */
  async assertDetailAccess(staff: StaffIdentity, userId: string): Promise<void> {
    const scope = await this.resolveListScope(staff);
    if (scope.userIds === null || scope.userIds.includes(userId)) return;
    // 任务挂靠只读兜底：该顾客挂在我的 STAFFAPP 范围任务上即可读
    const attached = await this.prisma.copilotTask.findFirst({
      where: { AND: [this.taskScope.build(staff), { userId }] },
      select: { id: true },
    });
    if (!attached) {
      throw new NotFoundException('顾客不存在');
    }
  }

  /** 会话上下文一次解析：影子行 + 我的门店员工身份 + DEALER 辖区子树 */
  private async resolveSessionContext(
    staff: StaffIdentity,
  ): Promise<[StaffShadowLike | null, MyStoreStaff | null, number[] | null]> {
    const account = await this.prisma.staffAccount.findUnique({
      where: { id: staff.accountId },
      select: { phone: true, identities: true },
    });
    const myStore = await this.resolveMyStoreStaff(account);
    const subtreeIds =
      staff.scope === 'DEALER'
        ? await this.prisma.dealer
            .findMany({
              select: { externalId: true, parentExternalId: true },
            })
            .then((all) => expandDealerSubtree(all, staff.dealerId))
            .catch(() => null)
        : null;
    return [account, myStore, subtreeIds];
  }

  /**
   * 「我的门店员工身份」：会话 identities[type=expert].extId → StoreStaff.externalId。
   * 多 expert 身份取第一个（一物一码一员工一美容师身份；脏数据容错取首个）。
   */
  private async resolveMyStoreStaff(account: StaffShadowLike | null): Promise<MyStoreStaff | null> {
    const identities = Array.isArray(account?.identities) ? (account!.identities as unknown) : [];
    const expert = (identities as Array<{ type?: string; extId?: number }>).find(
      (i) => i?.type === 'expert' && typeof i.extId === 'number',
    );
    if (!expert?.extId) return null;
    return this.prisma.storeStaff
      .findUnique({
        where: { externalId: expert.extId },
        select: { id: true, storeId: true, employeeId: true },
      })
      .catch(() => null);
  }

  /**
   * 归属 Employee 集：已配对 StoreStaff.employeeId ∪ 手机号唯一命中 Employee。
   * 手机号歧义（同号多员工）不猜——fail-closed，宁少看不串客（ChannelPairingService 同口径）。
   */
  private async resolveEmployeeIds(
    account: StaffShadowLike | null,
    myStore: MyStoreStaff | null,
  ): Promise<string[]> {
    const ids = new Set<string>();
    if (myStore?.employeeId) ids.add(myStore.employeeId);
    const phone = account?.phone ?? null;
    if (phone) {
      const hit = await this.prisma.employee
        .findMany({ where: { phone, isActive: true }, select: { id: true } })
        .catch(() => []);
      if (hit.length === 1) ids.add(hit[0].id);
    }
    return [...ids];
  }
}

/** 影子行查询子集（本服务只读 phone/identities） */
interface StaffShadowLike {
  phone: string | null;
  identities: Prisma.JsonValue;
}

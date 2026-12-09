import { createParamDecorator, ExecutionContext } from '@nestjs/common';

/**
 * staff 模块注入 token。
 *
 * STAFF_TOOL_REGISTRY：员工端专用工具注册表实例（ToolRegistryService 新实例），
 * 与 agent-runtime 的 admin 注册表物理隔离——注入 admin 实例会把 admin 工具
 * 全量暴露进员工场景（白名单只是执行期双保险，规格派生仍会全量），故独立实例。
 */
export const STAFF_TOOL_REGISTRY: symbol = Symbol('STAFF_TOOL_REGISTRY');

/** 业务身份标识（票 identities[].type / 影子记录 staff_accounts.identities 同源） */
export type StaffBusinessIdentity = 'guide' | 'expert';

/**
 * Staff 会话身份（StaffJwtGuard 验签通过后挂到 request.staff）。
 * staffExtId = 一物一码 staff_staff.id（工具回查中台的 staffUserId 就用它）。
 * identities = 业务身份（美导/美容师），影子记录带出；P1 形态推导用它（scope×identities）。
 */
export interface StaffIdentity {
  accountId: string;
  staffExtId: number;
  scope: 'HQ' | 'DEALER' | 'STORE' | 'SELF';
  dealerId: number;
  name: string;
  identities: StaffBusinessIdentity[];
}

/**
 * 归一票/影子记录里的 identities（存库形状 [{type:'guide'|'expert',extId}]）为
 * 去重后的类型数组（如 ['guide']）。脏数据/缺失一律收敛为安全空数组，
 * 不抛错——身份缺失走「未知形态」兜底，不能挡登录。
 */
export function normalizeStaffIdentities(v: unknown): StaffBusinessIdentity[] {
  if (!Array.isArray(v)) return [];
  const out = new Set<StaffBusinessIdentity>();
  for (const item of v) {
    const type = typeof item === 'string' ? item : (item as { type?: unknown })?.type;
    if (type === 'guide' || type === 'expert') out.add(type);
  }
  return [...out];
}

/** @Staff() 参数装饰器：取守卫挂载的员工会话身份 */
export const Staff = createParamDecorator(
  (data: keyof StaffIdentity | undefined, ctx: ExecutionContext) => {
    const request = ctx.switchToHttp().getRequest();
    const staff: StaffIdentity | undefined = request.staff;
    return data ? staff?.[data] : staff;
  },
);

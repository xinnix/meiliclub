import { createParamDecorator, ExecutionContext } from '@nestjs/common';

/**
 * staff 模块注入 token。
 *
 * STAFF_TOOL_REGISTRY：员工端专用工具注册表实例（ToolRegistryService 新实例），
 * 与 agent-runtime 的 admin 注册表物理隔离——注入 admin 实例会把 admin 工具
 * 全量暴露进员工场景（白名单只是执行期双保险，规格派生仍会全量），故独立实例。
 */
export const STAFF_TOOL_REGISTRY: symbol = Symbol('STAFF_TOOL_REGISTRY');

/**
 * Staff 会话身份（StaffJwtGuard 验签通过后挂到 request.staff）。
 * staffExtId = 一物一码 staff_staff.id（工具回查中台的 staffUserId 就用它）。
 */
export interface StaffIdentity {
  accountId: string;
  staffExtId: number;
  scope: 'HQ' | 'DEALER' | 'STORE' | 'SELF';
  dealerId: number;
  name: string;
}

/** @Staff() 参数装饰器：取守卫挂载的员工会话身份 */
export const Staff = createParamDecorator(
  (data: keyof StaffIdentity | undefined, ctx: ExecutionContext) => {
    const request = ctx.switchToHttp().getRequest();
    const staff: StaffIdentity | undefined = request.staff;
    return data ? staff?.[data] : staff;
  },
);

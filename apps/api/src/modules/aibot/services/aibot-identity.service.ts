import { Injectable, Logger } from '@nestjs/common';
import type { User } from '@meiliclub/shared';
import { ADMIN_AGENT_CHAT_PERMISSION } from '../aibot.constants';
import { PrismaService } from '../../../prisma/prisma.service';
import { hasPermission, hasSuperAdminRole } from '../../../shared/permissions';

/** 机器人身份解析结果（失败时携带面向用户的话术） */
export interface AibotIdentityResult {
  ok: boolean;
  /** ok=true 时存在 */
  admin?: { id: string; wecomUserid: string; displayName: string };
  /** ok=false 时存在 */
  reason?: 'unbound' | 'disabled' | 'forbidden';
  /** ok=false 时的用户可见提示 */
  message?: string;
}

/**
 * 企微成员 → Admin 身份映射（经营洞察机器人的权限闸门）。
 *
 * 为什么必须做：boss_insight 的工具集查的是**全店数据**（销售概览/排行/客户画像），
 * 无 per-user 数据隔离。若不做身份校验，任何能向机器人发消息的企微成员都能看全店经营数据。
 * 因此：Admin.wecomUserid 绑定 = 白名单，再叠加 RBAC（agentchat:read）双重闸门。
 *
 * 加密 userid 场景：若机器人非企业超管创建，from.userid 为加密 open_userid，
 * 此时无明文可比对 → 统一按「未绑定」处理并提示用超管创建（见 ROADMAP 记录）。
 */
@Injectable()
export class AibotIdentityService {
  private readonly logger = new Logger(AibotIdentityService.name);

  constructor(private readonly prisma: PrismaService) {}

  async resolve(wecomUserid: string): Promise<AibotIdentityResult> {
    const trimmed = wecomUserid?.trim();
    if (!trimmed) {
      return { ok: false, reason: 'unbound', message: UNBOUND_MESSAGE };
    }

    const admin = await this.prisma.admin
      .findUnique({
        where: { wecomUserid: trimmed },
        include: {
          roles: {
            include: {
              role: {
                include: {
                  permissions: { include: { permission: true } },
                },
              },
            },
          },
        },
      })
      .catch((err) => {
        this.logger.warn(`身份查询失败: ${(err as Error).message}`);
        return null;
      });

    if (!admin || admin.deletedAt) {
      this.logger.log(`[identity] 未绑定企微成员: ${trimmed}`);
      return { ok: false, reason: 'unbound', message: UNBOUND_MESSAGE };
    }

    if (!admin.isActive) {
      return {
        ok: false,
        reason: 'disabled',
        message: '您的后台账号已被停用，请联系管理员。',
      };
    }

    const user = this.toPermissionUser(admin);
    if (!hasPermission(user, ADMIN_AGENT_CHAT_PERMISSION)) {
      this.logger.warn(
        `[identity] 权限不足: wecom=${trimmed} admin=${admin.id} 缺 ${ADMIN_AGENT_CHAT_PERMISSION}`,
      );
      return {
        ok: false,
        reason: 'forbidden',
        message: '您的后台账号没有「经营洞察助手」权限，请联系管理员分配。',
      };
    }

    const displayName =
      [admin.firstName, admin.lastName].filter(Boolean).join('') || admin.username;

    return {
      ok: true,
      admin: { id: admin.id, wecomUserid: trimmed, displayName },
    };
  }

  /** 形状对齐 JwtStrategy.validate 的返回值（复用同一套 hasPermission/hasSuperAdminRole） */
  private toPermissionUser(admin: {
    roles: Array<{
      role: {
        slug: string;
        permissions: Array<{ permission: { resource: string; action: string } }>;
      };
    }>;
  }): User {
    const roles = admin.roles.map((ar) => ar.role);
    const permissions = roles.flatMap((role) =>
      (role.permissions ?? []).map((rp) => `${rp.permission.resource}:${rp.permission.action}`),
    );
    return { roles, permissions } as unknown as User;
  }
}

const UNBOUND_MESSAGE = [
  '你还不能在这里查经营数据。',
  '',
  '请让管理员在后台「管理员」页把你的**企微 userid** 绑定到账号，',
  '并确保账号拥有「经营洞察助手」权限。',
].join('\n');

export const AIBOT_UNBOUND_MESSAGE = UNBOUND_MESSAGE;
export { hasSuperAdminRole };

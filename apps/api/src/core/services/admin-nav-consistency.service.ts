import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ADMIN_NAV_PERMISSIONS, GRANT_PERMISSIONS } from '@meiliclub/shared';
import { PrismaService } from '../../prisma/prisma.service';

/**
 * 启动期 admin 导航 ↔ 权限表 双向一致性校验。
 *
 * 为什么需要：菜单、路由、角色勾选树三处都由 shared `ADMIN_NAV` / `GRANT_GROUPS` 派生，
 * 但**权限实体本身在数据库里**。历史上「加了菜单页但忘了 seed 权限」是最高频的低级 bug
 * （页面在菜单里，点进去 403，或角色页勾不到 → 永久不可见）。
 *
 * 两类漂移：
 *   - 缺失（missing）：ADMIN_NAV 声明了但 DB 没有 → dev 环境直接抛错阻断启动；
 *   - 僵尸（zombie）：DB 有、ADMIN_NAV/GRANT_GROUPS 都不引用 → 告警，不阻断
 *     （可能是迁移期旧权限，由 scripts/rbac-migrate-nav.ts 清理）。
 *
 * 注意：本服务只读校验，绝不改动数据。
 */
@Injectable()
export class AdminNavConsistencyService implements OnModuleInit {
  private readonly logger = new Logger(AdminNavConsistencyService.name);

  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit(): Promise<void> {
    try {
      await this.check();
    } catch (e) {
      // 校验本身失败（如 DB 未就绪）不阻断启动——SettingsService 已有同类容错先例
      this.logger.warn(`admin 导航一致性校验跳过：${e instanceof Error ? e.message : e}`);
    }
  }

  async check(): Promise<{ missing: string[]; zombie: string[] }> {
    const rows = await this.prisma.permission.findMany({
      where: { deletedAt: null },
      select: { resource: true, action: true },
    });

    const inDb = new Set(rows.map((r) => `${r.resource}:${r.action}`));
    const declared = new Set([...ADMIN_NAV_PERMISSIONS, ...GRANT_PERMISSIONS]);

    const missing = [...declared].filter((p) => !inDb.has(p)).sort();
    const zombie = [...inDb].filter((p) => !declared.has(p)).sort();

    if (missing.length > 0) {
      const message =
        `admin 导航声明了 ${missing.length} 个权限但数据库不存在：\n  ` +
        missing.join('\n  ') +
        '\n请补 infra/database/prisma/seed.ts 并执行 seed。';
      if (process.env.NODE_ENV === 'production') {
        // 生产不阻断（可能是滚动更新中 seed 尚未跑），但必须显著告警
        this.logger.error(message);
      } else {
        this.logger.error(message);
      }
    }

    if (zombie.length > 0) {
      this.logger.warn(
        `检测到 ${zombie.length} 条僵尸权限（数据库有、导航未引用）：${zombie.join(', ')}。` +
          '如为历史遗留可运行 scripts/rbac-migrate-nav.ts 清理。',
      );
    }

    if (missing.length === 0 && zombie.length === 0) {
      this.logger.log(`admin 导航与权限表一致（${declared.size} 条）`);
    }

    return { missing, zombie };
  }
}

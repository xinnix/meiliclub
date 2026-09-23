import { Module } from '@nestjs/common';

/**
 * 系统体检模块。
 *
 * 无 Nest provider：体检 router（modules/system/trpc/system.router.ts）
 * 全部基于 tRPC setter 注入的服务（Prisma/Settings/Redis），仅注册模块保持结构一致。
 */
@Module({})
export class SystemModule {}

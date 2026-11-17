import { Module } from '@nestjs/common';
import { TagDefService } from './services/tag-def.service';

/**
 * 客户标签词表域（TagDef，受控运营轴字典层）。
 * 不依赖任何业务模块（Prisma 全局）——被 CustomerProfileModule（画像词表注入/过滤/建议落库）、
 * CustomerModule（分群编译枚举注入）与 wecom contact-tag router（手动打标自动注册）共用，
 * 避免循环依赖（仿 ContactMemoryModule）。tRPC 标准 CRUD 走 createCrudRouter（ctx.prisma 直连）。
 */
@Module({
  providers: [TagDefService],
  exports: [TagDefService],
})
export class TagDefModule {}

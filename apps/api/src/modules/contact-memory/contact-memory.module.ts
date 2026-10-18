import { Module } from '@nestjs/common';
import { ContactMemoryService } from './services/contact-memory.service';

/**
 * 客户结构化记忆域（ContactMemory，vision §8）。
 * 不依赖任何业务模块（Prisma 全局）——被 CustomerProfileModule（运行产出合并）、
 * WechatKfModule（KF prompt 注入 + tRPC）与 SidebarModule（记忆卡 REST）共用，避免循环依赖。
 */
@Module({
  providers: [ContactMemoryService],
  exports: [ContactMemoryService],
})
export class ContactMemoryModule {}

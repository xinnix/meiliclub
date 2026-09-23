import { Module } from '@nestjs/common';
import { EmbeddingService } from './services/embedding.service';
import { KnowledgeService } from './services/knowledge.service';

/**
 * 知识库模块（M3）：Embedding 多 provider 客户端 + 内存检索服务。
 *
 * Prisma/Settings 为全局模块；sidebar / wechat-kf 模块 imports 本模块
 * 以在生成链路注入知识参考资料。
 */
@Module({
  providers: [EmbeddingService, KnowledgeService],
  exports: [EmbeddingService, KnowledgeService],
})
export class KnowledgeModule {}

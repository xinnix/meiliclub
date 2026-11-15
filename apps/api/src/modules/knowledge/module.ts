import { Module } from '@nestjs/common';
import { EmbeddingService } from './services/embedding.service';
import { KnowledgeService } from './services/knowledge.service';
import { DocParseService } from './services/doc-parse.service';
import { DocExtractService } from './services/doc-extract.service';
import { KnowledgeDocService } from './services/knowledge-doc.service';
import { AgentResolverService } from '../../shared/services/agent-resolver.service';
import { LlmClientService } from '../../shared/services/llm-client.service';
import { FileStorageService } from '../../shared/services/file-storage.service';
import { RedisService } from '../../shared/services/redis.service';

/**
 * 知识库模块（M3）：Embedding 多 provider 客户端 + 内存检索服务。
 *
 * Prisma/Settings/LlmTrace 为全局模块；sidebar / wechat-kf 模块 imports 本模块
 * 以在生成链路注入知识参考资料。
 *
 * F5.1 文档导入：DocParse（解析）/ DocExtract（提炼）/ KnowledgeDoc（状态机 + 唯一 @Cron
 * 声明处——带 Cron 的服务必须单一 Module 声明铁律）；AgentResolver/LlmClient/FileStorage/
 * Redis 按消费 module re-provide 惯例在此声明（LlmTrace @Global 保证多实例共享单例）。
 */
@Module({
  providers: [
    EmbeddingService,
    KnowledgeService,
    DocParseService,
    DocExtractService,
    KnowledgeDocService,
    AgentResolverService,
    LlmClientService,
    FileStorageService,
    RedisService,
  ],
  exports: [EmbeddingService, KnowledgeService],
})
export class KnowledgeModule {}

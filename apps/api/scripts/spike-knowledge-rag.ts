/**
 * M3 知识库 RAG 端到端 spike：
 * 幂等造 3 条演示知识节点 → 检索 → 打印命中与 prompt 注入段。
 * 当前环境未配 EMBEDDING_* → 走纯关键词模式；配置后重复运行验证双轨。
 *
 * 运行：pnpm --filter @meiliclub/api exec tsx scripts/spike-knowledge-rag.ts
 */
import { config } from 'dotenv';
import { Pool } from 'pg';

config({ path: '../../.env' });

import { PrismaClient } from '@meiliclub/database';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaService } from '../src/prisma/prisma.service';
import { ConfigService } from '@nestjs/config';
import { SettingsService } from '../src/modules/settings/settings.service';
import { EmbeddingService } from '../src/modules/knowledge/services/embedding.service';
import { KnowledgeService } from '../src/modules/knowledge/services/knowledge.service';

const DEMO_NODES = [
  {
    slug: 'spike-return-policy',
    nodeType: 'POLICY',
    title: '七天无理由退换货规则',
    content:
      '自签收之日起 7 天内可申请退换货，商品需保持完好、包装齐全；食品类拆封后不支持无理由退货；质量问题来回运费由商家承担。',
    status: 'ACTIVE',
  },
  {
    slug: 'spike-cold-brew-entity',
    nodeType: 'ENTITY',
    title: '冷萃咖啡液 · 成分与适用人群',
    content:
      '配料为水和阿拉比卡咖啡豆，0 蔗糖 0 奶精；每份含咖啡因约 100mg，孕妇及对咖啡因敏感人群建议慎用；乳糖不耐人群可放心饮用。',
    status: 'ACTIVE',
  },
  {
    slug: 'spike-bundle-reco',
    nodeType: 'RECO',
    title: '咖啡液 × 手冲壶 搭配推荐',
    content: '购买冷萃咖啡液的顾客推荐搭配定量手冲壶（新手易上手），组合购买可享 95 折。',
    status: 'ACTIVE',
  },
];

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) }) as unknown as PrismaService;

  // 幂等造演示数据
  for (const n of DEMO_NODES) {
    await prisma.knowledgeNode.upsert({
      where: { id: n.slug },
      update: { content: n.content, status: n.status },
      create: {
        id: n.slug,
        nodeType: n.nodeType,
        title: n.title,
        content: n.content,
        status: n.status,
        sort: 0,
      },
    });
  }
  console.log(`✔ 演示知识节点就绪（${DEMO_NODES.length} 条）`);

  // 手动 DI 组装（仿 spike-sidebar-profile）
  const configService = new ConfigService();
  const settings = new SettingsService(prisma);
  await settings.onModuleInit();
  const embedding = new EmbeddingService(configService, settings);
  const knowledge = new KnowledgeService(prisma, embedding);

  console.log(
    `\nEmbedding 配置: ${embedding.isConfigured() ? `已配置 (${embedding.getModel()})，双轨模式` : '未配置，纯关键词模式'}`,
  );

  // 三组检索 query 覆盖三类节点
  const queries = ['能不能退货？拆封了还可以吗', '这个咖啡孕妇能喝吗', '买咖啡液有什么搭配推荐'];
  for (const q of queries) {
    const t0 = Date.now();
    const hits = await knowledge.retrieve(q);
    const ms = Date.now() - t0;
    console.log(`\n🔍 query: "${q}"  (${hits.length} 命中, ${ms}ms)`);
    for (const h of hits) {
      console.log(`   [${h.score.toFixed(3)}] ${h.title}`);
    }
    const section = knowledge.formatForPrompt(hits);
    if (section) {
      console.log('   ── 注入段预览 ──');
      console.log(
        section
          .split('\n')
          .slice(0, 4)
          .map((l) => `   │ ${l}`)
          .join('\n'),
      );
    }
  }

  await prisma.$disconnect();
  await pool.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

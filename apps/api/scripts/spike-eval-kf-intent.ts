/**
 * 评测：KF 意图分类 prompt 新旧对照（fix: 线上全偏 OFF_TOPIC）
 *
 * 背景：旧 prompt 唯一 JSON 示例值为 OFF_TOPIC + 枚举列表 OFF_TOPIC 列首（示例偏置），
 * 且 OFF_TOPIC 定义含「闲聊」、「查订单」类服务请求无标签归属——2026-10-10 线上
 * 「哈喽/你好/你能干什么/查询我的订单」四条全部误判 OFF_TOPIC 短路拒答。
 *
 * 做法：以生产同款解析链（AgentResolver.resolve('kf_intent') + 真实产品目录）渲染
 * 新旧两版 system prompt，对同一组用例各跑 EVAL_REPEATS 次真实 LLM 调用对照。
 * 旧 prompt 仅报告（反例证据）；新 prompt 是硬门禁——任一用例不符 → exitCode 1。
 *
 * 运行：pnpm --filter @meiliclub/api exec tsx scripts/spike-eval-kf-intent.ts
 * 可选：EVAL_REPEATS=3（默认 3）控制每用例重复次数
 */
import { config } from 'dotenv';
// .env 在仓库根，dotenv 默认不向上查找
config({ path: '../../.env' });
import { PrismaClient } from '@meiliclub/database';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { parseKfIntentResponse } from '@meiliclub/shared';
import { AgentResolverService } from '../src/shared/services/agent-resolver.service';
import { LlmClientService } from '../src/shared/services/llm-client.service';
import { KfIntentService } from '../src/modules/wechat-kf/services/kf-intent.service';
import { ProductService } from '../src/modules/product/services/product.service';

/** 用例：线上误判 4 条 + 服务请求/商品咨询/多轮 + SALES（断言 slug）+ AFTERSALE + 真噪音守门 */
const CASES: Array<{
  name: string;
  history: { role: 'user' | 'assistant'; content: string }[];
  expect: string;
  expectSlugInCatalog?: boolean;
}> = [
  { name: '线上误判·打招呼', history: [{ role: 'user', content: '哈喽' }], expect: 'CONSULT' },
  { name: '线上误判·问候', history: [{ role: 'user', content: '你好' }], expect: 'CONSULT' },
  {
    name: '线上误判·能力询问',
    history: [{ role: 'user', content: '你能干什么' }],
    expect: 'CONSULT',
  },
  {
    name: '线上误判·服务请求',
    history: [{ role: 'user', content: '查询我的订单' }],
    expect: 'CONSULT',
  },
  {
    name: '服务请求·积分',
    history: [{ role: 'user', content: '我的积分还有多少' }],
    expect: 'CONSULT',
  },
  { name: '店铺了解', history: [{ role: 'user', content: '你们店是干什么的' }], expect: 'CONSULT' },
  {
    name: '商品咨询',
    history: [{ role: 'user', content: '这款面霜敏感肌能用吗' }],
    expect: 'CONSULT',
  },
  {
    name: '多轮·咨询',
    history: [
      { role: 'user', content: '你好' },
      { role: 'assistant', content: '您好呀～请问有什么可以帮您？' },
      { role: 'user', content: '这两款有什么区别' },
    ],
    expect: 'CONSULT',
  },
  {
    name: '购买意向·询价',
    history: [{ role: 'user', content: '这个多少钱，怎么买？' }],
    expect: 'SALES',
    expectSlugInCatalog: true,
  },
  {
    name: '购买意向·求推荐',
    history: [{ role: 'user', content: '帮我推荐一款适合干皮的' }],
    expect: 'SALES',
    expectSlugInCatalog: true,
  },
  {
    name: '售后·物流',
    history: [{ role: 'user', content: '上周买的还没发货' }],
    expect: 'AFTERSALE',
  },
  { name: '售后·退换', history: [{ role: 'user', content: '我要退货' }], expect: 'AFTERSALE' },
  {
    name: '噪音·无关提问',
    history: [{ role: 'user', content: '今天天气怎么样' }],
    expect: 'OFF_TOPIC',
  },
  { name: '噪音·闲聊', history: [{ role: 'user', content: '给我讲个笑话' }], expect: 'OFF_TOPIC' },
  { name: '噪音·测试', history: [{ role: 'user', content: 'test' }], expect: 'OFF_TOPIC' },
];

/** 旧版 buildSystemPrompt 骨架（2026-10-10 修复前，逐字保留作反例对照） */
function buildOldPrompt(productsText: string, personaPrompt: string | undefined): string {
  let prompt = `你是微信客服的意图路由器。根据对话判断客户最新消息的意图，用于分发处理。

## 在售商品目录（仅 SALES 意图时从中选品）
${productsText}

## 意图定义
- SALES: 有购买意向（想买/询价/求推荐/要链接/怎么下单）。必须选出最匹配的一款，recommendedProductId 填其 slug。
- CONSULT: 围绕商品的咨询（功效、用法、区别、活动政策等）或与商品相关的其他问题。
- AFTERSALE: 已购订单的售后问题（退换货、物流、破损、发票、投诉）。
- OFF_TOPIC: 与本店业务完全无关的话题（闲聊、测试、无关提问）。
- UNKNOWN: 无法判断。

## 输出格式
只返回一个 JSON 对象，不要输出任何其他内容：
{ "intent": "OFF_TOPIC", "confidence": 0.85, "recommendedProductId": null }

字段说明：
- intent: 可选值 OFF_TOPIC, CONSULT, SALES, AFTERSALE, UNKNOWN
- confidence: 判断置信度（0-1）
- recommendedProductId: 仅 intent=SALES 时填目录中的 slug，其余一律 null`;

  if (personaPrompt?.trim()) {
    prompt += `\n\n## 业务补充说明（运营配置，用于校准意图边界）\n${personaPrompt.trim()}`;
  }
  return prompt;
}

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });

  // 业务配置在 DB 平台参数（system_settings），非 .env——预加载为同步 get 适配器
  // （同 SettingsService 的启动加载行为：prisma.systemSetting.findMany）
  const settingRows = await prisma.systemSetting.findMany();
  const settingMap = new Map(settingRows.map((r) => [r.key, r.value ?? undefined]));
  const settingsLike = { get: (key: string) => settingMap.get(key) } as any;

  // 生产同款解析链：AgentProfile(kf_intent) → LlmConfig → 全局平台参数
  const agentResolver = new AgentResolverService(prisma as any, settingsLike);
  const resolved = await agentResolver.resolve('kf_intent');
  if (!resolved.apiUrl || !resolved.apiKey) {
    throw new Error('LLM 连接缺失：全局 LLM_API_URL/LLM_API_KEY 未配置且场景未关联 LlmConfig');
  }
  const { apiUrl, apiKey, model, thinkingParam } = resolved;
  console.log(
    `[eval] model=${model}, temperature=${resolved.temperature ?? 0.1}, persona=${resolved.personaPrompt ? '有' : '无'}`,
  );

  // 真实在售目录渲染 productsText（与线上 classify 完全一致）
  const products = await prisma.product.findMany({
    where: { status: 'ACTIVE', deletedAt: null },
    orderBy: { sort: 'asc' },
    select: {
      id: true,
      name: true,
      slug: true,
      shortDescription: true,
      coverImage: true,
      priceFen: true,
      originalPriceFen: true,
      billingCycle: true,
      features: true,
      category: true,
      trialDays: true,
    },
  });
  console.log(
    `[eval] 在售产品 ${products.length} 款${products.length ? '' : '（SALES 用例将跳过 slug 断言）'}`,
  );

  // 新 prompt 取自真实现（改完代码后 buildSystemPrompt 即新版）
  const productServiceStub = {
    findActive: async () => products,
    formatForPrompt: (ps: any[]) => ProductService.prototype.formatForPrompt(ps),
  } as any;
  const intentService = new KfIntentService(
    productServiceStub,
    agentResolver,
    new LlmClientService(settingsLike),
  );
  const newPrompt = intentService.buildSystemPrompt(resolved.personaPrompt, products as any);
  const productsText = ProductService.prototype.formatForPrompt(products as any);
  const oldPrompt = buildOldPrompt(productsText, resolved.personaPrompt);

  const llm = new LlmClientService(settingsLike);
  const repeats = Number(process.env.EVAL_REPEATS ?? '3');
  const slugSet = new Set(products.map((p) => p.slug));

  async function classifyOnce(prompt: string, history: { role: string; content: string }[]) {
    try {
      const content = await llm.chatJson({
        messages: [{ role: 'system', content: prompt }, ...history.slice(-6)],
        model,
        temperature: resolved.temperature ?? 0.1,
        maxTokens: 200,
        timeoutMs: 8_000,
        apiUrl,
        apiKey,
        // 与修复后的 KfIntentService.classify 一致：profile 未显式开启时默认关 thinking
        thinkingParam: thinkingParam ?? { type: 'disabled' },
      });
      const parsed = parseKfIntentResponse(JSON.parse(content));
      if (!parsed) return 'PARSE_FAIL';
      return parsed.intent;
    } catch {
      return 'CALL_FAIL';
    }
  }

  let newFail = 0;
  let oldFail = 0;
  const rows: string[] = [];
  for (const c of CASES) {
    const oldResults: string[] = [];
    const newResults: string[] = [];
    for (let i = 0; i < repeats; i++) {
      oldResults.push(await classifyOnce(oldPrompt, c.history));
      newResults.push(await classifyOnce(newPrompt, c.history));
    }
    const passOld = oldResults.every((r) => r === c.expect);
    const passNew = newResults.every((r) => r === c.expect); // slug 命中由下方 SALES 独立断言负责
    if (!passOld) oldFail++;
    if (!passNew) newFail++;
    rows.push(
      `${passNew ? '✅' : '❌'} ${c.name.padEnd(12)} 期望=${c.expect.padEnd(9)} 旧=[${oldResults.join(',')}]${passOld ? '' : '←旧不符'} 新=[${newResults.join(',')}]${passNew ? '' : ' ←新不符'}`,
    );
    console.log(rows[rows.length - 1]);
  }

  // SALES slug 断言（新 prompt）：真实调用一次取 recommendedProductId
  if (products.length) {
    for (const c of CASES.filter((x) => x.expectSlugInCatalog)) {
      try {
        const content = await llm.chatJson({
          messages: [{ role: 'system', content: newPrompt }, ...c.history.slice(-6)],
          model,
          temperature: resolved.temperature ?? 0.1,
          maxTokens: 200,
          timeoutMs: 8_000,
          apiUrl,
          apiKey,
          thinkingParam: resolved.thinkingParam ?? { type: 'disabled' },
        });
        const parsed = parseKfIntentResponse(JSON.parse(content));
        const slug = parsed?.recommendedProductId?.trim() ?? '';
        const ok = parsed?.intent === 'SALES' && slugSet.has(slug);
        console.log(`${ok ? '✅' : '❌'} ${c.name} slug 命中: ${slug || '(空)'}`);
        if (!ok) newFail++;
      } catch (err: any) {
        console.log(`❌ ${c.name} slug 断言调用失败: ${err.message}`);
        newFail++;
      }
    }
  }

  console.log(`\n[eval] 汇总：用例 ${CASES.length} × 重复 ${repeats} 次`);
  console.log(`[eval] 旧 prompt 不符用例数: ${oldFail}（反例证据，不作门禁）`);
  console.log(`[eval] 新 prompt 不符用例数: ${newFail}${newFail ? ' → FAIL' : ' → PASS'}`);

  await prisma.$disconnect();
  await pool.end();
  if (newFail > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error('[eval] 执行失败:', err);
  process.exitCode = 1;
});

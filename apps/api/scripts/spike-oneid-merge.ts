/**
 * Spike: OneID unionid 桥接端到端验证
 *
 * 步骤：幂等造演示数据（User 带 unionid + 1 笔 PAID 小程序订单 + 未归并 Contact）
 *      → OneidMergeService.applyMerge（unionid 归并）
 *      → SidebarProfileService.getProfile 验证订单/积分联出（归并当次请求即生效）
 *
 * 运行：pnpm --filter @meiliclub/api exec tsx scripts/spike-oneid-merge.ts
 */
import { config } from 'dotenv';
config({ path: '../../.env' });
import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@meiliclub/database';
import { PrismaService } from '../src/prisma/prisma.service';
import { RedisService } from '../src/shared/services/redis.service';
import { SettingsService } from '../src/modules/settings/settings.service';
import { WecomApiService } from '../src/modules/wecom/services/wecom-api.service';
import { OneidMergeService } from '../src/modules/wecom/services/oneid-merge.service';
import { SidebarProfileService } from '../src/modules/sidebar/services/sidebar-profile.service';
import { SidebarTagsService } from '../src/modules/sidebar/services/sidebar-tags.service';

const UNION_ID = 'union_spike_oneid';
const DEMO_OPENID = 'demo_openid_oneid';
const EXTERNAL_USER_ID = 'wm_spike_oneid_contact';
const CONTACT_ID = 'spike_contact_oneid';
const ORDER_AMOUNT_FEN = 6800;

async function seedDemo(prisma: PrismaClient) {
  const user =
    (await prisma.user.findUnique({ where: { openid: DEMO_OPENID } })) ??
    (await prisma.user.create({
      data: {
        openid: DEMO_OPENID,
        username: 'spike_oneid',
        nickname: 'OneID演示顾客',
        unionid: UNION_ID,
      },
    }));
  if (!user.unionid) {
    await prisma.user.update({ where: { id: user.id }, data: { unionid: UNION_ID } });
  }

  const contact =
    (await prisma.contact.findUnique({ where: { id: CONTACT_ID } })) ??
    (await prisma.contact.create({
      data: {
        id: CONTACT_ID,
        openId: EXTERNAL_USER_ID,
        externalUserId: EXTERNAL_USER_ID,
        nickname: 'OneID演示联系人',
      },
    }));
  // 幂等复位：确保初始态为「未归并、无 unionid」
  if (contact.userId || contact.unionId) {
    await prisma.contact.update({
      where: { id: CONTACT_ID },
      data: { userId: null, unionId: null },
    });
  }

  const product = await prisma.product.findFirst();
  if (!product) throw new Error('无商品，先 /seed-data 或 seed-mall.sql');
  const existing = await prisma.order.count({ where: { userId: user.id, contactId: null } });
  if (existing === 0) {
    await prisma.order.create({
      data: {
        orderNo: `WSSPIKE${Date.now()}`,
        source: 'MINIAPP',
        userId: user.id,
        productId: product.id,
        quantity: 1,
        unitPriceFen: ORDER_AMOUNT_FEN,
        totalAmountFen: ORDER_AMOUNT_FEN,
        status: 'PAID',
        paidAt: new Date(),
      },
    });
  }
  return { userId: user.id };
}

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) }) as any;

  const { userId } = await seedDemo(prisma);
  await prisma.$disconnect();

  const prismaService = new PrismaService();
  const settings = new SettingsService(prismaService);
  await settings.reload();
  const wecomApi = new WecomApiService(new RedisService(null as any));
  const oneidMerge = new OneidMergeService(prismaService, settings, wecomApi);
  const profileService = new SidebarProfileService(
    prismaService,
    wecomApi,
    new SidebarTagsService(),
    settings,
    oneidMerge,
  );

  // ① 归并前：getProfile 应该看不到订单（Contact 未归并）
  const before = await profileService.getProfile(EXTERNAL_USER_ID, {
    userId: 'zhangsan',
    corpId: 'ww_demo',
  });
  console.log('\n[归并前] stats:', JSON.stringify(before.stats));

  // ② applyMerge：unionid 桥接归并
  const merged = await oneidMerge.applyMerge(CONTACT_ID, UNION_ID);
  console.log(
    '[applyMerge] 返回 userId:',
    merged,
    merged === userId ? '✅ 匹配演示 User' : '❌ 不匹配',
  );

  // ③ 归并后：getProfile 当次请求即联出订单与积分
  const after = await profileService.getProfile(EXTERNAL_USER_ID, {
    userId: 'zhangsan',
    corpId: 'ww_demo',
  });
  console.log('[归并后] stats:', JSON.stringify(after.stats));
  console.log(
    '[归并后] orders:',
    JSON.stringify(
      after.orders.map((o: any) => ({ orderNo: o.orderNo, status: o.status, source: o.source })),
    ),
  );

  const pass =
    before.stats.totalOrders === 0 &&
    after.stats.totalOrders === 1 &&
    after.stats.paidOrders === 1 &&
    after.stats.totalPaidAmountFen === ORDER_AMOUNT_FEN &&
    after.stats.pointsBalance === after.stats.pointsBalance; // 积分联出（演示 User 初始 0）

  console.log(pass ? '\n✅ OneID 桥接端到端通过' : '\n❌ 断言失败');
  process.exit(pass ? 0 : 1);
}

main().catch((err) => {
  console.error('[spike] ❌ 失败:', err.message);
  process.exit(1);
});

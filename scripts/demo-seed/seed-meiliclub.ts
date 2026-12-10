/**
 * meiliclub（PG）演示造数主体 —— 2026-12-16 甲方演示 · item 45
 *
 * 造（对应彩排 checklist §B）：
 *   门店缓存对齐（Dealer/Store/StoreStaff）→ 商品×2（面霜 + 补水套餐服务）→
 *   SkinServiceItem（到店项目，券模板 serviceItemId 映射）→ 券模板×2（REDEEM + STORE_VISIT，
 *   LIST scope 绑演示门店）→ 营销策略（测肤完成→建议发券）→ 演示顾客×2 + OneID Contact →
 *   员工积分预存（小芳）→ 员工映射 mock（可选旗标）→ 到店券码 HMAC 密钥（缺时生成）。
 *
 * 幂等语义：固定 id / 业务键存在即跳过（create-only）；个别字段走「仅空回填」
 *   （user_expert.adminUserId / Contact.userId 同款语义），绝不覆盖他人数据。
 *
 * 前置：先跑 mono/seed.ts（本脚本读 manifest-mono.json 拿跨仓对齐键）。
 * 用法：pnpm tsx scripts/demo-seed/seed-meiliclub.ts [--with-mock-employees]
 *   --with-mock-employees：造演示员工的企微成员 mock 行（wecomUserid=demo_wecom_*）。
 *   仅 dev 演练用；staging 真实企微通讯录同步后不要带此旗标（以同步行为准）。
 */
import { randomBytes } from 'node:crypto';
import { Prisma } from '@meiliclub/database';
import {
  newPrisma,
  DEMO,
  readManifest,
  writeManifest,
  recordRun,
  printSummary,
  type DemoManifest,
} from './common.js';

type Item = [string, string, 'CREATED' | 'EXISTS' | 'INFO'];

async function main() {
  const withMockEmployees = process.argv.includes('--with-mock-employees');
  const prisma = newPrisma();
  const m: DemoManifest = { ...readManifest('mono'), ...readManifest('pg') };
  // pg 侧 manifest 独立累加（mono 部分只读引用）
  const pgManifest: DemoManifest = { ...readManifest('pg'), mono: readManifest('mono').mono };
  const items: Item[] = [];

  // ── 0. mono 侧对齐键 ─────────────────────────────────────────────────
  const storeExternalId = pgManifest.mono.storeIds[0];
  const expertExternalId = pgManifest.mono.expertIds[0];
  if (!storeExternalId || !expertExternalId) {
    throw new Error('manifest-mono.json 缺对齐键：先跑 pnpm tsx scripts/demo-seed/mono/seed.ts');
  }
  const parentDealerExternalId = DEMO.mono.parentId;

  // ── 1. Dealer（上级经销商缓存；externalId 唯一）─────────────────────────
  const parentDealer = await prisma.dealer.findUnique({
    where: { externalId: parentDealerExternalId },
  });
  let dealerId: string;
  if (parentDealer) {
    dealerId = parentDealer.id;
    items.push(['PG Dealer（上级经销商缓存）', dealerId, 'EXISTS']);
  } else {
    dealerId = randomBytes(12).toString('hex'); // cuid 无导出，用 hex 串（id 只要求唯一字符串）
    await prisma.dealer.create({
      data: {
        id: dealerId,
        externalId: parentDealerExternalId,
        name: '蒂蓓莉思（厦门）贸易有限公司',
        level: '地区',
        isActive: true,
      },
    });
    items.push(['PG Dealer（上级经销商缓存）', dealerId, 'CREATED']);
  }
  if (!pgManifest.pg.dealerIds.includes(dealerId)) pgManifest.pg.dealerIds.push(dealerId);

  // ── 2. Store（演示门店缓存；externalId 唯一 = 跨仓对齐键）────────────────
  const demoStore = await prisma.store.findUnique({ where: { externalId: storeExternalId } });
  let storeId: string;
  if (demoStore) {
    storeId = demoStore.id;
    items.push(['PG Store（演示门店）', `${storeId} (external=${storeExternalId})`, 'EXISTS']);
  } else {
    storeId = randomBytes(12).toString('hex');
    await prisma.store.create({
      data: {
        id: storeId,
        name: DEMO.store.name,
        address: DEMO.store.address,
        phone: DEMO.store.phone,
        status: 'ACTIVE',
        externalId: storeExternalId,
        dealerId,
        remark: '演示造数（item 45）',
      },
    });
    items.push(['PG Store（演示门店）', `${storeId} (external=${storeExternalId})`, 'CREATED']);
  }
  if (!pgManifest.pg.storeIds.includes(storeId)) pgManifest.pg.storeIds.push(storeId);

  // ── 3. StoreStaff（小芳美容师缓存；externalId = mono user_expert.id）──────
  const demoStaff = await prisma.storeStaff.findUnique({ where: { externalId: expertExternalId } });
  let storeStaffId: string;
  if (demoStaff) {
    storeStaffId = demoStaff.id;
    items.push([
      'PG StoreStaff（小芳）',
      `${storeStaffId} (external=${expertExternalId})`,
      'EXISTS',
    ]);
  } else {
    storeStaffId = randomBytes(12).toString('hex');
    await prisma.storeStaff.create({
      data: {
        id: storeStaffId,
        externalId: expertExternalId,
        salerCode: DEMO.xiaofang.salerCode,
        name: DEMO.xiaofang.name,
        phone: DEMO.xiaofang.phone,
        storeId,
        storeExternalId,
        storeName: DEMO.store.name,
        isActive: true,
      },
    });
    items.push([
      'PG StoreStaff（小芳）',
      `${storeStaffId} (external=${expertExternalId})`,
      'CREATED',
    ]);
  }
  if (!pgManifest.pg.storeStaffIds.includes(storeStaffId))
    pgManifest.pg.storeStaffIds.push(storeStaffId);

  // ── 4. Employee mock ×2（可选）+ StoreStaff.phone 配对 ──────────────────
  let xfEmployeeId: string | null = null;
  if (withMockEmployees) {
    for (const person of [
      { ...DEMO.xiaofang, title: '美容师' },
      { ...DEMO.manager, title: '店长' },
    ]) {
      let employee = await prisma.employee.findUnique({
        where: { wecomUserid: person.wecomUserid },
      });
      if (!employee) {
        employee = await prisma.employee.create({
          data: {
            name: person.name,
            title: person.title,
            wecomUserid: person.wecomUserid,
            phone: person.phone,
            isActive: true,
          },
        });
        items.push([`PG Employee mock（${person.name}）`, employee.id, 'CREATED']);
      } else {
        items.push([`PG Employee mock（${person.name}）`, employee.id, 'EXISTS']);
      }
      if (!pgManifest.pg.employeeIds.includes(employee.id))
        pgManifest.pg.employeeIds.push(employee.id);
      if (person.phone === DEMO.xiaofang.phone) xfEmployeeId = employee.id;
    }
  }
  // 手机号唯一命中 → 配对（channel-pairing.autoPair 单行语义；不覆盖已有 employeeId）
  const staffRow = await prisma.storeStaff.findUnique({ where: { id: storeStaffId } });
  if (staffRow && !staffRow.employeeId && xfEmployeeId) {
    const emp = await prisma.employee.findUnique({ where: { id: xfEmployeeId } });
    if (emp?.phone === staffRow.phone) {
      await prisma.storeStaff.update({
        where: { id: storeStaffId },
        data: { employeeId: xfEmployeeId },
      });
      items.push([
        'PG StoreStaff.employeeId（phone 配对）',
        `${staffRow.phone} → ${xfEmployeeId}`,
        'CREATED',
      ]);
    }
  }

  // ── 5. SkinServiceItem（补水套餐到店项目；券模板 serviceItemId 消费）──────
  let serviceItemId = DEMO.service.itemId;
  const serviceItem = await prisma.skinServiceItem.findUnique({ where: { id: serviceItemId } });
  if (!serviceItem) {
    await prisma.skinServiceItem.create({
      data: {
        id: serviceItemId,
        name: DEMO.service.itemName,
        category: '面部护理',
        description: '60 分钟深层补水到店护理（演示数据）',
        durationMin: DEMO.service.durationMin,
        priceFen: DEMO.service.productPriceFen,
        concerns: [...DEMO.service.concerns],
        status: 'ACTIVE',
      },
    });
    items.push(['PG SkinServiceItem（补水套餐）', serviceItemId, 'CREATED']);
  } else {
    items.push(['PG SkinServiceItem（补水套餐）', serviceItemId, 'EXISTS']);
  }
  if (!pgManifest.pg.serviceItemIds.includes(serviceItemId))
    pgManifest.pg.serviceItemIds.push(serviceItemId);

  // ── 6. Product ×2 ────────────────────────────────────────────────────
  const cream = await prisma.product.findUnique({ where: { slug: DEMO.cream.slug } });
  if (!cream) {
    const p = await prisma.product.create({
      data: {
        name: DEMO.cream.name,
        slug: DEMO.cream.slug,
        description: '演示用面霜商品：保湿修护，配合测肤推荐链路展示（演示数据）',
        shortDescription: '焕活保湿 · 干皮友好',
        category: DEMO.cream.category,
        priceFen: DEMO.cream.priceFen,
        originalPriceFen: DEMO.cream.priceFen + 3000,
        beautyMeta: { concerns: [...DEMO.service.concerns] },
        status: 'ACTIVE',
        stock: 99,
      },
    });
    items.push(['PG Product（面霜）', `${p.id} slug=${DEMO.cream.slug}`, 'CREATED']);
  } else {
    items.push(['PG Product（面霜）', `${cream.id} slug=${DEMO.cream.slug}`, 'EXISTS']);
  }
  const svcProduct = await prisma.product.findUnique({ where: { slug: DEMO.service.productSlug } });
  if (!svcProduct) {
    const p = await prisma.product.create({
      data: {
        name: DEMO.service.productName,
        slug: DEMO.service.productSlug,
        description: '398 元到店补水套餐：由 0 元到店券核销展示（演示数据；到店单 0 元全免）',
        shortDescription: '到店 60 分钟深层补水',
        category: '到店服务',
        priceFen: DEMO.service.productPriceFen,
        status: 'ACTIVE',
        stock: 50,
      },
    });
    items.push(['PG Product（补水套餐）', `${p.id} slug=${DEMO.service.productSlug}`, 'CREATED']);
  } else {
    items.push([
      'PG Product（补水套餐）',
      `${svcProduct.id} slug=${DEMO.service.productSlug}`,
      'EXISTS',
    ]);
  }
  const creamRow = await prisma.product.findUniqueOrThrow({ where: { slug: DEMO.cream.slug } });
  const svcRow = await prisma.product.findUniqueOrThrow({
    where: { slug: DEMO.service.productSlug },
  });
  for (const row of [creamRow, svcRow]) {
    if (!pgManifest.pg.productIds.includes(row.id)) pgManifest.pg.productIds.push(row.id);
  }

  // ── 7. CouponTemplate ×2 ─────────────────────────────────────────────
  // 7a. REDEEM（满赠兑换券位；演示话术「满减券」= 0 元兑换卡，绑面霜）
  const redeemTpl = await prisma.couponTemplate.findUnique({ where: { id: DEMO.redeemTpl.id } });
  if (!redeemTpl) {
    await prisma.couponTemplate.create({
      data: {
        id: DEMO.redeemTpl.id,
        name: DEMO.redeemTpl.name,
        productId: creamRow.id,
        kind: 'REDEEM',
        totalCount: 100,
        validDays: DEMO.redeemTpl.validDays,
        perUserLimit: 1,
        storeScopeType: 'ALL',
        status: 'ACTIVE',
        sort: 90,
      },
    });
    items.push(['PG CouponTemplate（REDEEM 满赠券）', DEMO.redeemTpl.id, 'CREATED']);
  } else {
    items.push(['PG CouponTemplate（REDEEM 满赠券）', DEMO.redeemTpl.id, 'EXISTS']);
  }
  // 7b. STORE_VISIT（0 元到店券；LIST scope 绑演示门店，serviceItemId 映射补水套餐）
  const storeVisitTpl = await prisma.couponTemplate.findUnique({
    where: { id: DEMO.storeVisitTpl.id },
  });
  if (!storeVisitTpl) {
    await prisma.couponTemplate.create({
      data: {
        id: DEMO.storeVisitTpl.id,
        name: DEMO.storeVisitTpl.name,
        productId: svcRow.id,
        kind: 'STORE_VISIT',
        totalCount: 50,
        validDays: DEMO.storeVisitTpl.validDays,
        perUserLimit: 1,
        displayPriceFen: DEMO.storeVisitTpl.displayPriceFen,
        storeSettlementFen: DEMO.storeVisitTpl.storeSettlementFen,
        storeScopeType: 'LIST',
        storeScopeIds: [storeId], // LIST 存 Store.id（cuid），跨仓对齐键是 Store.externalId（核对脚本断言）
        serviceItemId,
        status: 'ACTIVE',
        sort: 91,
      },
    });
    items.push(['PG CouponTemplate（到店券 LIST scope）', DEMO.storeVisitTpl.id, 'CREATED']);
  } else {
    items.push(['PG CouponTemplate（到店券 LIST scope）', DEMO.storeVisitTpl.id, 'EXISTS']);
  }
  for (const tplId of [DEMO.redeemTpl.id, DEMO.storeVisitTpl.id]) {
    if (!pgManifest.pg.couponTemplateIds.includes(tplId))
      pgManifest.pg.couponTemplateIds.push(tplId);
  }

  // ── 8. 策略模板 + 策略（测肤完成→建议发券；dev 已验证配置复刻）─────────────
  const strategyTpl = await prisma.couponTemplate.findUnique({
    where: { id: DEMO.strategy.couponTemplateId },
  });
  if (!strategyTpl) {
    await prisma.couponTemplate.create({
      data: {
        id: DEMO.strategy.couponTemplateId,
        name: '测肤礼遇 · 专属体验券',
        productId: creamRow.id,
        kind: 'REDEEM',
        totalCount: 200,
        validDays: 30,
        perUserLimit: 1,
        storeScopeType: 'ALL',
        status: 'ACTIVE',
        sort: 80,
      },
    });
    items.push(['PG CouponTemplate（测肤礼遇券）', DEMO.strategy.couponTemplateId, 'CREATED']);
  } else {
    items.push(['PG CouponTemplate（测肤礼遇券）', DEMO.strategy.couponTemplateId, 'EXISTS']);
  }
  if (!pgManifest.pg.couponTemplateIds.includes(DEMO.strategy.couponTemplateId)) {
    pgManifest.pg.couponTemplateIds.push(DEMO.strategy.couponTemplateId);
  }

  const strategyData = {
    name: DEMO.strategy.name,
    description:
      '触点归一方案 §五-2：测肤完成后按 userId 经 CONTACT 兜底桥（resolveContactByUserId）反查归并 Contact，产 SUGGEST_COUPON 建议行推归属销售侧边栏（演示造数落库；引擎桥已在 main）',
    triggerEventType: 'behavior.skin_test_completed',
    subjectType: 'CONTACT',
    decisionMode: 'RULE',
    action: 'SUGGEST_COUPON',
    couponTemplateId: DEMO.strategy.couponTemplateId,
    ruleParams: { mode: 'ALWAYS' } as Prisma.InputJsonValue,
    status: 'ENABLED',
  };
  const strategy = await prisma.marketingStrategy.findUnique({ where: { id: DEMO.strategy.id } });
  if (!strategy) {
    await prisma.marketingStrategy.create({ data: { id: DEMO.strategy.id, ...strategyData } });
    items.push(['PG MarketingStrategy（测肤→建议发券）', DEMO.strategy.id, 'CREATED']);
  } else {
    // 受管字段对齐（dev 已验证配置复刻；存在即校准，不动 createdById/审计列）
    await prisma.marketingStrategy.update({ where: { id: DEMO.strategy.id }, data: strategyData });
    items.push(['PG MarketingStrategy（测肤→建议发券）', DEMO.strategy.id, 'EXISTS']);
  }

  // ── 9. 演示顾客 ×2 + OneID Contact（王女士）────────────────────────────
  for (const person of [DEMO.wang, DEMO.gf]) {
    const user = await prisma.user.findUnique({ where: { id: person.id } });
    if (!user) {
      const now = new Date();
      await prisma.user.create({
        data: {
          id: person.id,
          username: person.username,
          nickname: person.nickname,
          phone: person.phone,
          // 会员周期锚点（注册日起 12 个月；本字段无默认值必填）
          currentCycleEndAt: new Date(now.getFullYear() + 1, now.getMonth(), now.getDate()),
        },
      });
      items.push([`PG User（${person.nickname}）`, person.id, 'CREATED']);
    } else {
      items.push([`PG User（${person.nickname}）`, person.id, 'EXISTS']);
    }
    if (!pgManifest.pg.userIds.includes(person.id)) pgManifest.pg.userIds.push(person.id);
  }
  const wangContact = await prisma.contact.findUnique({
    where: { openId: DEMO.wangContact.openId },
  });
  if (!wangContact) {
    const c = await prisma.contact.create({
      data: {
        openId: DEMO.wangContact.openId,
        nickname: DEMO.wangContact.nickname,
        userId: DEMO.wang.id, // OneID 归并：策略 CONTACT 桥 resolveContactByUserId 靠它命中
        phone: DEMO.wang.phone,
        ownerEmployeeId: xfEmployeeId, // mock 企微场景下归属小芳；staging 真实链路由活码加好友首属
      },
    });
    items.push(['PG Contact（王女士 OneID）', c.id, 'CREATED']);
  } else {
    // userId 仅空写（OneID 归并语义；不覆盖真实归并结果）
    await prisma.contact.updateMany({
      where: { id: wangContact.id, userId: null },
      data: { userId: DEMO.wang.id },
    });
    items.push(['PG Contact（王女士 OneID）', wangContact.id, 'EXISTS']);
  }
  const contactRow = await prisma.contact.findUniqueOrThrow({
    where: { openId: DEMO.wangContact.openId },
  });
  if (!pgManifest.pg.contactIds.includes(contactRow.id))
    pgManifest.pg.contactIds.push(contactRow.id);

  // ── 10. 员工积分预存（小芳；IMPORT 凭证幂等，余额只补不重复入账）──────────
  let pointsAccount = await prisma.staffPointsAccount.findUnique({
    where: {
      identityType_identityExtId: { identityType: 'expert', identityExtId: expertExternalId },
    },
  });
  if (!pointsAccount) {
    pointsAccount = await prisma.staffPointsAccount.create({
      data: {
        identityType: 'expert',
        identityExtId: expertExternalId,
        brandId: DEMO.mono.brandId,
        name: DEMO.xiaofang.name,
      },
    });
    items.push(['PG StaffPointsAccount（小芳）', pointsAccount.id, 'CREATED']);
  } else {
    items.push([
      'PG StaffPointsAccount（小芳）',
      `${pointsAccount.id} balance=${pointsAccount.balance}`,
      'EXISTS',
    ]);
  }
  if (!pgManifest.pg.staffPointsAccountIds.includes(pointsAccount.id)) {
    pgManifest.pg.staffPointsAccountIds.push(pointsAccount.id);
  }
  const importCredential = 'DEMO-SEED-IMPORT-XF-V1';
  const importSeen = await prisma.staffPointsLedger.findUnique({
    where: { credentialId: importCredential },
  });
  if (!importSeen) {
    const shortfall = Math.max(0, DEMO.xiaofang.pointsTopup - pointsAccount.balance);
    if (shortfall > 0) {
      await prisma.staffPointsLedger.create({
        data: {
          accountId: pointsAccount.id,
          type: 'IMPORT',
          amount: shortfall,
          balanceAfter: pointsAccount.balance + shortfall,
          credentialId: importCredential,
          sourceId: 'demo-seed',
        },
      });
      await prisma.staffPointsAccount.update({
        where: { id: pointsAccount.id },
        data: { balance: { increment: shortfall }, totalEarned: { increment: shortfall } },
      });
      items.push([
        'PG StaffPointsLedger（预存 IMPORT）',
        `${importCredential} +${shortfall}`,
        'CREATED',
      ]);
    } else {
      items.push(['PG StaffPointsLedger（预存 IMPORT）', '余额已达目标，未补', 'INFO']);
    }
  } else {
    items.push(['PG StaffPointsLedger（预存 IMPORT）', importCredential, 'EXISTS']);
  }

  // ── 11. 到店券码 HMAC 密钥（平台参数；缺时生成，绝不覆盖）────────────────
  const hmacKey = await prisma.systemSetting.findUnique({ where: { key: DEMO.hmacSettingKey } });
  if (!hmacKey) {
    await prisma.systemSetting.create({
      data: {
        key: DEMO.hmacSettingKey,
        value: randomBytes(32).toString('hex'),
        group: 'store-coupon',
        isSecret: true,
      },
    });
    items.push([
      'PG SystemSetting（到店券码密钥）',
      `${DEMO.hmacSettingKey}（留空可回退 JWT_SECRET，造显式密钥便于 staging 与 dev 口径一致）`,
      'CREATED',
    ]);
  } else {
    items.push(['PG SystemSetting（到店券码密钥）', DEMO.hmacSettingKey, 'EXISTS']);
  }

  // ── manifest + 摘要 ──────────────────────────────────────────────────
  void m;
  writeManifest('pg', pgManifest);
  recordRun(
    'pg',
    'seed-meiliclub.ts',
    items.filter((i) => i[2] === 'CREATED').length,
    items.filter((i) => i[2] === 'EXISTS').length,
  );
  printSummary('seed-meiliclub.ts', items);
  console.log(`
验收速查：
  演示门店 Store.id=${storeId}（external=${storeExternalId}，到店券 LIST scope 即此 id）
  到店券 serviceItemId=${serviceItemId} → SkinServiceItem（补水套餐）；报告页按它预选券模板`);
  await prisma.$disconnect();
}

main().catch((err) => {
  console.error('seed-meiliclub.ts 失败:', err);
  process.exit(1);
});

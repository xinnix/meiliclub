import { describe, expect, it, vi } from 'vitest';
import { ToolRegistryService } from '../../agent-runtime/services/tool-registry.service';
import { createKfOrderTools, KF_PACKAGE_ORDER_TOOL } from './kf-order.tools';

/**
 * 打包建单工具行为测试：建单发卡、clamp/去重、哨兵复用不重复建单、
 * 建单失败 isError 回灌、发卡失败不吞单、LLM 幻觉身份参数被 strip。
 */

const EXEC_CTX = {
  adminId: 'kf:wo_customer',
  externalUserId: 'wo_customer',
  contactId: 'contact_1',
  userId: 'user_1',
  openKfId: 'kf_demo',
  sessionId: 'session_1',
};

const PACKAGE_ORDER = {
  orderNo: 'WS20261011AAAAAA',
  totalAmountFen: 79700,
  product: { name: '水光精华' },
  items: [
    { quantity: 2, unitPriceFen: 29900, product: { name: '水光精华' } },
    { quantity: 1, unitPriceFen: 19900, product: { name: '修护面霜' } },
  ],
};

function makeRegistry(opts?: { pendingPackages?: any[] }) {
  const prisma: any = {
    order: { findMany: vi.fn().mockResolvedValue(opts?.pendingPackages ?? []) },
  };
  const orderService: any = { createOrder: vi.fn().mockResolvedValue(PACKAGE_ORDER) };
  const replyActions: any = { sendOrderCardForOrder: vi.fn().mockResolvedValue(undefined) };
  const registry = new ToolRegistryService();
  registry.register(createKfOrderTools(prisma, orderService, replyActions));
  return { registry, prisma, orderService, replyActions };
}

describe('create_package_order', () => {
  it('建单成功并发卡：入参映射/身份来自 ctx/返回明细与金额', async () => {
    const { registry, orderService, replyActions } = makeRegistry();

    const r = await registry.execute(
      KF_PACKAGE_ORDER_TOOL,
      { items: [{ slug: 'shuiguang', quantity: 2 }, { slug: 'xiuhu' }] },
      EXEC_CTX,
    );

    expect(r.ok).toBe(true);
    expect(orderService.createOrder).toHaveBeenCalledWith(
      expect.objectContaining({
        contactId: 'contact_1', // 身份来自 ctx，不由 LLM 传入
        sessionId: 'session_1',
        userId: 'user_1',
        metadata: { packagedBy: 'kf_package_tool' },
        items: [
          { productId: 'shuiguang', quantity: 2 },
          { productId: 'xiuhu', quantity: 1 },
        ],
      }),
    );
    expect(replyActions.sendOrderCardForOrder).toHaveBeenCalledWith(
      'kf_demo',
      'wo_customer',
      PACKAGE_ORDER,
    );
    const out = JSON.parse(r.content);
    expect(out).toMatchObject({ reused: false, cardSent: true, orderNo: 'WS20261011AAAAAA' });
    expect(out.items[0]).toMatchObject({ name: '水光精华', quantity: 2 });
    expect(out.totalAmount).toEqual({ fen: 79700, yuan: '797.00' });
  });

  it('同商品重复传去重累加，累加后超 99 clamp（原始条目 ≤5、单项 ≤99 由 zod 保证）', async () => {
    const { registry, orderService } = makeRegistry();

    const r = await registry.execute(
      KF_PACKAGE_ORDER_TOOL,
      {
        items: [
          { slug: 'a' },
          { slug: 'a', quantity: 99 }, // 去重累加 1+99=100 → clamp 99
          { slug: 'b', quantity: 3 },
        ],
      },
      EXEC_CTX,
    );

    expect(r.ok).toBe(true);
    const items = orderService.createOrder.mock.calls[0][0].items;
    expect(items).toHaveLength(2);
    expect(items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ productId: 'a', quantity: 99 }),
        expect.objectContaining({ productId: 'b', quantity: 3 }),
      ]),
    );
  });

  it('数量越界（0 或 500）→ zod 参数校验 isError 回灌 LLM 自纠', async () => {
    const { registry, orderService } = makeRegistry();

    for (const quantity of [0, 500]) {
      const r = await registry.execute(
        KF_PACKAGE_ORDER_TOOL,
        { items: [{ slug: 'a', quantity }] },
        EXEC_CTX,
      );
      expect(r.ok).toBe(false);
      expect(r.content).toContain('参数校验失败');
    }
    expect(orderService.createOrder).not.toHaveBeenCalled();
  });

  it('会话内已有未过期 PENDING 打包单 → 复用不重复建单，重发卡片', async () => {
    const pending = {
      orderNo: 'WS20261011OLD9999',
      totalAmountFen: 10000,
      metadata: { packagedBy: 'kf_package_tool' },
      items: [{ product: { name: '水光精华' } }],
    };
    const { registry, orderService, replyActions } = makeRegistry({ pendingPackages: [pending] });

    const r = await registry.execute(
      KF_PACKAGE_ORDER_TOOL,
      { items: [{ slug: 'shuiguang' }] },
      EXEC_CTX,
    );

    expect(orderService.createOrder).not.toHaveBeenCalled();
    expect(replyActions.sendOrderCardForOrder).toHaveBeenCalledWith(
      'kf_demo',
      'wo_customer',
      pending,
    );
    const out = JSON.parse(r.content);
    expect(out).toMatchObject({ reused: true, cardSent: true, orderNo: 'WS20261011OLD9999' });
  });

  it('他人来源的 PENDING 单（无 packagedBy 标记）不复用，正常建单', async () => {
    const pending = {
      orderNo: 'WS20261011NONPKG',
      totalAmountFen: 10000,
      metadata: null, // 普通逼单单
      items: [],
    };
    const { registry, orderService } = makeRegistry({ pendingPackages: [pending] });

    await registry.execute(KF_PACKAGE_ORDER_TOOL, { items: [{ slug: 'a' }] }, EXEC_CTX);

    expect(orderService.createOrder).toHaveBeenCalled();
  });

  it('建单失败（商品未知名）→ isError 回灌 LLM 自纠', async () => {
    const { registry, orderService } = makeRegistry();
    orderService.createOrder.mockRejectedValue(new Error('Product not found'));

    const r = await registry.execute(
      KF_PACKAGE_ORDER_TOOL,
      { items: [{ slug: 'nope' }] },
      EXEC_CTX,
    );

    expect(r.ok).toBe(false);
    expect(r.content).toContain('Product not found');
  });

  it('发卡失败不吞单：cardSent=false + 引导话术回灌', async () => {
    const { registry, replyActions } = makeRegistry();
    replyActions.sendOrderCardForOrder.mockRejectedValue(new Error('缺少 MINIAPP_APPID 配置'));

    const r = await registry.execute(KF_PACKAGE_ORDER_TOOL, { items: [{ slug: 'a' }] }, EXEC_CTX);

    expect(r.ok).toBe(true);
    const out = JSON.parse(r.content);
    expect(out.cardSent).toBe(false);
    expect(out.message).toContain('卡片发送失败');
  });

  it('LLM 幻觉传入身份参数被 zod strip，身份恒取执行上下文', async () => {
    const { registry, orderService } = makeRegistry();

    await registry.execute(
      KF_PACKAGE_ORDER_TOOL,
      {
        items: [{ slug: 'a' }],
        contactId: 'contact_HACK',
        userId: 'user_HACK',
        sessionId: 'session_HACK',
      } as any,
      EXEC_CTX,
    );

    const call = orderService.createOrder.mock.calls[0][0];
    expect(call.contactId).toBe('contact_1');
    expect(call.userId).toBe('user_1');
    expect(call.sessionId).toBe('session_1');
  });

  it('userId 未绑定的访客（null）建单不传 userId（走 claimOrder 领取）', async () => {
    const { registry, orderService } = makeRegistry();

    await registry.execute(KF_PACKAGE_ORDER_TOOL, { items: [{ slug: 'a' }] }, {
      ...EXEC_CTX,
      userId: null,
    } as any);

    const call = orderService.createOrder.mock.calls[0][0];
    expect(call.userId).toBeUndefined();
    expect(call.contactId).toBe('contact_1');
  });
});

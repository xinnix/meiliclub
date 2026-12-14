import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ContactWayService } from './contact-way.service';

/**
 * 「联系我」活码解析（advisor-assignment-plan §9.2 / §9.10 坑）
 *
 * 核心断言：
 * - scene=2（默认，零回归）：创建 → get_contact_way 取 qr_code → 落库
 * - scene=1：跳过 get_contact_way，qrUrl 落 null（**不得按失败回删**）
 * - scene=1 二次 resolve 命中既有记录（qrUrl=null 不能当「不存在」，否则重复创建 config_id）
 * - state 前缀隔离：scene=1 用 ap_ + sha1 短码，不串到 emp_/kf_
 * - scene=2 查询/落库失败 → 回删企微侧配置
 */

function createService(opts: { existing?: any; getDetail?: any } = {}) {
  const created: any[] = [];
  const prisma = {
    liveCode: {
      findFirst: vi.fn().mockResolvedValue(opts.existing ?? null),
      create: vi.fn().mockImplementation(({ data }: any) => {
        created.push(data);
        return Promise.resolve({ id: 'lc1', ...data });
      }),
    },
  };
  const settings = {
    get: vi.fn((key: string) => (key === 'WX_WORK_CORP_ID' ? 'corp1' : 'secret1')),
  };
  const wecomApiService = {
    getAccessToken: vi.fn().mockResolvedValue('token'),
    addContactWay: vi.fn().mockResolvedValue({ config_id: 'cfg_new' }),
    getContactWay: vi.fn().mockImplementation(() => Promise.resolve(opts.getDetail ?? {})),
    delContactWay: vi.fn().mockResolvedValue({}),
  };

  const service = new ContactWayService(prisma as any, settings as any, wecomApiService as any);
  return { service, prisma, wecomApiService, created };
}

describe('ContactWayService.resolveForMember', () => {
  it('scene=2（默认）：创建活码 + get_contact_way 取二维码 + 落库 scene=2', async () => {
    const { service, wecomApiService, created } = createService({
      getDetail: { contact_way: { qr_code: 'https://qr/code.png' } },
    });

    const res = await service.resolveForMember('zhangsan', { statePrefix: 'emp_' });

    expect(res.qrUrl).toBe('https://qr/code.png');
    expect(res.configId).toBe('cfg_new');
    expect(res.state).toBe('emp_zhangsan');
    expect(wecomApiService.addContactWay).toHaveBeenCalledWith(
      'token',
      expect.objectContaining({ scene: 2, type: 1, state: 'emp_zhangsan', skipVerify: true }),
    );
    expect(created[0]).toMatchObject({ qrUrl: 'https://qr/code.png', scene: 2 });
  });

  it('scene=1：跳过 get_contact_way，qrUrl 落 null，state 用 ap_ + sha1 短码', async () => {
    const { service, wecomApiService, created } = createService();

    const res = await service.resolveForMember('a-very-long-wecom-userid-1234567890', {
      statePrefix: 'ap_',
      scene: 1,
    });

    // scene=1 不返回 qr_code 属正常路径：不得调 get_contact_way，更不得回删
    expect(wecomApiService.getContactWay).not.toHaveBeenCalled();
    expect(wecomApiService.delContactWay).not.toHaveBeenCalled();
    expect(res.qrUrl).toBeNull();
    expect(res.configId).toBe('cfg_new');
    // ap_(3) + sha1 前 12 位 = 15 字节，远低于企微 state ≤30 字节限制
    expect(res.state).toHaveLength(15);
    expect(res.state.startsWith('ap_')).toBe(true);
    expect(created[0]).toMatchObject({ qrUrl: null, scene: 1 });
  });

  it('scene=1 幂等：已有记录（qrUrl=null）时必须命中缓存，不重复创建 config_id', async () => {
    const { service, wecomApiService } = createService({
      existing: { qrUrl: null, state: 'ap_abc123def456', contactWayConfigId: 'cfg_cached' },
    });

    const res = await service.resolveForMember('zhangsan', { statePrefix: 'ap_', scene: 1 });

    expect(res.configId).toBe('cfg_cached');
    expect(res.qrUrl).toBeNull();
    expect(wecomApiService.addContactWay).not.toHaveBeenCalled();
  });

  it('查询条件含 scene（双保险防历史数据串码）', async () => {
    const { service, prisma } = createService({
      existing: { qrUrl: 'https://qr/x.png', state: 'emp_x', contactWayConfigId: 'cfg_x' },
    });

    await service.resolveForMember('zhangsan', { statePrefix: 'emp_', scene: 2 });

    const where = (prisma.liveCode.findFirst as any).mock.calls[0][0].where;
    expect(where.scene).toBe(2);
    expect(where.state).toEqual({ startsWith: 'emp_' });
  });

  it('scene=2 查询二维码失败 → 回删企微侧配置（防孤儿活码堆积）', async () => {
    const { service, wecomApiService } = createService({ getDetail: {} });

    await expect(service.resolveForMember('zhangsan', { statePrefix: 'emp_' })).rejects.toThrow(
      /未获取到二维码/,
    );

    expect(wecomApiService.delContactWay).toHaveBeenCalledWith('token', 'cfg_new');
  });
});

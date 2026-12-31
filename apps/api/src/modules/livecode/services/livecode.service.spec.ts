import { describe, expect, it, vi } from 'vitest';
import { LiveCodeService } from './livecode.service';

/** 构造带 mock 依赖的 LiveCodeService（config 控制企微凭证有无） */
function createService(config: Record<string, string> = {}) {
  const prisma: any = {
    liveCode: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(async () => []),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    contact: { groupBy: vi.fn(async () => []) },
  };
  const configService: any = { get: vi.fn((key: string) => config[key]) };
  const wecomApi: any = {
    getAccessToken: vi.fn(async () => 'TK'),
    addContactWay: vi.fn(async () => ({ config_id: 'cfg_new' })),
    getContactWay: vi.fn(async () => ({ contact_way: { qr_code: 'https://qr' } })),
    updateContactWay: vi.fn(async () => ({ errcode: 0 })),
    delContactWay: vi.fn(async () => ({ errcode: 0 })),
  };
  const service = new LiveCodeService(prisma, configService, wecomApi);
  return { service, prisma, configService, wecomApi };
}

const CRED = { WX_WORK_CORP_ID: 'corp', WX_WORK_SECRET: 'sec' };

describe('LiveCodeService.createWithWecom', () => {
  it('无凭证：仅落库，qrUrl 留空待生成', async () => {
    const { service, prisma, wecomApi } = createService({});
    prisma.liveCode.create.mockResolvedValue({ id: 'lc1' });

    await service.createWithWecom({ name: '618 包裹卡', memberUserids: ['zhangsan'] }, 'admin1');

    expect(wecomApi.addContactWay).not.toHaveBeenCalled();
    expect(prisma.liveCode.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          name: '618 包裹卡',
          qrUrl: '',
          contactWayConfigId: '',
          createdById: 'admin1',
        }),
      }),
    );
  });

  it('有凭证：调企微建码（多人 type=2）并落库 configId/qrUrl', async () => {
    const { service, prisma, wecomApi } = createService(CRED);
    prisma.liveCode.create.mockResolvedValue({ id: 'lc1' });

    const created = await service.createWithWecom(
      { name: '门店立牌', memberUserids: ['a', 'b'], autoTags: [{ name: '来自门店' }] },
      'admin1',
    );

    expect(created).toEqual({ id: 'lc1' });
    expect(wecomApi.addContactWay).toHaveBeenCalledWith(
      'TK',
      expect.objectContaining({ type: 2, scene: 2, user: ['a', 'b'] }),
    );
    expect(wecomApi.getContactWay).toHaveBeenCalledWith('TK', 'cfg_new');
    expect(prisma.liveCode.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          contactWayConfigId: 'cfg_new',
          qrUrl: 'https://qr',
          autoTags: [{ name: '来自门店' }],
        }),
      }),
    );
  });

  it('有凭证但查询二维码失败：回删企微配置防孤儿并抛错', async () => {
    const { service, prisma, wecomApi } = createService(CRED);
    wecomApi.getContactWay.mockRejectedValueOnce(new Error('qr fetch failed'));

    await expect(
      service.createWithWecom({ name: 'x', memberUserids: ['a'] }, 'admin1'),
    ).rejects.toThrow('qr fetch failed');

    expect(wecomApi.delContactWay).toHaveBeenCalledWith('TK', 'cfg_new');
    expect(prisma.liveCode.create).not.toHaveBeenCalled();
  });

  it('state 自动生成：lc_ 前缀 + 唯一', async () => {
    const { service, prisma } = createService({});
    prisma.liveCode.findUnique.mockResolvedValue(null);
    prisma.liveCode.create.mockResolvedValue({ id: 'lc1' });

    await service.createWithWecom({ name: 'x' }, undefined);

    const state = prisma.liveCode.create.mock.calls[0][0].data.state;
    expect(state).toMatch(/^lc_[0-9a-z]{6}$/);
  });
});

describe('LiveCodeService.updateWithWecom', () => {
  const before = {
    id: 'lc1',
    name: '旧名',
    state: 'lc_abc123',
    contactWayConfigId: 'cfg_old',
    memberUserids: ['a'],
    status: 'ACTIVE',
  };

  it('有凭证 + 接待成员变更：调 update_contact_way（码面不变）', async () => {
    const { service, prisma, wecomApi } = createService(CRED);
    prisma.liveCode.findUnique.mockResolvedValue(before);
    prisma.liveCode.update.mockResolvedValue({ ...before, memberUserids: ['x', 'y'] });

    await service.updateWithWecom('lc1', { memberUserids: ['x', 'y'] }, 'admin1');

    expect(wecomApi.updateContactWay).toHaveBeenCalledWith(
      'TK',
      expect.objectContaining({
        configId: 'cfg_old',
        type: 2,
        state: 'lc_abc123',
        user: ['x', 'y'],
      }),
    );
  });

  it('企微更新失败：抛错不落库（防止本地与企微侧不一致）', async () => {
    const { service, prisma, wecomApi } = createService(CRED);
    prisma.liveCode.findUnique.mockResolvedValue(before);
    wecomApi.updateContactWay.mockRejectedValueOnce(new Error('wecom down'));

    await expect(
      service.updateWithWecom('lc1', { memberUserids: ['x'] }, 'admin1'),
    ).rejects.toThrow('wecom down');
    expect(prisma.liveCode.update).not.toHaveBeenCalled();
  });

  it('仅改名称：不动企微', async () => {
    const { service, prisma, wecomApi } = createService(CRED);
    prisma.liveCode.findUnique.mockResolvedValue(before);
    prisma.liveCode.update.mockResolvedValue(before);

    await service.updateWithWecom('lc1', { name: '新名' }, 'admin1');

    expect(wecomApi.updateContactWay).not.toHaveBeenCalled();
    expect(prisma.liveCode.update).toHaveBeenCalled();
  });

  it('mock 行改成员：跳过企微调用，仅落本地', async () => {
    const { service, prisma, wecomApi } = createService(CRED);
    prisma.liveCode.findUnique.mockResolvedValue({
      ...before,
      contactWayConfigId: 'mock_cwc_0002',
    });
    prisma.liveCode.update.mockResolvedValue(before);

    await service.updateWithWecom('lc1', { memberUserids: ['x'] }, 'admin1');

    expect(wecomApi.updateContactWay).not.toHaveBeenCalled();
    expect(prisma.liveCode.update).toHaveBeenCalled();
  });
});

describe('LiveCodeService.setStatus', () => {
  const active = {
    id: 'lc1',
    name: 'x',
    state: 'lc_abc123',
    contactWayConfigId: 'cfg_old',
    memberUserids: ['a'],
    status: 'ACTIVE',
  };

  it('停用：先删企微配置成功才落库（失败抛错防假停用）', async () => {
    const { service, prisma, wecomApi } = createService(CRED);
    prisma.liveCode.findUnique.mockResolvedValue(active);

    await service.setStatus('lc1', 'DISABLED', 'admin1');

    expect(wecomApi.delContactWay).toHaveBeenCalledWith('TK', 'cfg_old');
    expect(prisma.liveCode.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'DISABLED' }) }),
    );
  });

  it('停用 mock 行：跳过企微调用，仅落本地状态', async () => {
    const { service, prisma, wecomApi } = createService(CRED);
    prisma.liveCode.findUnique.mockResolvedValue({
      ...active,
      contactWayConfigId: 'mock_cwc_0001',
    });

    await service.setStatus('lc1', 'DISABLED', 'admin1');

    expect(wecomApi.delContactWay).not.toHaveBeenCalled();
    expect(prisma.liveCode.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'DISABLED' }) }),
    );
  });

  it('停用失败：不落库', async () => {
    const { service, prisma, wecomApi } = createService(CRED);
    prisma.liveCode.findUnique.mockResolvedValue(active);
    wecomApi.delContactWay.mockRejectedValueOnce(new Error('del failed'));

    await expect(service.setStatus('lc1', 'DISABLED', 'admin1')).rejects.toThrow('del failed');
    expect(prisma.liveCode.update).not.toHaveBeenCalled();
  });

  it('启用：重新生成企微配置并更新 configId/qrUrl（码面变化）', async () => {
    const { service, prisma, wecomApi } = createService(CRED);
    prisma.liveCode.findUnique.mockResolvedValue({ ...active, status: 'DISABLED' });
    prisma.liveCode.update.mockResolvedValue(active);

    await service.setStatus('lc1', 'ACTIVE', 'admin1');

    expect(wecomApi.addContactWay).toHaveBeenCalledWith(
      'TK',
      expect.objectContaining({ state: 'lc_abc123', user: ['a'] }),
    );
    expect(prisma.liveCode.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'ACTIVE',
          contactWayConfigId: 'cfg_new',
          qrUrl: 'https://qr',
        }),
      }),
    );
  });
});

describe('LiveCodeService.attachAddCounts', () => {
  it('按 state 聚合归因 Contact 数并附到行', async () => {
    const { service, prisma } = createService({});
    prisma.contact.groupBy.mockResolvedValue([{ utmSource: 'lc_abc123', _count: { _all: 7 } }]);

    const out = await service.attachAddCounts([
      { id: '1', state: 'lc_abc123' },
      { id: '2', state: 'lc_none' },
    ]);

    expect(out[0].addedCount).toBe(7);
    expect(out[1].addedCount).toBe(0);
  });
});

describe('LiveCodeService 场景欢迎语模板（WELCOME_SCENE_TEMPLATES）', () => {
  function createSceneService(settingsMap: Record<string, string> = {}) {
    const prisma: any = {
      systemSetting: {
        upsert: vi.fn(async () => ({})),
        deleteMany: vi.fn(async () => ({ count: 0 })),
      },
      product: { findUnique: vi.fn(async () => null) },
      welcomeGiftPack: { findUnique: vi.fn(async () => null) },
      couponTemplate: { findUnique: vi.fn(async () => null) },
    };
    const settings: any = {
      get: vi.fn((key: string) => settingsMap[key]),
      reload: vi.fn(async () => undefined),
    };
    const wecomApi: any = {};
    return {
      service: new LiveCodeService(prisma, settings, wecomApi),
      prisma,
      settings,
    };
  }

  it('读取已存模板并解析', async () => {
    const { service } = createSceneService({
      WELCOME_SCENE_TEMPLATES: JSON.stringify({
        EMPLOYEE_ONLINE: { text: '线上欢迎', card: null },
        DIRECT_CARD: { text: '', card: { kind: 'SKIN' } },
      }),
    });
    const res = await service.getWelcomeSceneTemplates();
    expect(res.templates).toEqual({
      EMPLOYEE_ONLINE: { text: '线上欢迎', card: null },
      DIRECT_CARD: { text: null, card: { kind: 'SKIN' } },
    });
  });

  it('未配置 → 空对象', async () => {
    const { service } = createSceneService({});
    expect(await service.getWelcomeSceneTemplates()).toEqual({ templates: {} });
  });

  it('保存：规范化 text/card 并 upsert group=channel + reload', async () => {
    const { service, prisma, settings } = createSceneService();
    await service.saveWelcomeSceneTemplates({
      templates: {
        EMPLOYEE_ONLINE: { text: ' 线上文案 ', card: { kind: 'SKIN' } },
        DIRECT_CARD: { text: '   ', card: null },
      },
    });
    expect(prisma.systemSetting.upsert).toHaveBeenCalledWith({
      where: { key: 'WELCOME_SCENE_TEMPLATES' },
      update: {
        value: JSON.stringify({
          EMPLOYEE_ONLINE: { text: '线上文案', card: { kind: 'SKIN' } },
        }),
        group: 'channel',
      },
      create: {
        key: 'WELCOME_SCENE_TEMPLATES',
        value: JSON.stringify({
          EMPLOYEE_ONLINE: { text: '线上文案', card: { kind: 'SKIN' } },
        }),
        isSecret: false,
        group: 'channel',
      },
    });
    expect(settings.reload).toHaveBeenCalledTimes(1);
  });

  it('全部留空 → 删除 setting（跟随全局默认）', async () => {
    const { service, prisma, settings } = createSceneService();
    await service.saveWelcomeSceneTemplates({
      templates: {
        EMPLOYEE_ONLINE: { text: '', card: null },
        DIRECT_CARD: { text: null, card: null },
      },
    });
    expect(prisma.systemSetting.upsert).not.toHaveBeenCalled();
    expect(prisma.systemSetting.deleteMany).toHaveBeenCalledWith({
      where: { key: 'WELCOME_SCENE_TEMPLATES' },
    });
    expect(settings.reload).toHaveBeenCalledTimes(1);
  });

  it('保存时校验卡型资源：PRODUCT 商品不存在 / WELCOME_GIFT 礼包不存在则抛错', async () => {
    const { service } = createSceneService();
    await expect(
      service.saveWelcomeSceneTemplates({
        templates: { EMPLOYEE_ONLINE: { card: { kind: 'PRODUCT', productId: 'p404' } } },
      }),
    ).rejects.toThrow('欢迎商品卡绑定的商品不存在');
    await expect(
      service.saveWelcomeSceneTemplates({
        templates: {
          DIRECT_CARD: { card: { kind: 'WELCOME_GIFT', welcomeGiftPackId: 'pack404' } },
        },
      }),
    ).rejects.toThrow('绑定的新人礼活动不存在');
  });
});

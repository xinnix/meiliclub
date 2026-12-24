import { describe, expect, it, vi } from 'vitest';
import {
  buildDefaultRoomBaseName,
  isAutoRoomChatName,
  parseGroupChatDetail,
  StoreGroupCodeService,
  summarizeGroupChats,
} from './store-group-code.service';

const CRED = { WX_WORK_CORP_ID: 'corp', WX_WORK_SECRET: 'sec' };

function createService(config: Record<string, string> = CRED) {
  const prisma: any = {
    store: { findUnique: vi.fn(), findMany: vi.fn(async () => []) },
    storeStaff: { findMany: vi.fn(async () => []) },
    storeGroupCode: {
      findUnique: vi.fn(async () => null),
      findMany: vi.fn(async () => []),
      create: vi.fn(async ({ data }: any) => ({ id: 'gc_new', ...data })),
      update: vi.fn(async ({ data }: any) => ({ id: 'gc_1', ...data })),
      delete: vi.fn(async () => ({ id: 'gc_1' })),
    },
    storeGroupChat: {
      findMany: vi.fn(async () => []),
      create: vi.fn(async ({ data }: any) => ({ id: 'chat_row', ...data })),
      update: vi.fn(async ({ data }: any) => ({ id: 'chat_row', ...data })),
      delete: vi.fn(async () => ({ id: 'chat_row' })),
    },
  };
  const settings: any = { get: vi.fn((key: string) => config[key]) };
  const wecom: any = {
    getAccessToken: vi.fn(async () => 'TK'),
    listGroupChats: vi.fn(async () => ({ group_chat_list: [], next_cursor: '' })),
    getGroupChat: vi.fn(),
    addJoinWay: vi.fn(async () => ({ config_id: 'jw_new' })),
    getJoinWay: vi.fn(async () => ({
      join_way: { config_id: 'jw_new', qr_code: 'https://qr/join.png' },
    })),
    updateJoinWay: vi.fn(async () => ({ errcode: 0 })),
    delJoinWay: vi.fn(async () => ({ errcode: 0 })),
  };
  const service = new StoreGroupCodeService(prisma, settings, wecom);
  return { service, prisma, settings, wecom };
}

function chatDetail(chatId: string, name: string, owner = 'emp1', internal = 2, external = 3) {
  const memberList = [
    ...Array.from({ length: internal }, () => ({ userid: 'emp1', type: 1 })),
    ...Array.from({ length: external }, () => ({ userid: 'wm_x', type: 2 })),
  ];
  return {
    group_chat: {
      chat_id: chatId,
      name,
      owner,
      create_time: 1700000000,
      member_list: memberList,
    },
  };
}

const STORE = { id: 'st1', name: '滨江店', deletedAt: null };

describe('StoreGroupCodeService.create', () => {
  it('成功：add_join_way → get_join_way 取二维码 → 落库并写种子群行', async () => {
    const { service, prisma, wecom } = createService();
    prisma.store.findUnique.mockResolvedValue(STORE);
    wecom.getGroupChat.mockImplementation(async (_tk: string, chatId: string) =>
      chatDetail(chatId, `种子群-${chatId}`),
    );

    const result = await service.createWithWecom(
      { storeId: 'st1', seedChatIds: ['c1', 'c2'] },
      'admin1',
    );

    const addArgs = wecom.addJoinWay.mock.calls[0][1];
    expect(addArgs).toMatchObject({
      scene: 2,
      autoCreateRoom: true,
      roomBaseName: '滨江店福利群',
      roomBaseId: 1,
      chatIdList: ['c1', 'c2'],
    });
    expect(addArgs.state).toMatch(/^gc_[0-9a-z]{6}$/);
    expect(wecom.getJoinWay).toHaveBeenCalledWith('TK', 'jw_new');

    const data = prisma.storeGroupCode.create.mock.calls[0][0].data;
    expect(data).toMatchObject({
      storeId: 'st1',
      name: '滨江店客户群',
      joinWayConfigId: 'jw_new',
      qrUrl: 'https://qr/join.png',
      autoCreateRoom: true,
      seedChatIds: ['c1', 'c2'],
      status: 'ACTIVE',
      createdById: 'admin1',
      updatedById: 'admin1',
    });
    expect(data.chats.create).toHaveLength(2);
    expect(data.chats.create[0]).toMatchObject({
      chatId: 'c1',
      isSeed: true,
      name: '种子群-c1',
      ownerUserid: 'emp1',
      memberCount: 5,
      customerCount: 3,
      status: 'NORMAL',
    });
    expect(result.id).toBe('gc_new');
  });

  it('种子群校验：空数组 / 超过 5 个 / 重复均拒绝且不调企微', async () => {
    const { service, prisma, wecom } = createService();
    prisma.store.findUnique.mockResolvedValue(STORE);

    await expect(
      service.createWithWecom({ storeId: 'st1', seedChatIds: [] }),
    ).rejects.toMatchObject({
      errorCode: 'GROUPCODE_SEED_CHAT_INVALID',
    });
    await expect(
      service.createWithWecom({ storeId: 'st1', seedChatIds: ['a', 'b', 'c', 'd', 'e', 'f'] }),
    ).rejects.toMatchObject({ errorCode: 'GROUPCODE_SEED_CHAT_INVALID' });
    await expect(
      service.createWithWecom({ storeId: 'st1', seedChatIds: ['a', 'a'] }),
    ).rejects.toMatchObject({ errorCode: 'GROUPCODE_SEED_CHAT_DUPLICATE' });
    expect(wecom.addJoinWay).not.toHaveBeenCalled();
  });

  it('门店不存在 / 已有配置 拒绝', async () => {
    const { service, prisma } = createService();
    prisma.store.findUnique.mockResolvedValueOnce(null);
    await expect(
      service.createWithWecom({ storeId: 'st_missing', seedChatIds: ['c1'] }),
    ).rejects.toMatchObject({ errorCode: 'GROUPCODE_STORE_NOT_FOUND' });

    prisma.store.findUnique.mockResolvedValue(STORE);
    prisma.storeGroupCode.findUnique.mockImplementation(async ({ where }: any) =>
      where.storeId ? { id: 'gc_exist' } : null,
    );
    await expect(
      service.createWithWecom({ storeId: 'st1', seedChatIds: ['c1'] }),
    ).rejects.toMatchObject({ errorCode: 'GROUPCODE_STORE_ALREADY_CONFIGURED' });
  });

  it('get_join_way 失败：回删 add_join_way 配置并抛错，不落库', async () => {
    const { service, prisma, wecom } = createService();
    prisma.store.findUnique.mockResolvedValue(STORE);
    wecom.getJoinWay.mockRejectedValueOnce(new Error('qr fetch failed'));

    await expect(service.createWithWecom({ storeId: 'st1', seedChatIds: ['c1'] })).rejects.toThrow(
      'qr fetch failed',
    );
    expect(wecom.delJoinWay).toHaveBeenCalledWith('TK', 'jw_new');
    expect(prisma.storeGroupCode.create).not.toHaveBeenCalled();
  });

  it('企微未配置：直接抛错', async () => {
    const { service, prisma, wecom } = createService({});
    prisma.store.findUnique.mockResolvedValue(STORE);
    await expect(
      service.createWithWecom({ storeId: 'st1', seedChatIds: ['c1'] }),
    ).rejects.toMatchObject({
      errorCode: 'GROUPCODE_WECOM_NOT_CONFIGURED',
    });
    expect(wecom.addJoinWay).not.toHaveBeenCalled();
  });
});

describe('StoreGroupCodeService.update', () => {
  const before = {
    id: 'gc_1',
    storeId: 'st1',
    name: '旧配置名',
    state: 'gc_abc123',
    joinWayConfigId: 'jw_old',
    qrUrl: 'https://qr/old.png',
    remark: null,
    autoCreateRoom: true,
    roomBaseName: '滨江店福利群',
    roomBaseId: 1,
    seedChatIds: ['c1'],
    status: 'ACTIVE',
  };

  it('企微字段变更：update_join_way 全量覆盖传参 + get_join_way 刷新 qrUrl', async () => {
    const { service, prisma, wecom } = createService();
    prisma.storeGroupCode.findUnique.mockResolvedValue(before);
    prisma.storeGroupChat.findMany.mockResolvedValue([{ id: 'row1', chatId: 'c1', isSeed: true }]);
    wecom.getGroupChat.mockImplementation(async (_tk: string, chatId: string) =>
      chatDetail(chatId, `群-${chatId}`),
    );
    wecom.getJoinWay.mockResolvedValue({
      join_way: { config_id: 'jw_old', qr_code: 'https://qr/refreshed.png' },
    });

    await service.updateWithWecom(
      'gc_1',
      { seedChatIds: ['c1', 'c2'], roomBaseName: '新前缀', roomBaseId: 5 },
      'admin2',
    );

    expect(wecom.updateJoinWay).toHaveBeenCalledWith('TK', {
      configId: 'jw_old',
      scene: 2,
      remark: undefined,
      autoCreateRoom: true,
      roomBaseName: '新前缀',
      roomBaseId: 5,
      chatIdList: ['c1', 'c2'],
      state: 'gc_abc123',
    });
    expect(wecom.getJoinWay).toHaveBeenCalledWith('TK', 'jw_old');

    const updateData = prisma.storeGroupCode.update.mock.calls[0][0].data;
    expect(updateData).toMatchObject({
      roomBaseName: '新前缀',
      roomBaseId: 5,
      seedChatIds: ['c1', 'c2'],
      qrUrl: 'https://qr/refreshed.png',
      updatedById: 'admin2',
    });
    // 种子群同步：c1 保留更新、c2 新增
    expect(prisma.storeGroupChat.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'row1' } }),
    );
    expect(prisma.storeGroupChat.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ chatId: 'c2', isSeed: true, storeGroupCodeId: 'gc_1' }),
      }),
    );
  });

  it('仅改名称：不调企微，只更新本地', async () => {
    const { service, prisma, wecom } = createService();
    prisma.storeGroupCode.findUnique.mockResolvedValue(before);

    await service.updateWithWecom('gc_1', { name: '新名称' }, 'admin2');

    expect(wecom.updateJoinWay).not.toHaveBeenCalled();
    expect(wecom.getJoinWay).not.toHaveBeenCalled();
    expect(prisma.storeGroupCode.update.mock.calls[0][0].data.name).toBe('新名称');
  });

  it('停用：del_join_way；删除失败抛错不落库', async () => {
    const { service, prisma, wecom } = createService();
    prisma.storeGroupCode.findUnique.mockResolvedValue(before);
    await service.setStatus('gc_1', 'DISABLED', 'admin2');
    expect(wecom.delJoinWay).toHaveBeenCalledWith('TK', 'jw_old');
    expect(prisma.storeGroupCode.update.mock.calls[0][0].data.status).toBe('DISABLED');

    const failCase = createService();
    failCase.prisma.storeGroupCode.findUnique.mockResolvedValue(before);
    failCase.wecom.delJoinWay.mockRejectedValueOnce(new Error('del failed'));
    await expect(failCase.service.setStatus('gc_1', 'DISABLED')).rejects.toThrow('del failed');
    expect(failCase.prisma.storeGroupCode.update).not.toHaveBeenCalled();
  });

  it('重新启用：重新 add_join_way + get_join_way 生成新配置与二维码', async () => {
    const { service, prisma, wecom } = createService();
    prisma.storeGroupCode.findUnique.mockResolvedValue({
      ...before,
      status: 'DISABLED',
      joinWayConfigId: 'jw_deleted',
    });
    wecom.addJoinWay.mockResolvedValueOnce({ config_id: 'jw_recreated' });
    wecom.getJoinWay.mockResolvedValueOnce({
      join_way: { config_id: 'jw_recreated', qr_code: 'https://qr/new.png' },
    });

    await service.setStatus('gc_1', 'ACTIVE', 'admin2');

    expect(wecom.addJoinWay).toHaveBeenCalledWith(
      'TK',
      expect.objectContaining({
        scene: 2,
        autoCreateRoom: true,
        roomBaseName: '滨江店福利群',
        roomBaseId: 1,
        chatIdList: ['c1'],
        state: 'gc_abc123',
      }),
    );
    expect(prisma.storeGroupCode.update.mock.calls[0][0].data).toMatchObject({
      status: 'ACTIVE',
      joinWayConfigId: 'jw_recreated',
      qrUrl: 'https://qr/new.png',
    });
  });
});

describe('StoreGroupCodeService.remove', () => {
  it('删除：尽力 del_join_way 并删除本地（级联群行）', async () => {
    const { service, prisma, wecom } = createService();
    prisma.storeGroupCode.findUnique.mockResolvedValue({
      id: 'gc_1',
      joinWayConfigId: 'jw_1',
    });
    await service.remove('gc_1');
    expect(wecom.delJoinWay).toHaveBeenCalledWith('TK', 'jw_1');
    expect(prisma.storeGroupCode.delete).toHaveBeenCalledWith({ where: { id: 'gc_1' } });
  });

  it('企微侧删除失败不阻断本地删除', async () => {
    const { service, prisma, wecom } = createService();
    prisma.storeGroupCode.findUnique.mockResolvedValue({
      id: 'gc_1',
      joinWayConfigId: 'jw_1',
    });
    wecom.delJoinWay.mockRejectedValueOnce(new Error('errcode 41044'));
    await service.remove('gc_1');
    expect(prisma.storeGroupCode.delete).toHaveBeenCalledWith({ where: { id: 'gc_1' } });
  });
});

describe('StoreGroupCodeService.syncOne', () => {
  const config = {
    id: 'gc_1',
    storeId: 'st1',
    state: 'gc_abc123',
    joinWayConfigId: 'jw_1',
    roomBaseName: '滨江店福利群',
    roomBaseId: 1,
    seedChatIds: ['s1'],
    status: 'ACTIVE',
  };

  it('归属规则：种子群刷新 + 群名命中「前缀+序号」的自动群归入 + 旧自动群失配标记 DISMISSED', async () => {
    const { service, prisma, wecom } = createService();
    prisma.storeGroupCode.findUnique.mockResolvedValue(config);
    prisma.storeStaff.findMany.mockResolvedValue([
      { id: 'x1', name: '张三', employee: { name: '张三', wecomUserid: 'emp1' } },
    ]);
    wecom.listGroupChats.mockResolvedValue({
      group_chat_list: [{ chat_id: 's1' }, { chat_id: 'auto1' }, { chat_id: 'other1' }],
      next_cursor: '',
    });
    wecom.getGroupChat.mockImplementation(async (_tk: string, chatId: string) => {
      if (chatId === 's1') return chatDetail('s1', '种子群', 'emp1', 2, 3);
      if (chatId === 'auto1') return chatDetail('auto1', '滨江店福利群2', 'emp1', 4, 40);
      return chatDetail('other1', '别的门店群', 'emp1', 1, 2);
    });
    prisma.storeGroupChat.findMany
      .mockResolvedValueOnce([
        {
          id: 'r_seed',
          chatId: 's1',
          isSeed: true,
          status: 'NORMAL',
          memberCount: 1,
          customerCount: 0,
        },
        {
          id: 'r_auto',
          chatId: 'auto1',
          isSeed: false,
          status: 'NORMAL',
          memberCount: 2,
          customerCount: 1,
        },
        {
          id: 'r_old',
          chatId: 'auto_old',
          isSeed: false,
          status: 'NORMAL',
          memberCount: 10,
          customerCount: 5,
        },
      ])
      .mockResolvedValue([
        { status: 'NORMAL', memberCount: 5, customerCount: 3 },
        { status: 'NORMAL', memberCount: 44, customerCount: 40 },
        { status: 'DISMISSED', memberCount: 10, customerCount: 5 },
      ]);

    const res = await service.syncOne('gc_1');

    // 种子群刷新为正常
    expect(prisma.storeGroupChat.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'r_seed' },
        data: expect.objectContaining({ status: 'NORMAL', memberCount: 5, customerCount: 3 }),
      }),
    );
    // 命中启发式的 auto1 刷新归入本配置
    expect(prisma.storeGroupChat.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'r_auto' },
        data: expect.objectContaining({ isSeed: false, memberCount: 44, customerCount: 40 }),
      }),
    );
    // 未命中的 other1 不落库
    expect(prisma.storeGroupChat.create).not.toHaveBeenCalled();
    // 旧自动群失配 → DISMISSED
    expect(prisma.storeGroupChat.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'r_old' },
        data: { status: 'DISMISSED', syncedAt: expect.any(Date) },
      }),
    );
    expect(res).toMatchObject({
      synced: 3,
      chatCount: 2,
      totalMembers: 49,
      totalCustomers: 43,
      dismissedCount: 1,
    });
  });

  it('种子群 get 失败：标记 DISMISSED', async () => {
    const { service, prisma, wecom } = createService();
    prisma.storeGroupCode.findUnique.mockResolvedValue(config);
    prisma.storeStaff.findMany.mockResolvedValue([]);
    wecom.getGroupChat.mockRejectedValueOnce(new Error('chat not found'));
    prisma.storeGroupChat.findMany
      .mockResolvedValueOnce([
        {
          id: 'r_seed',
          chatId: 's1',
          isSeed: true,
          status: 'NORMAL',
          memberCount: 5,
          customerCount: 3,
        },
      ])
      .mockResolvedValue([{ status: 'DISMISSED', memberCount: 5, customerCount: 3 }]);

    const res = await service.syncOne('gc_1');

    expect(prisma.storeGroupChat.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'r_seed' },
        data: { isSeed: true, status: 'DISMISSED', syncedAt: expect.any(Date) },
      }),
    );
    expect(wecom.listGroupChats).not.toHaveBeenCalled();
    expect(res).toMatchObject({ synced: 1, chatCount: 0, dismissedCount: 1 });
  });
});

describe('StoreGroupCodeService.listCandidateChats', () => {
  it('按门店在职员工聚合 userid：返回绑定统计与候选群详情', async () => {
    const { service, prisma, wecom } = createService();
    prisma.store.findUnique.mockResolvedValue(STORE);
    prisma.storeStaff.findMany.mockResolvedValue([
      { id: 'x1', name: '张三', employee: { name: '张三', wecomUserid: 'emp1' } },
      { id: 'x2', name: '李四', employee: { name: '李四', wecomUserid: 'emp2' } },
      { id: 'x3', name: '王五', employee: null },
      { id: 'x4', name: '赵六', employee: { name: '赵六', wecomUserid: 'emp1' } },
    ]);
    wecom.listGroupChats.mockResolvedValue({
      group_chat_list: [{ chat_id: 'c1' }, { chat_id: 'c2' }],
      next_cursor: '',
    });
    wecom.getGroupChat.mockImplementation(async (_tk: string, chatId: string) =>
      chatId === 'c1'
        ? chatDetail('c1', '滨江店福利群', 'emp1', 2, 3)
        : chatDetail('c2', '员工内部群', 'emp2', 4, 0),
    );

    const res = await service.listCandidateChats('st1');

    expect(res.staffUserids).toEqual(['emp1', 'emp2']);
    expect(res.staffSummary).toEqual({ activeCount: 4, boundCount: 3, unboundCount: 1 });
    expect(res.staff).toEqual([
      { name: '张三', wecomUserid: 'emp1' },
      { name: '李四', wecomUserid: 'emp2' },
    ]);
    expect(wecom.listGroupChats).toHaveBeenCalledWith(
      'TK',
      expect.objectContaining({ limit: 1000, ownerUserids: ['emp1', 'emp2'] }),
    );
    expect(res.chats).toHaveLength(2);
    expect(res.chats[0]).toMatchObject({
      chatId: 'c1',
      name: '滨江店福利群',
      owner: 'emp1',
      ownerName: '张三',
      memberCount: 5,
      customerCount: 3,
    });
  });

  it('绑定员工超 100 人：按 ≤100 分批调用 groupchat/list', async () => {
    const { service, prisma, wecom } = createService();
    prisma.store.findUnique.mockResolvedValue(STORE);
    prisma.storeStaff.findMany.mockResolvedValue(
      Array.from({ length: 101 }, (_, i) => ({
        id: `x${i}`,
        name: `员工${i}`,
        employee: { name: `员工${i}`, wecomUserid: `emp${i}` },
      })),
    );

    await service.listCandidateChats('st1');

    expect(wecom.listGroupChats).toHaveBeenCalledTimes(2);
    expect(wecom.listGroupChats.mock.calls[0][1].ownerUserids).toHaveLength(100);
    expect(wecom.listGroupChats.mock.calls[1][1].ownerUserids).toHaveLength(1);
  });

  it('无绑定员工：不调企微，返回空候选 + 未绑定提示', async () => {
    const { service, prisma, wecom } = createService();
    prisma.store.findUnique.mockResolvedValue(STORE);
    prisma.storeStaff.findMany.mockResolvedValue([{ id: 'x1', name: '张三', employee: null }]);

    const res = await service.listCandidateChats('st1');

    expect(wecom.listGroupChats).not.toHaveBeenCalled();
    expect(res.chats).toEqual([]);
    expect(res.staffSummary).toEqual({ activeCount: 1, boundCount: 0, unboundCount: 1 });
  });
});

describe('纯函数工具', () => {
  it('isAutoRoomChatName：前缀 + 数字序号命中，其余不命中', () => {
    expect(isAutoRoomChatName('滨江店福利群2', '滨江店福利群')).toBe(true);
    expect(isAutoRoomChatName('滨江店福利群 12', '滨江店福利群')).toBe(true);
    expect(isAutoRoomChatName('滨江店福利群', '滨江店福利群')).toBe(false);
    expect(isAutoRoomChatName('滨江店福利群VIP', '滨江店福利群')).toBe(false);
    expect(isAutoRoomChatName('别的群2', '滨江店福利群')).toBe(false);
    expect(isAutoRoomChatName(null, '滨江店福利群')).toBe(false);
  });

  it('parseGroupChatDetail：外部客户数 = type=2 成员数，总数 = member_list.length', () => {
    const parsed = parseGroupChatDetail(chatDetail('c1', '群A', 'emp1', 3, 7));
    expect(parsed).toMatchObject({
      chatId: 'c1',
      name: '群A',
      ownerUserid: 'emp1',
      memberCount: 10,
      customerCount: 7,
    });
    expect(parseGroupChatDetail({})).toBeNull();
  });

  it('buildDefaultRoomBaseName：默认「门店名+福利群」且 ≤40 字符', () => {
    expect(buildDefaultRoomBaseName('滨江店')).toBe('滨江店福利群');
    expect(
      Array.from(buildDefaultRoomBaseName('超长门店名'.repeat(20))).length,
    ).toBeLessThanOrEqual(40);
  });

  it('summarizeGroupChats：只统计 NORMAL 群', () => {
    expect(
      summarizeGroupChats([
        { status: 'NORMAL', memberCount: 10, customerCount: 8 },
        { status: 'DISMISSED', memberCount: 99, customerCount: 99 },
      ]),
    ).toEqual({ chatCount: 1, totalMembers: 10, totalCustomers: 8 });
  });
});

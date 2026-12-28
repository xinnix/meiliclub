import { describe, expect, it, vi } from 'vitest';
import {
  AcquisitionLinkService,
  buildAttributedUrl,
  buildWecomProfileScheme,
  parseUtc8DayRange,
} from './acquisition-link.service';

function makeService(overrides: Record<string, any> = {}) {
  const acquisitionLink = {
    findUnique: vi.fn(async () => null),
    findMany: vi.fn(async () => []),
    count: vi.fn(async () => 0),
    create: vi.fn(async (args: any) => ({ id: 'al_new', ...args.data })),
    update: vi.fn(async (args: any) => ({ id: args.where.id, ...args.data })),
    ...overrides.acquisitionLink,
  };
  const employee = {
    findMany: vi.fn(async () => []),
    count: vi.fn(async () => 0),
    groupBy: vi.fn(async () => []),
    ...overrides.employee,
  };
  const wecomDepartment = {
    findMany: vi.fn(async () => []),
    ...overrides.wecomDepartment,
  };
  const contact = {
    findMany: vi.fn(async () => []),
    ...overrides.contact,
  };
  const prisma: any = { acquisitionLink, employee, wecomDepartment, contact };
  const settings: any = {
    get: vi.fn((k: string) =>
      k === 'WX_WORK_CORP_ID' ? 'corp_1' : k === 'WX_WORK_SECRET' ? 'sec_1' : undefined,
    ),
    ...overrides.settings,
  };
  const wecomApi: any = {
    getAccessToken: vi.fn(async () => 'token_1'),
    createAcquisitionLink: vi.fn(async () => ({
      link: { link_id: 'lnk_1', link_name: '双十二活动', url: 'https://work.weixin.qq.com/a' },
    })),
    updateAcquisitionLink: vi.fn(async () => ({ errcode: 0, errmsg: 'ok' })),
    deleteAcquisitionLink: vi.fn(async () => ({ errcode: 0 })),
    getAcquisitionLink: vi.fn(async () => ({
      link: { link_id: 'lnk_1', link_name: '双十二活动', url: 'https://work.weixin.qq.com/fresh' },
    })),
    listAcquisitionLinks: vi.fn(async () => ({ link_id_list: [], next_cursor: '' })),
    getAcquisitionCustomers: vi.fn(async () => ({ customer_list: [], next_cursor: '' })),
    getAcquisitionStatistic: vi.fn(async () => ({
      click_link_customer_cnt: 10,
      new_customer_cnt: 3,
    })),
    getAcquisitionQuota: vi.fn(async () => ({ total: 100, balance: 18, quota_list: [] })),
    ...overrides.wecomApi,
  };
  const service = new AcquisitionLinkService(prisma, settings, wecomApi);
  return {
    service,
    prisma,
    settings,
    wecomApi,
    acquisitionLink,
    employee,
    wecomDepartment,
    contact,
  };
}

const ACTIVE_RECORD = {
  id: 'al1',
  linkId: 'lnk_1',
  linkName: '双十二活动',
  url: 'https://work.weixin.qq.com/a',
  customerChannel: 'ca_ab12cd',
  campaignName: '双十二投放',
  skipVerify: true,
  markSource: true,
  rangeUserids: ['u1'],
  rangeDeptIds: [],
  priorityType: null,
  priorityUserids: null,
  status: 'ACTIVE',
  statusReason: null,
};

describe('获客链接工具函数', () => {
  it('buildAttributedUrl：无 ? 用 ?，已有 ? 用 &', () => {
    expect(buildAttributedUrl('https://a.com/x', 'ca_ab12cd')).toBe(
      'https://a.com/x?customer_channel=ca_ab12cd',
    );
    expect(buildAttributedUrl('https://a.com/x?a=1', 'ca_ab12cd')).toBe(
      'https://a.com/x?a=1&customer_channel=ca_ab12cd',
    );
  });

  it('buildWecomProfileScheme：urlencode 归因链接', () => {
    const url = 'https://a.com/x?customer_channel=ca_ab12cd';
    expect(buildWecomProfileScheme(url)).toBe(`weixin://biz/ww/profile/${encodeURIComponent(url)}`);
  });

  it('parseUtc8DayRange：合法区间返回 UTC+8 日边界秒级时间戳', () => {
    const r = parseUtc8DayRange('2026-12-20', '2026-12-24', new Date('2026-12-24T02:00:00Z'));
    expect(r.days).toBe(5);
    expect(r.startTime).toBe(Math.floor(new Date('2026-12-20T00:00:00+08:00').getTime() / 1000));
    expect(r.endTime).toBe(Math.floor(new Date('2026-12-24T23:59:59+08:00').getTime() / 1000));
  });

  it('parseUtc8DayRange：格式错误 / 超过 30 天 / 早于 180 天均报错', () => {
    expect(() => parseUtc8DayRange('2026/12/20', '2026-12-24')).toThrow(/YYYY-MM-DD/);
    expect(() => parseUtc8DayRange('2026-12-24', '2026-12-20')).toThrow(/不能早于/);
    expect(() =>
      parseUtc8DayRange('2026-11-01', '2026-12-24', new Date('2026-12-24T02:00:00Z')),
    ).toThrow(/30 天/);
    expect(() =>
      parseUtc8DayRange('2026-01-01', '2026-01-05', new Date('2026-12-24T02:00:00Z')),
    ).toThrow(/180 天/);
  });
});

describe('AcquisitionLinkService.createLink', () => {
  it('成功：生成 ca_ 短码 → create_link → 落库（campaignName 默认同 linkName）', async () => {
    const { service, wecomApi, acquisitionLink, employee } = makeService({
      employee: { findMany: vi.fn(async () => [{ wecomUserid: 'u1' }]) },
    });

    const res = await service.createLink(
      {
        linkName: '双十二活动',
        rangeUserids: ['u1'],
        rangeDeptIds: [],
        skipVerify: true,
        markSource: true,
      },
      'admin1',
    );

    expect(acquisitionLink.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { customerChannel: expect.stringMatching(/^ca_[0-9a-z]{6}$/) },
      }),
    );
    expect(wecomApi.createAcquisitionLink).toHaveBeenCalledWith('token_1', {
      linkName: '双十二活动',
      range: { userList: ['u1'], departmentList: [] },
      skipVerify: true,
      markSource: true,
      priorityOption: undefined,
    });
    expect(acquisitionLink.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          linkId: 'lnk_1',
          url: 'https://work.weixin.qq.com/a',
          customerChannel: expect.stringMatching(/^ca_[0-9a-z]{6}$/),
          campaignName: '双十二活动',
          rangeUserids: ['u1'],
          createdById: 'admin1',
        }),
      }),
    );
    expect(res.id).toBe('al_new');
    expect(employee.findMany).toHaveBeenCalled();
  });

  it('range 为空 → 业务报错且不调企微', async () => {
    const { service, wecomApi } = makeService();
    await expect(
      service.createLink({
        linkName: 'x',
        rangeUserids: [],
        rangeDeptIds: [],
        skipVerify: true,
        markSource: true,
      }),
    ).rejects.toThrow(/接待范围不能为空/);
    expect(wecomApi.createAcquisitionLink).not.toHaveBeenCalled();
  });

  it('成员 userid 未在 Employee 建档 → 报错并列出缺失 userid', async () => {
    const { service, wecomApi } = makeService({
      employee: { findMany: vi.fn(async () => [{ wecomUserid: 'u1' }]) },
    });
    await expect(
      service.createLink({
        linkName: 'x',
        rangeUserids: ['u1', 'u_unknown'],
        rangeDeptIds: [],
        skipVerify: true,
        markSource: true,
      }),
    ).rejects.toThrow(/u_unknown/);
    expect(wecomApi.createAcquisitionLink).not.toHaveBeenCalled();
  });

  it('部门覆盖人数估算 >500 → 报错说明估算口径', async () => {
    const { service, wecomApi } = makeService({
      wecomDepartment: { findMany: vi.fn(async () => [{ deptId: 10 }]) },
      employee: { count: vi.fn(async () => 501), findMany: vi.fn(async () => []) },
    });
    await expect(
      service.createLink({
        linkName: 'x',
        rangeUserids: [],
        rangeDeptIds: [10],
        skipVerify: true,
        markSource: true,
      }),
    ).rejects.toThrow(/wecomDeptId.*估算.*500/);
    expect(wecomApi.createAcquisitionLink).not.toHaveBeenCalled();
  });

  it('priority_type=2 未指定优先成员 → 报错', async () => {
    const { service, wecomApi } = makeService({
      employee: { findMany: vi.fn(async () => [{ wecomUserid: 'u1' }]) },
    });
    await expect(
      service.createLink({
        linkName: 'x',
        rangeUserids: ['u1'],
        rangeDeptIds: [],
        skipVerify: true,
        markSource: true,
        priorityType: 2,
        priorityUserids: [],
      }),
    ).rejects.toThrow(/priority_type=2/);
    expect(wecomApi.createAcquisitionLink).not.toHaveBeenCalled();
  });

  it('企微 create_link 失败 → 不落脏行', async () => {
    const { service, acquisitionLink } = makeService({
      employee: { findMany: vi.fn(async () => [{ wecomUserid: 'u1' }]) },
      wecomApi: {
        createAcquisitionLink: vi.fn(async () => {
          throw new Error('企业微信 API 错误: api forbidden (errcode: 48002)');
        }),
      },
    });
    await expect(
      service.createLink({
        linkName: 'x',
        rangeUserids: ['u1'],
        rangeDeptIds: [],
        skipVerify: true,
        markSource: true,
      }),
    ).rejects.toThrow(/48002/);
    expect(acquisitionLink.create).not.toHaveBeenCalled();
  });

  it('落库失败 → 尽力回删企微链接并抛原错', async () => {
    const { service, wecomApi } = makeService({
      employee: { findMany: vi.fn(async () => [{ wecomUserid: 'u1' }]) },
      acquisitionLink: {
        create: vi.fn(async () => {
          throw new Error('db down');
        }),
      },
    });
    await expect(
      service.createLink({
        linkName: 'x',
        rangeUserids: ['u1'],
        rangeDeptIds: [],
        skipVerify: true,
        markSource: true,
      }),
    ).rejects.toThrow(/db down/);
    expect(wecomApi.deleteAcquisitionLink).toHaveBeenCalledWith('token_1', 'lnk_1');
  });

  it('未配置企微凭据 → 报错且不调企微', async () => {
    const { service, wecomApi } = makeService({
      settings: { get: vi.fn(() => '') },
      employee: { findMany: vi.fn(async () => [{ wecomUserid: 'u1' }]) },
    });
    await expect(
      service.createLink({
        linkName: 'x',
        rangeUserids: ['u1'],
        rangeDeptIds: [],
        skipVerify: true,
        markSource: true,
      }),
    ).rejects.toThrow(/企业微信未配置/);
    expect(wecomApi.createAcquisitionLink).not.toHaveBeenCalled();
  });
});

describe('AcquisitionLinkService.updateLink', () => {
  it('覆盖式传完整 range + 成功后 get 刷新 url/名称并落库', async () => {
    const { service, wecomApi, acquisitionLink } = makeService({
      acquisitionLink: { findUnique: vi.fn(async () => ACTIVE_RECORD) },
      employee: { findMany: vi.fn(async () => [{ wecomUserid: 'u1' }]) },
    });

    await service.updateLink('al1', { campaignName: '新活动备注' }, 'admin2');

    // 仅改本地活动备注：字段未变不调企微
    expect(wecomApi.updateAcquisitionLink).not.toHaveBeenCalled();
    expect(acquisitionLink.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'al1' },
        data: expect.objectContaining({ campaignName: '新活动备注', updatedById: 'admin2' }),
      }),
    );
  });

  it('修改链接名：update_link 覆盖式带当前完整 range，并刷新 url', async () => {
    const { service, wecomApi, acquisitionLink } = makeService({
      acquisitionLink: { findUnique: vi.fn(async () => ACTIVE_RECORD) },
      employee: { findMany: vi.fn(async () => [{ wecomUserid: 'u1' }]) },
    });

    await service.updateLink('al1', { linkName: '新名' }, 'admin2');

    expect(wecomApi.updateAcquisitionLink).toHaveBeenCalledWith('token_1', {
      linkId: 'lnk_1',
      linkName: '新名',
      range: { userList: ['u1'], departmentList: [] },
      skipVerify: true,
      markSource: true,
      priorityOption: undefined,
    });
    expect(wecomApi.getAcquisitionLink).toHaveBeenCalledWith('token_1', 'lnk_1');
    expect(acquisitionLink.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          linkName: '双十二活动',
          url: 'https://work.weixin.qq.com/fresh',
        }),
      }),
    );
  });

  it('DELETED 链接不能编辑', async () => {
    const { service } = makeService({
      acquisitionLink: {
        findUnique: vi.fn(async () => ({ ...ACTIVE_RECORD, status: 'DELETED' })),
      },
    });
    await expect(service.updateLink('al1', { linkName: 'x' })).rejects.toThrow(/已删除/);
  });

  it('priority_option 仅 type 1/2 时带；type=2 带 priority_userid_list', async () => {
    const { service, wecomApi } = makeService({
      acquisitionLink: {
        findUnique: vi.fn(async () => ({
          ...ACTIVE_RECORD,
          priorityType: 1,
          priorityUserids: null,
        })),
      },
      employee: { findMany: vi.fn(async () => [{ wecomUserid: 'u1' }]) },
    });
    await service.updateLink('al1', { priorityType: 2, priorityUserids: ['u1'] });
    expect(wecomApi.updateAcquisitionLink).toHaveBeenCalledWith(
      'token_1',
      expect.objectContaining({
        priorityOption: { priorityType: 2, priorityUseridList: ['u1'] },
      }),
    );
  });
});

describe('AcquisitionLinkService.removeLink', () => {
  it('企微 delete_link 异常（已删/404）不阻断本地标 DELETED', async () => {
    const { service, acquisitionLink, wecomApi } = makeService({
      acquisitionLink: { findUnique: vi.fn(async () => ACTIVE_RECORD) },
      wecomApi: {
        deleteAcquisitionLink: vi.fn(async () => {
          throw new Error('企业微信 API 错误: invalid link (errcode: 40007)');
        }),
      },
    });
    await service.removeLink('al1', 'admin3');
    expect(wecomApi.deleteAcquisitionLink).toHaveBeenCalledWith('token_1', 'lnk_1');
    expect(acquisitionLink.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'al1' },
        data: expect.objectContaining({ status: 'DELETED', statusReason: 'API_DELETE' }),
      }),
    );
  });

  it('已 DELETED 幂等返回不重复调用', async () => {
    const { service, wecomApi } = makeService({
      acquisitionLink: {
        findUnique: vi.fn(async () => ({ ...ACTIVE_RECORD, status: 'DELETED' })),
      },
    });
    await service.removeLink('al1');
    expect(wecomApi.deleteAcquisitionLink).not.toHaveBeenCalled();
  });
});

describe('AcquisitionLinkService.listLinks / mapRecord', () => {
  it('搜索落 linkName/campaignName/customerChannel，映射出归因 url 与范围摘要', async () => {
    const { service, acquisitionLink } = makeService({
      acquisitionLink: {
        findMany: vi.fn(async () => [ACTIVE_RECORD]),
        count: vi.fn(async () => 1),
      },
    });
    const res = await service.listLinks({
      page: 1,
      pageSize: 10,
      where: { search: { contains: '双十二' }, status: 'ACTIVE' },
    });
    expect(res.total).toBe(1);
    expect(res.items[0]).toMatchObject({
      attributedUrl: 'https://work.weixin.qq.com/a?customer_channel=ca_ab12cd',
      scheme: buildWecomProfileScheme('https://work.weixin.qq.com/a?customer_channel=ca_ab12cd'),
      rangeUserCount: 1,
      rangeDeptCount: 0,
      rangeSummary: '成员 1 人 + 部门 0 个',
    });
    const where = acquisitionLink.findMany.mock.calls[0][0].where;
    expect(where.OR).toEqual(
      expect.arrayContaining([
        { linkName: { contains: '双十二', mode: 'insensitive' } },
        { campaignName: { contains: '双十二', mode: 'insensitive' } },
        { customerChannel: { contains: '双十二', mode: 'insensitive' } },
      ]),
    );
    expect(where.status).toBe('ACTIVE');
  });
});

describe('AcquisitionLinkService.customers / statistic / quota / syncList', () => {
  it('customers：透传企微客户列表，补员工姓名与 Contact 映射（只读）', async () => {
    const { service, wecomApi } = makeService({
      acquisitionLink: { findUnique: vi.fn(async () => ACTIVE_RECORD) },
      employee: { findMany: vi.fn(async () => [{ name: '小王', wecomUserid: 'u1' }]) },
      contact: {
        findMany: vi.fn(async () => [
          { id: 'c1', externalUserId: 'wm1', nickname: '客户A', utmSource: 'ca_ab12cd' },
        ]),
      },
      wecomApi: {
        getAcquisitionCustomers: vi.fn(async () => ({
          customer_list: [
            { external_userid: 'wm1', userid: 'u1', chat_status: 1, state: 'ca_ab12cd' },
            { external_userid: 'wm2', userid: '', chat_status: 0, state: 'ca_ab12cd' },
          ],
          next_cursor: 'next1',
        })),
      },
    });
    const res = await service.customers({ id: 'al1', limit: 50 });
    expect(wecomApi.getAcquisitionCustomers).toHaveBeenCalledWith('token_1', {
      linkId: 'lnk_1',
      limit: 50,
      cursor: undefined,
    });
    expect(res.nextCursor).toBe('next1');
    expect(res.list[0]).toMatchObject({
      externalUserid: 'wm1',
      userid: 'u1',
      useridName: '小王',
      chatStatus: 1,
      contactExists: true,
      contactNickname: '客户A',
    });
    expect(res.list[1]).toMatchObject({
      externalUserid: 'wm2',
      userid: null,
      useridName: null,
      contactExists: false,
    });
  });

  it('statistic：映射 clickLinkCustomerCnt / newCustomerCnt；超 30 天报错不调企微', async () => {
    const { service, wecomApi } = makeService({
      acquisitionLink: { findUnique: vi.fn(async () => ACTIVE_RECORD) },
    });
    const now = new Date();
    const utc8Now = new Date(now.getTime() + 8 * 3600 * 1000);
    const endDate = utc8Now.toISOString().slice(0, 10);
    const startDate = new Date(utc8Now.getTime() - 4 * 86_400_000).toISOString().slice(0, 10);
    const res = await service.statistic({
      id: 'al1',
      startDate,
      endDate,
    });
    expect(res).toMatchObject({ clickLinkCustomerCnt: 10, newCustomerCnt: 3 });
    expect(wecomApi.getAcquisitionStatistic).toHaveBeenCalled();
    expect(res.startTime).toBeLessThan(res.endTime);

    await expect(
      service.statistic({ id: 'al1', startDate: '2026-01-01', endDate: '2026-02-28' }),
    ).rejects.toThrow(/30 天/);
  });

  it('quota：映射 quotaList（expire_date 兼容日期字符串与秒级时间戳）', async () => {
    const { service } = makeService({
      wecomApi: {
        getAcquisitionQuota: vi.fn(async () => ({
          total: 100,
          balance: 18,
          quota_list: [
            { expire_date: '2027-01-01', balance: 10 },
            { expire_date: 1798761600, balance: 8 },
          ],
        })),
      },
    });
    const res = await service.quota();
    expect(res.total).toBe(100);
    expect(res.balance).toBe(18);
    expect(res.quotaList[0]).toEqual({ expireDate: '2027-01-01', balance: 10 });
    expect(res.quotaList[1].balance).toBe(8);
    expect(res.quotaList[1].expireDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('syncList：更新已有链接，企微列表缺失的本地链接标 DELETED(SYNC_MISSING)，未跟踪远端计数', async () => {
    const { service, wecomApi, acquisitionLink } = makeService({
      acquisitionLink: {
        findMany: vi.fn(async () => [
          ACTIVE_RECORD,
          { ...ACTIVE_RECORD, id: 'al2', linkId: 'lnk_missing' },
        ]),
      },
      wecomApi: {
        listAcquisitionLinks: vi.fn(async () => ({
          link_id_list: ['lnk_1', 'lnk_remote_unknown'],
          next_cursor: '',
        })),
        getAcquisitionLink: vi.fn(async () => ({
          link: {
            link_id: 'lnk_1',
            link_name: '同步后名称',
            url: 'https://work.weixin.qq.com/synced',
            skip_verify: false,
            mark_source: true,
          },
          range: { user_list: ['u9'], department_list: [3] },
          priority_option: { priority_type: 2, priority_userid_list: ['u9'] },
        })),
      },
    });
    const res = await service.syncList();
    expect(res).toEqual({
      remoteCount: 2,
      updated: 1,
      failed: 0,
      markedDeleted: 1,
      untrackedRemote: 1,
    });
    expect(acquisitionLink.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'al1' },
        data: expect.objectContaining({
          linkName: '同步后名称',
          url: 'https://work.weixin.qq.com/synced',
          rangeUserids: ['u9'],
          rangeDeptIds: [3],
          priorityType: 2,
          priorityUserids: ['u9'],
          status: 'ACTIVE',
        }),
      }),
    );
    expect(acquisitionLink.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'al2' },
        data: expect.objectContaining({ status: 'DELETED', statusReason: 'SYNC_MISSING' }),
      }),
    );
    expect(wecomApi.getAcquisitionLink).toHaveBeenCalledTimes(1);
  });

  it('markDeletedByLinkId：命中本地标 DELETED + 原因；未命中返回 null', async () => {
    const { service, acquisitionLink } = makeService({
      acquisitionLink: {
        findUnique: vi.fn().mockResolvedValueOnce(ACTIVE_RECORD).mockResolvedValueOnce(null),
      },
    });
    const updated = await service.markDeletedByLinkId('lnk_1', 'LINK_UNAVAILABLE');
    expect(updated).not.toBeNull();
    expect(acquisitionLink.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { status: 'DELETED', statusReason: 'LINK_UNAVAILABLE' },
      }),
    );
    await expect(service.markDeletedByLinkId('lnk_x', 'DELETE_LINK')).resolves.toBeNull();
  });
});

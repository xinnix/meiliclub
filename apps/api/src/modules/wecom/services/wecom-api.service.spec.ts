import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  WecomApiError,
  WecomApiService,
  WecomNotConfiguredError,
  WecomOAuthConsentRequiredError,
  normalizeWecomMobile,
} from './wecom-api.service';

function createService() {
  // Redis 静默降级（与 spike 脚本一致）
  return new WecomApiService(null as any);
}

describe('WecomApiService 客户联系域', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    global.fetch = fetchMock as any;
  });
  afterEach(() => vi.restoreAllMocks());

  it('getMemberByCode：GET /auth/getuserinfo 返回 userid', async () => {
    fetchMock.mockResolvedValueOnce({ json: async () => ({ errcode: 0, userid: 'zhangsan' }) });
    const res = await createService().getMemberByCode('tk', 'CODE123');
    expect(res).toEqual({ userId: 'zhangsan', openId: undefined, errcode: 0 });
    expect(fetchMock.mock.calls[0][0]).toContain('auth/getuserinfo');
  });

  it('getMemberByCode：非成员（仅 openid）返回空 userId', async () => {
    fetchMock.mockResolvedValueOnce({ json: async () => ({ errcode: 0, openid: 'oXXXX' }) });
    const res = await createService().getMemberByCode('tk', 'CODE');
    expect(res.userId).toBeUndefined();
  });

  it('getExternalContact：解析 external_contact', async () => {
    fetchMock.mockResolvedValueOnce({
      json: async () => ({ errcode: 0, external_contact: { name: '王女士', avatar: 'https://x' } }),
    });
    const data = await createService().getExternalContact('tk', 'wmX');
    expect(data.external_contact.name).toBe('王女士');
    expect(fetchMock.mock.calls[0][0]).toContain('externalcontact/get');
  });

  it('markTags：POST mark_tag，body 含 add_tag', async () => {
    fetchMock.mockResolvedValueOnce({ json: async () => ({ errcode: 0 }) });
    await createService().markTags('tk', { externalUserId: 'wmX', addTag: ['tag1'] });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain('externalcontact/mark_tag');
    expect(JSON.parse(init.body)).toEqual({ userid: 'wmX', add_tag: ['tag1'] });
  });

  it('addContactWay：POST add_contact_way', async () => {
    fetchMock.mockResolvedValueOnce({ json: async () => ({ errcode: 0, config_id: 'cfg1' }) });
    const res = await createService().addContactWay('tk', { type: 2, scene: 2, state: 'lc_x' });
    expect(res.config_id).toBe('cfg1');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain('externalcontact/add_contact_way');
    expect(JSON.parse(init.body)).toMatchObject({ type: 2, scene: 2, state: 'lc_x' });
  });

  it('addContactWay：默认 skip_verify=true（免验证），显式 skipVerify:false 可覆盖', async () => {
    fetchMock.mockResolvedValueOnce({ json: async () => ({ errcode: 0, config_id: 'cfg1' }) });
    await createService().addContactWay('tk', { type: 2, scene: 2, state: 'lc_x' });
    const [, init1] = fetchMock.mock.calls[0];
    expect(JSON.parse(init1.body).skip_verify).toBe(true);

    fetchMock.mockResolvedValueOnce({ json: async () => ({ errcode: 0, config_id: 'cfg2' }) });
    await createService().addContactWay('tk', {
      type: 2,
      scene: 2,
      state: 'lc_x',
      skipVerify: false,
    });
    const [, init2] = fetchMock.mock.calls[1];
    expect(JSON.parse(init2.body).skip_verify).toBe(false);
    // camelCase 参数不得泄漏进请求体
    expect(JSON.parse(init2.body)).not.toHaveProperty('skipVerify');
  });

  it('delContactWay：POST del_contact_way', async () => {
    fetchMock.mockResolvedValueOnce({ json: async () => ({ errcode: 0 }) });
    await createService().delContactWay('tk', 'cfg1');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain('externalcontact/del_contact_way');
    expect(JSON.parse(init.body)).toEqual({ config_id: 'cfg1' });
  });

  it('updateContactWay：POST update_contact_way，config_id 走 body', async () => {
    fetchMock.mockResolvedValueOnce({ json: async () => ({ errcode: 0 }) });
    await createService().updateContactWay('tk', {
      configId: 'cfg1',
      type: 2,
      scene: 2,
      user: ['zhangsan', 'lisi'],
      state: 'lc_x',
    });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain('externalcontact/update_contact_way');
    expect(JSON.parse(init.body)).toEqual({
      config_id: 'cfg1',
      type: 2,
      scene: 2,
      user: ['zhangsan', 'lisi'],
      state: 'lc_x',
      remark: undefined,
      party: undefined,
    });
    // 不传 skipVerify 时不带该字段（局部更新语义）
    expect(JSON.parse(init.body)).not.toHaveProperty('skip_verify');
  });

  it('updateContactWay：skipVerify 有值才透传 skip_verify（true/false 均透传）', async () => {
    fetchMock.mockResolvedValueOnce({ json: async () => ({ errcode: 0 }) });
    await createService().updateContactWay('tk', {
      configId: 'cfg1',
      type: 2,
      scene: 2,
      skipVerify: false,
    });
    const [, init1] = fetchMock.mock.calls[0];
    expect(JSON.parse(init1.body).skip_verify).toBe(false);

    fetchMock.mockResolvedValueOnce({ json: async () => ({ errcode: 0 }) });
    await createService().updateContactWay('tk', {
      configId: 'cfg1',
      type: 2,
      scene: 2,
      skipVerify: true,
    });
    const [, init2] = fetchMock.mock.calls[1];
    expect(JSON.parse(init2.body).skip_verify).toBe(true);
  });

  it('getJsapiTicket：返回 ticket', async () => {
    fetchMock.mockResolvedValueOnce({ json: async () => ({ errcode: 0, ticket: 'TKT12345' }) });
    const res = await createService().getJsapiTicket('tk');
    expect(res).toBe('TKT12345');
  });

  it('errcode ≠0 时抛错并带 errcode 信息', async () => {
    fetchMock.mockResolvedValueOnce({
      json: async () => ({ errcode: 48001, errmsg: 'api forbidden' }),
    });
    await expect(createService().getExternalContact('tk', 'wmX')).rejects.toThrow(/48001/);
  });

  it('所有 fetch 请求均带 AbortSignal.timeout 超时信号', async () => {
    const service = createService();
    const okJson = () => ({
      json: async () => ({ errcode: 0 }),
      ok: true,
      arrayBuffer: async () => new ArrayBuffer(4),
    });

    fetchMock.mockImplementation(async () => okJson());
    await service.getAccessToken('corp', 'secret');
    await service.getExternalContact('tk', 'wmX');
    await service.markTags('tk', { externalUserId: 'wmX' });
    await service.sendWelcomeMsg('tk', { code: 'WC1', content: 'hi' });
    await service.uploadTempImage(
      'tk',
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    );
    await service.getMedia('tk', 'MEDIA');
    await service.uploadTempAsset('tk', Buffer.from('x'));
    await service.uploadMomentAttachment('tk', Buffer.from('x'));

    expect(fetchMock).toHaveBeenCalledTimes(8);
    for (const [, init] of fetchMock.mock.calls) {
      expect(init?.signal).toBeInstanceOf(AbortSignal);
    }
  });
});

describe('WecomApiService.jscode2session（员工端企微登录 code→userid）', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    global.fetch = fetchMock as any;
  });
  afterEach(() => vi.restoreAllMocks());

  const settings = (values: Record<string, string>): any => ({
    get: vi.fn((k: string) => values[k]),
  });

  it('用 WX_WORK 凭据取 token → GET miniprogram/jscode2session，返回 { userid }（不透出 session_key）', async () => {
    const service = new WecomApiService(
      null as any,
      settings({ WX_WORK_CORP_ID: 'corp-1', WX_WORK_SECRET: 'sec-1' }),
    );
    fetchMock
      .mockResolvedValueOnce({
        json: async () => ({ errcode: 0, access_token: 'TK-1', expires_in: 7200 }),
      })
      .mockResolvedValueOnce({
        json: async () => ({
          errcode: 0,
          errmsg: 'ok',
          corpid: 'corp-1',
          userid: 'zhangsan',
          session_key: 'SESSION-KEY-SECRET',
        }),
      });

    const res = await service.jscode2session('CODE+1');
    expect(res).toEqual({ userid: 'zhangsan' });
    expect(fetchMock.mock.calls[0][0]).toContain('gettoken?corpid=corp-1&corpsecret=sec-1');
    const sessionUrl = String(fetchMock.mock.calls[1][0]);
    expect(sessionUrl).toContain('/miniprogram/jscode2session?');
    expect(sessionUrl).toContain('access_token=TK-1');
    expect(sessionUrl).toContain('js_code=CODE%2B1');
    expect(sessionUrl).toContain('grant_type=authorization_code');
  });

  it('errcode 40029（invalid code）→ 抛 WecomApiError 带 errcode/errmsg', async () => {
    const service = new WecomApiService(
      null as any,
      settings({ WX_WORK_CORP_ID: 'corp-1', WX_WORK_SECRET: 'sec-1' }),
    );
    fetchMock
      .mockResolvedValueOnce({
        json: async () => ({ errcode: 0, access_token: 'TK-1', expires_in: 7200 }),
      })
      .mockResolvedValueOnce({
        json: async () => ({ errcode: 40029, errmsg: 'invalid code' }),
      });

    const err = await service.jscode2session('BAD').catch((e) => e);
    expect(err).toBeInstanceOf(WecomApiError);
    expect(err.errcode).toBe(40029);
    expect(err.errmsg).toBe('invalid code');
    expect(err.message).toContain('40029');
  });

  it('未配置 WX_WORK_CORP_ID/SECRET → 抛 WecomNotConfiguredError，不请求企微', async () => {
    const service = new WecomApiService(null as any, settings({}));
    await expect(service.jscode2session('CODE')).rejects.toBeInstanceOf(WecomNotConfiguredError);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('WecomApiService.getMemberMobile（通讯录手机号 best-effort 读取）', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    global.fetch = fetchMock as any;
  });
  afterEach(() => vi.restoreAllMocks());

  const settings = (values: Record<string, string>): any => ({
    get: vi.fn((k: string) => values[k]),
  });

  it('复用 Redis 缓存的 access_token → GET user/get 返回 mobile 原值', async () => {
    const redis: any = {
      get: vi.fn(async () => 'TK-CACHED'),
      set: vi.fn(async () => undefined),
    };
    const service = new WecomApiService(
      redis,
      settings({ WX_WORK_CORP_ID: 'corp-1', WX_WORK_SECRET: 'sec-1' }),
    );
    fetchMock.mockResolvedValueOnce({
      json: async () => ({ errcode: 0, userid: 'zhangxl', mobile: '+8613800000001' }),
    });

    const mobile = await service.getMemberMobile('zhangxl');
    expect(mobile).toBe('+8613800000001');
    // 未再请求 gettoken
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const url = String(fetchMock.mock.calls[0][0]);
    expect(url).toContain('/user/get?');
    expect(url).toContain('access_token=TK-CACHED');
    expect(url).toContain('userid=zhangxl');
  });

  it('缓存未命中 → 先 gettoken 再 user/get', async () => {
    const redis: any = {
      get: vi.fn(async () => null),
      set: vi.fn(async () => undefined),
    };
    const service = new WecomApiService(
      redis,
      settings({ WX_WORK_CORP_ID: 'corp-1', WX_WORK_SECRET: 'sec-1' }),
    );
    fetchMock
      .mockResolvedValueOnce({
        json: async () => ({ errcode: 0, access_token: 'TK-1', expires_in: 7200 }),
      })
      .mockResolvedValueOnce({
        json: async () => ({ errcode: 0, userid: 'zhangxl', mobile: '13800000001' }),
      });

    const mobile = await service.getMemberMobile('zhangxl');
    expect(mobile).toBe('13800000001');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[0][0])).toContain('gettoken');
    expect(String(fetchMock.mock.calls[1][0])).toContain('user/get');
  });

  it('成员未填手机号 → 返回 null', async () => {
    const redis: any = { get: vi.fn(async () => 'TK'), set: vi.fn(async () => undefined) };
    const service = new WecomApiService(
      redis,
      settings({ WX_WORK_CORP_ID: 'corp-1', WX_WORK_SECRET: 'sec-1' }),
    );
    fetchMock.mockResolvedValueOnce({
      json: async () => ({ errcode: 0, userid: 'zhangxl' }),
    });

    await expect(service.getMemberMobile('zhangxl')).resolves.toBeNull();
  });

  it('user/get 返回 errcode（无权限等）→ 抛错', async () => {
    const redis: any = { get: vi.fn(async () => 'TK'), set: vi.fn(async () => undefined) };
    const service = new WecomApiService(
      redis,
      settings({ WX_WORK_CORP_ID: 'corp-1', WX_WORK_SECRET: 'sec-1' }),
    );
    fetchMock.mockResolvedValueOnce({
      json: async () => ({ errcode: 60011, errmsg: 'no privilege to access/modify contact/party' }),
    });

    await expect(service.getMemberMobile('zhangxl')).rejects.toThrow(/60011/);
  });

  it('未配置 WX_WORK_CORP_ID/SECRET → 抛 WecomNotConfiguredError，不请求企微', async () => {
    const service = new WecomApiService(null as any, settings({}));
    await expect(service.getMemberMobile('zhangxl')).rejects.toBeInstanceOf(
      WecomNotConfiguredError,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('WecomApiService 客户群 / 加入群聊域', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    global.fetch = fetchMock as any;
  });
  afterEach(() => vi.restoreAllMocks());

  it('listGroupChats：POST groupchat/list，owner_filter 仅在有群主时传、limit 必填', async () => {
    fetchMock.mockResolvedValueOnce({
      json: async () => ({ errcode: 0, group_chat_list: [{ chat_id: 'c1' }], next_cursor: '' }),
    });
    const res = await createService().listGroupChats('tk', {
      ownerUserids: ['u1', 'u2'],
      limit: 500,
    });
    expect(res.group_chat_list?.[0]?.chat_id).toBe('c1');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain('externalcontact/groupchat/list');
    expect(JSON.parse(init.body)).toEqual({
      limit: 500,
      owner_filter: { userid_list: ['u1', 'u2'] },
    });
  });

  it('listGroupChats：未传 ownerUserids 时不带 owner_filter，默认 limit=1000', async () => {
    fetchMock.mockResolvedValueOnce({ json: async () => ({ errcode: 0, group_chat_list: [] }) });
    await createService().listGroupChats('tk', {});
    const [, init] = fetchMock.mock.calls[0];
    expect(JSON.parse(init.body)).toEqual({ limit: 1000 });
  });

  it('getGroupChat：POST groupchat/get，body 含 chat_id 与 need_name=1', async () => {
    fetchMock.mockResolvedValueOnce({
      json: async () => ({ errcode: 0, group_chat: { chat_id: 'c1', name: '群A' } }),
    });
    const res = await createService().getGroupChat('tk', 'c1');
    expect(res.group_chat.name).toBe('群A');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain('externalcontact/groupchat/get');
    expect(JSON.parse(init.body)).toEqual({ chat_id: 'c1', need_name: 1 });
  });

  it('addJoinWay：POST add_join_way，snake_case 字段 + auto_create_room=1', async () => {
    fetchMock.mockResolvedValueOnce({ json: async () => ({ errcode: 0, config_id: 'jw1' }) });
    const res = await createService().addJoinWay('tk', {
      remark: '滨江店',
      roomBaseName: '滨江店福利群',
      roomBaseId: 1,
      chatIdList: ['c1', 'c2'],
      state: 'gc_abc123',
    });
    expect(res.config_id).toBe('jw1');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain('externalcontact/groupchat/add_join_way');
    expect(JSON.parse(init.body)).toEqual({
      scene: 2,
      remark: '滨江店',
      auto_create_room: 1,
      room_base_name: '滨江店福利群',
      room_base_id: 1,
      chat_id_list: ['c1', 'c2'],
      state: 'gc_abc123',
    });
  });

  it('getJoinWay：POST get_join_way，返回 join_way.qr_code', async () => {
    fetchMock.mockResolvedValueOnce({
      json: async () => ({
        errcode: 0,
        join_way: { config_id: 'jw1', scene: 2, qr_code: 'https://qr/join.png' },
      }),
    });
    const res = await createService().getJoinWay('tk', 'jw1');
    expect(res.join_way.qr_code).toBe('https://qr/join.png');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain('externalcontact/groupchat/get_join_way');
    expect(JSON.parse(init.body)).toEqual({ config_id: 'jw1' });
  });

  it('updateJoinWay：POST update_join_way，全量覆盖字段（含 config_id/state）', async () => {
    fetchMock.mockResolvedValueOnce({ json: async () => ({ errcode: 0 }) });
    await createService().updateJoinWay('tk', {
      configId: 'jw1',
      remark: '新备注',
      roomBaseName: '新前缀',
      roomBaseId: 3,
      chatIdList: ['c1'],
      state: 'gc_abc123',
    });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain('externalcontact/groupchat/update_join_way');
    expect(JSON.parse(init.body)).toEqual({
      config_id: 'jw1',
      scene: 2,
      remark: '新备注',
      auto_create_room: 1,
      room_base_name: '新前缀',
      room_base_id: 3,
      chat_id_list: ['c1'],
      state: 'gc_abc123',
    });
  });

  it('delJoinWay：POST del_join_way', async () => {
    fetchMock.mockResolvedValueOnce({ json: async () => ({ errcode: 0 }) });
    await createService().delJoinWay('tk', 'jw1');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain('externalcontact/groupchat/del_join_way');
    expect(JSON.parse(init.body)).toEqual({ config_id: 'jw1' });
  });

  it('errcode≠0：抛错并带 errcode / errmsg', async () => {
    fetchMock.mockResolvedValueOnce({
      json: async () => ({ errcode: 81017, errmsg: 'userid list too long' }),
    });
    const err = await createService()
      .listGroupChats('tk', { ownerUserids: ['u1'] })
      .catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toContain('81017');
    expect(err.message).toContain('userid list too long');
  });
});

describe('WecomApiService 获客助手 customer_acquisition', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    global.fetch = fetchMock as any;
  });
  afterEach(() => vi.restoreAllMocks());

  it('listAcquisitionLinks：POST list_link，透传 limit/cursor', async () => {
    fetchMock.mockResolvedValueOnce({
      json: async () => ({ errcode: 0, link_id_list: ['lnk1'], next_cursor: 'c2' }),
    });
    const res = await createService().listAcquisitionLinks('tk', { limit: 100, cursor: 'c1' });
    expect(res.link_id_list).toEqual(['lnk1']);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain('/externalcontact/customer_acquisition/list_link?access_token=tk');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({ limit: 100, cursor: 'c1' });
  });

  it('getAcquisitionLink：POST get，link_id 走 body', async () => {
    fetchMock.mockResolvedValueOnce({
      json: async () => ({ errcode: 0, link: { link_id: 'lnk1', url: 'https://x' } }),
    });
    const res = await createService().getAcquisitionLink('tk', 'lnk1');
    expect(res.link.link_id).toBe('lnk1');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain('/externalcontact/customer_acquisition/get?access_token=tk');
    expect(JSON.parse(init.body)).toEqual({ link_id: 'lnk1' });
  });

  it('createAcquisitionLink：POST create_link，snake_case 映射 range/priority_option/mark_source', async () => {
    fetchMock.mockResolvedValueOnce({
      json: async () => ({
        errcode: 0,
        link: { link_id: 'lnk1', link_name: '双十二', url: 'https://w.example/x' },
      }),
    });
    const res = await createService().createAcquisitionLink('tk', {
      linkName: '双十二',
      range: { userList: ['u1', 'u2'], departmentList: [10] },
      skipVerify: false,
      markSource: true,
      priorityOption: { priorityType: 2, priorityUseridList: ['u1'] },
    });
    expect(res.link.link_id).toBe('lnk1');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain('/externalcontact/customer_acquisition/create_link?access_token=tk');
    expect(JSON.parse(init.body)).toEqual({
      link_name: '双十二',
      range: { user_list: ['u1', 'u2'], department_list: [10] },
      skip_verify: false,
      priority_option: { priority_type: 2, priority_userid_list: ['u1'] },
      mark_source: true,
    });
  });

  it('createAcquisitionLink：仅部门范围时不带空 user_list；不传 priorityOption 不带该字段', async () => {
    fetchMock.mockResolvedValueOnce({
      json: async () => ({
        errcode: 0,
        link: { link_id: 'lnk2', link_name: '活动', url: 'https://w.example/y' },
      }),
    });
    await createService().createAcquisitionLink('tk', {
      linkName: '活动',
      range: { userList: [], departmentList: [10] },
    });
    const [, init] = fetchMock.mock.calls[0];
    const body = JSON.parse(init.body);
    expect(body.range).toEqual({ department_list: [10] });
    expect(body).not.toHaveProperty('priority_option');
    expect(body).not.toHaveProperty('skip_verify');
    expect(body).not.toHaveProperty('mark_source');
  });

  it('updateAcquisitionLink：POST update_link，range 覆盖式全量透传', async () => {
    fetchMock.mockResolvedValueOnce({ json: async () => ({ errcode: 0, errmsg: 'ok' }) });
    await createService().updateAcquisitionLink('tk', {
      linkId: 'lnk1',
      linkName: '新名',
      range: { userList: [], departmentList: [11] },
      skipVerify: true,
      markSource: false,
      priorityOption: { priorityType: 1 },
    });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain('/externalcontact/customer_acquisition/update_link?access_token=tk');
    expect(JSON.parse(init.body)).toEqual({
      link_id: 'lnk1',
      link_name: '新名',
      range: { user_list: [], department_list: [11] },
      skip_verify: true,
      mark_source: false,
      priority_option: { priority_type: 1 },
    });
  });

  it('updateAcquisitionLink：未传 priorityOption 时不带 priority_option', async () => {
    fetchMock.mockResolvedValueOnce({ json: async () => ({ errcode: 0 }) });
    await createService().updateAcquisitionLink('tk', {
      linkId: 'lnk1',
      range: { userList: ['u1'] },
    });
    const [, init] = fetchMock.mock.calls[0];
    const body = JSON.parse(init.body);
    expect(body.range).toEqual({ user_list: ['u1'], department_list: [] });
    expect(body).not.toHaveProperty('priority_option');
  });

  it('deleteAcquisitionLink：POST delete_link', async () => {
    fetchMock.mockResolvedValueOnce({ json: async () => ({ errcode: 0, errmsg: 'ok' }) });
    await createService().deleteAcquisitionLink('tk', 'lnk1');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain('/externalcontact/customer_acquisition/delete_link?access_token=tk');
    expect(JSON.parse(init.body)).toEqual({ link_id: 'lnk1' });
  });

  it('getAcquisitionCustomers：POST customer，返回 customer_list/next_cursor', async () => {
    fetchMock.mockResolvedValueOnce({
      json: async () => ({
        errcode: 0,
        customer_list: [{ external_userid: 'wm1', userid: 'u1', chat_status: 1, state: 'ca_1' }],
        next_cursor: 'nc1',
      }),
    });
    const res = await createService().getAcquisitionCustomers('tk', {
      linkId: 'lnk1',
      limit: 100,
      cursor: 'c1',
    });
    expect(res.customer_list?.[0]).toMatchObject({ external_userid: 'wm1', chat_status: 1 });
    expect(res.next_cursor).toBe('nc1');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain('/externalcontact/customer_acquisition/customer?access_token=tk');
    expect(JSON.parse(init.body)).toEqual({ link_id: 'lnk1', limit: 100, cursor: 'c1' });
  });

  it('getAcquisitionStatistic：POST statistic，start_time/end_time 秒级时间戳', async () => {
    fetchMock.mockResolvedValueOnce({
      json: async () => ({ errcode: 0, click_link_customer_cnt: 12, new_customer_cnt: 5 }),
    });
    const res = await createService().getAcquisitionStatistic('tk', {
      linkId: 'lnk1',
      startTime: 1700000000,
      endTime: 1700086399,
    });
    expect(res).toEqual({ errcode: 0, click_link_customer_cnt: 12, new_customer_cnt: 5 });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain('/externalcontact/customer_acquisition/statistic?access_token=tk');
    expect(JSON.parse(init.body)).toEqual({
      link_id: 'lnk1',
      start_time: 1700000000,
      end_time: 1700086399,
    });
  });

  it('getAcquisitionQuota：GET customer_acquisition_quota（非 POST）', async () => {
    fetchMock.mockResolvedValueOnce({
      json: async () => ({
        errcode: 0,
        total: 100,
        balance: 18,
        quota_list: [{ expire_date: '2027-01-01', balance: 18 }],
      }),
    });
    const res = await createService().getAcquisitionQuota('tk');
    expect(res).toMatchObject({ total: 100, balance: 18 });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain('/externalcontact/customer_acquisition_quota?access_token=tk');
    expect(init?.method ?? 'GET').toBe('GET');
  });

  it('8 个方法 errcode≠0 均抛带 errcode 错误', async () => {
    const cases: Array<[string, () => Promise<any>]> = [
      ['list', () => createService().listAcquisitionLinks('tk')],
      ['get', () => createService().getAcquisitionLink('tk', 'lnk')],
      [
        'create',
        () =>
          createService().createAcquisitionLink('tk', {
            linkName: 'x',
            range: { userList: ['u'] },
          }),
      ],
      ['update', () => createService().updateAcquisitionLink('tk', { linkId: 'lnk' })],
      ['delete', () => createService().deleteAcquisitionLink('tk', 'lnk')],
      ['customers', () => createService().getAcquisitionCustomers('tk', { linkId: 'lnk' })],
      [
        'statistic',
        () =>
          createService().getAcquisitionStatistic('tk', {
            linkId: 'lnk',
            startTime: 1,
            endTime: 2,
          }),
      ],
      ['quota', () => createService().getAcquisitionQuota('tk')],
    ];
    for (const [, fn] of cases) {
      fetchMock.mockResolvedValueOnce({
        json: async () => ({ errcode: 48002, errmsg: 'api forbidden' }),
      });
      await expect(fn()).rejects.toThrow(/48002/);
    }
  });
});

describe('WecomApiService.uploadTempImage（按真实字节决定 MIME 与文件名后缀）', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);
  const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);

  beforeEach(() => {
    fetchMock = vi.fn().mockResolvedValue({
      json: async () => ({ errcode: 0, media_id: 'MEDIA', type: 'image' }),
    });
    global.fetch = fetchMock as any;
  });
  afterEach(() => vi.restoreAllMocks());

  function bodyText(): string {
    const [, init] = fetchMock.mock.calls[0];
    return Buffer.from(init.body).toString('latin1');
  }

  it('PNG 字节 → Content-Type: image/png + 后缀 .png（保留调用方基础名）', async () => {
    const res = await createService().uploadTempImage('tk', PNG, 'welcome-card.png');
    expect(res.media_id).toBe('MEDIA');
    const body = bodyText();
    expect(body).toContain('Content-Type: image/png');
    expect(body).toContain('filename="welcome-card.png"');
  });

  it('JPEG 字节 → Content-Type: image/jpeg + 后缀 .jpg（即使调用方传 .png 名）', async () => {
    await createService().uploadTempImage('tk', JPEG, 'card-cover.png');
    const body = bodyText();
    expect(body).toContain('Content-Type: image/jpeg');
    expect(body).toContain('filename="card-cover.jpg"');
  });

  it('JPEG 字节 + 无后缀名 → 追加 .jpg', async () => {
    await createService().uploadTempImage('tk', JPEG, 'cover');
    const body = bodyText();
    expect(body).toContain('filename="cover.jpg"');
  });

  it('非 PNG/JPEG 字节（HTML / webp / gif / 空）→ 抛明确错误且不发请求', async () => {
    const service = createService();
    for (const bad of [
      Buffer.from('<!DOCTYPE html><html></html>'),
      Buffer.from('RIFF\x24\x00\x00\x00WEBPVP8 ', 'binary'),
      Buffer.from('GIF89a', 'ascii'),
      Buffer.alloc(0),
    ]) {
      await expect(service.uploadTempImage('tk', bad, 'x.png')).rejects.toThrow(
        /unsupported image format for wecom media\/upload/,
      );
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('企微 errcode 40123 → 照旧抛企微 API 错误', async () => {
    fetchMock.mockResolvedValueOnce({
      json: async () => ({ errcode: 40123, errmsg: 'invalid image format' }),
    });
    await expect(createService().uploadTempImage('tk', PNG, 'x.png')).rejects.toThrow(/40123/);
  });
});

describe('WecomApiService.buildOAuthUrl（企微 OAuth2 授权页 URL）', () => {
  const settings = (values: Record<string, string>): any => ({
    get: vi.fn((k: string) => values[k]),
  });

  it('用 WX_WORK_CORP_ID 拼 snsapi_privateinfo 授权链接，redirect_uri/state 做 URI 编码', () => {
    const service = new WecomApiService(
      null as any,
      settings({ WX_WORK_CORP_ID: 'ww-corp-1', WX_WORK_SECRET: 'sec-1' }),
    );
    const url = service.buildOAuthUrl(
      'https://staff.example.com/cb?a=1&b=2',
      'state with space/&=',
    );
    expect(url).toBe(
      'https://open.weixin.qq.com/connect/oauth2/authorize' +
        '?appid=ww-corp-1' +
        '&redirect_uri=https%3A%2F%2Fstaff.example.com%2Fcb%3Fa%3D1%26b%3D2' +
        '&response_type=code' +
        '&scope=snsapi_privateinfo' +
        '&state=state%20with%20space%2F%26%3D' +
        '#wechat_redirect',
    );
  });

  it('WX_WORK_CORP_ID/SECRET 任一缺失 → 抛 WecomNotConfiguredError', () => {
    for (const values of [{}, { WX_WORK_CORP_ID: 'corp' }, { WX_WORK_SECRET: 'sec' }]) {
      const service = new WecomApiService(null as any, settings(values));
      expect(() => service.buildOAuthUrl('https://a.com/cb', 's1')).toThrow(
        WecomNotConfiguredError,
      );
    }
  });
});

describe('WecomApiService.getOAuthUser（OAuth code → userid/mobile/name）', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    global.fetch = fetchMock as any;
  });
  afterEach(() => vi.restoreAllMocks());

  const settings = (values: Record<string, string>): any => ({
    get: vi.fn((k: string) => values[k]),
  });
  const configured = () => settings({ WX_WORK_CORP_ID: 'corp-1', WX_WORK_SECRET: 'sec-1' });

  const okToken = () => ({
    json: async () => ({ errcode: 0, access_token: 'TK-1', expires_in: 7200 }),
  });

  it('code → getuserinfo 得 userid/user_ticket → POST getuserdetail 得 mobile/name（规范化）', async () => {
    const service = new WecomApiService(null as any, configured());
    fetchMock
      .mockResolvedValueOnce(okToken())
      .mockResolvedValueOnce({
        json: async () => ({
          errcode: 0,
          errmsg: 'ok',
          userid: 'zhangxl',
          user_ticket: 'TICKET-1',
        }),
      })
      .mockResolvedValueOnce({
        json: async () => ({
          errcode: 0,
          errmsg: 'ok',
          userid: 'zhangxl',
          name: ' 张小丽 ',
          mobile: ' +86 138-0000-0001 ',
        }),
      });

    const res = await service.getOAuthUser('CODE+1');
    expect(res).toEqual({ userid: 'zhangxl', mobile: '13800000001', name: '张小丽' });

    // 1) gettoken
    expect(String(fetchMock.mock.calls[0][0])).toContain('gettoken?corpid=corp-1&corpsecret=sec-1');
    // 2) GET auth/getuserinfo?access_token=&code=
    const infoUrl = String(fetchMock.mock.calls[1][0]);
    expect(infoUrl).toContain('/auth/getuserinfo?');
    expect(infoUrl).toContain('access_token=TK-1');
    expect(infoUrl).toContain('code=CODE%2B1');
    expect(fetchMock.mock.calls[1][1]?.method).toBeUndefined();
    // 3) POST auth/getuserdetail body { user_ticket }
    const [detailUrl, detailInit] = fetchMock.mock.calls[2];
    expect(String(detailUrl)).toContain('/auth/getuserdetail?access_token=TK-1');
    expect(detailInit.method).toBe('POST');
    expect(JSON.parse(detailInit.body)).toEqual({ user_ticket: 'TICKET-1' });
    for (const [, init] of fetchMock.mock.calls) {
      expect(init?.signal).toBeInstanceOf(AbortSignal);
    }
  });

  it('复用 Redis 缓存的 access_token（不请求 gettoken）', async () => {
    const redis: any = { get: vi.fn(async () => 'TK-CACHED'), set: vi.fn() };
    const service = new WecomApiService(redis, configured());
    fetchMock
      .mockResolvedValueOnce({
        json: async () => ({ errcode: 0, userid: 'u1', user_ticket: 'T1' }),
      })
      .mockResolvedValueOnce({
        json: async () => ({ errcode: 0, userid: 'u1', name: '张三', mobile: '13900000002' }),
      });
    const res = await service.getOAuthUser('CODE');
    expect(res).toEqual({ userid: 'u1', mobile: '13900000002', name: '张三' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[0][0])).toContain('access_token=TK-CACHED');
  });

  it('mobile 各种合法格式规范化 + 非法/缺失则省略但保留 userid/name', async () => {
    const cases: Array<[unknown, string | undefined]> = [
      ['13800000001', '13800000001'],
      [' +86 138-0000-0001 ', '13800000001'],
      ['008613800000001', '13800000001'],
      ['8613800000001', '13800000001'],
      ['12345', undefined],
      ['23800000001', undefined],
      ['abc', undefined],
      ['', undefined],
      [null, undefined],
      [undefined, undefined],
    ];
    for (const [raw, expected] of cases) {
      const service = new WecomApiService(null as any, configured());
      fetchMock
        .mockResolvedValueOnce(okToken())
        .mockResolvedValueOnce({
          json: async () => ({ errcode: 0, userid: 'u1', user_ticket: 'T1' }),
        })
        .mockResolvedValueOnce({
          json: async () => ({ errcode: 0, userid: 'u1', name: '张三', mobile: raw }),
        });
      const res = await service.getOAuthUser('CODE');
      expect(res.userid).toBe('u1');
      expect(res.name).toBe('张三');
      expect(res.mobile, `mobile=${JSON.stringify(raw)}`).toBe(expected);
      if (expected === undefined) expect(res).not.toHaveProperty('mobile');
    }
  });

  it('name 为空/缺失时省略 name', async () => {
    const service = new WecomApiService(null as any, configured());
    fetchMock
      .mockResolvedValueOnce(okToken())
      .mockResolvedValueOnce({
        json: async () => ({ errcode: 0, userid: 'u1', user_ticket: 'T1' }),
      })
      .mockResolvedValueOnce({
        json: async () => ({ errcode: 0, userid: 'u1', name: '   ', mobile: '13800000001' }),
      });
    const res = await service.getOAuthUser('CODE');
    expect(res).toEqual({ userid: 'u1', mobile: '13800000001' });
    expect(res).not.toHaveProperty('name');
  });

  it('getuserinfo 未返回 user_ticket → 抛 WecomOAuthConsentRequiredError，不调 getuserdetail', async () => {
    const service = new WecomApiService(null as any, configured());
    fetchMock.mockResolvedValueOnce(okToken()).mockResolvedValueOnce({
      json: async () => ({ errcode: 0, errmsg: 'ok', userid: 'u1' }),
    });
    await expect(service.getOAuthUser('CODE')).rejects.toBeInstanceOf(
      WecomOAuthConsentRequiredError,
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('getuserinfo 未返回 userid → 抛 WecomApiError（视为失败）', async () => {
    const service = new WecomApiService(null as any, configured());
    fetchMock.mockResolvedValueOnce(okToken()).mockResolvedValueOnce({
      json: async () => ({ errcode: 0, errmsg: 'ok', openid: 'oXXXX' }),
    });
    const err = await service.getOAuthUser('CODE').catch((e) => e);
    expect(err).toBeInstanceOf(WecomApiError);
    expect(err.message).toContain('未返回 userid');
  });

  it('getuserinfo errcode 40029（code 无效/已使用）→ 抛 WecomApiError 带 errcode', async () => {
    const service = new WecomApiService(null as any, configured());
    fetchMock.mockResolvedValueOnce(okToken()).mockResolvedValueOnce({
      json: async () => ({ errcode: 40029, errmsg: 'invalid code' }),
    });
    const err = await service.getOAuthUser('BAD').catch((e) => e);
    expect(err).toBeInstanceOf(WecomApiError);
    expect(err.errcode).toBe(40029);
    expect(err.errmsg).toBe('invalid code');
  });

  it('getuserdetail errcode 48001（无权限）→ 抛 WecomApiError 带 errcode', async () => {
    const service = new WecomApiService(null as any, configured());
    fetchMock
      .mockResolvedValueOnce(okToken())
      .mockResolvedValueOnce({
        json: async () => ({ errcode: 0, userid: 'u1', user_ticket: 'T1' }),
      })
      .mockResolvedValueOnce({
        json: async () => ({ errcode: 48001, errmsg: 'api forbidden' }),
      });
    const err = await service.getOAuthUser('CODE').catch((e) => e);
    expect(err).toBeInstanceOf(WecomApiError);
    expect(err.errcode).toBe(48001);
  });

  it('未配置 WX_WORK_CORP_ID/SECRET → 抛 WecomNotConfiguredError，不请求企微', async () => {
    const service = new WecomApiService(null as any, settings({}));
    await expect(service.getOAuthUser('CODE')).rejects.toBeInstanceOf(WecomNotConfiguredError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('normalizeWecomMobile 单测', () => {
    expect(normalizeWecomMobile(' +86 138-0000-0001 ')).toBe('13800000001');
    expect(normalizeWecomMobile('008613800000001')).toBe('13800000001');
    expect(normalizeWecomMobile('8613800000001')).toBe('13800000001');
    expect(normalizeWecomMobile('12800000001')).toBeNull();
    expect(normalizeWecomMobile('')).toBeNull();
    expect(normalizeWecomMobile(null)).toBeNull();
  });
});

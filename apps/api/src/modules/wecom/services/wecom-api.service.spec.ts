import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WecomApiError, WecomApiService, WecomNotConfiguredError } from './wecom-api.service';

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
    await service.uploadTempImage('tk', Buffer.from('x'));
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

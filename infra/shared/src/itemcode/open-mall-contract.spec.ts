import { describe, expect, it } from 'vitest';
import {
  ClaimRequestSchema,
  ClaimResultSchema,
  ClaimRevokedEventSchema,
  ClaimStatusSchema,
  DealersPageSchema,
  ErrorBodySchema,
  EXAMPLE_CLAIM_CONFLICT,
  EXAMPLE_CLAIM_REQUEST,
  EXAMPLE_CLAIM_RESULT,
  EXAMPLE_CLAIM_REVOKED_EVENT,
  EXAMPLE_CLAIM_STATUS,
  EXAMPLE_CODE_SEGMENT,
  EXAMPLE_DEALERS_PAGE,
  EXAMPLE_EXPERTS_PAGE,
  EXAMPLE_GUIDE_OVERVIEW_RESPONSE,
  EXAMPLE_GUIDE_STORES_RESPONSE,
  EXAMPLE_INSPECT_RESULT,
  EXAMPLE_PERSON_MAP_PAGE,
  EXAMPLE_PRODUCTS_PAGE,
  EXAMPLE_NOTIFY_STAFF_WECOM_REQUEST,
  EXAMPLE_NOTIFY_STAFF_WECOM_RESPONSE,
  EXAMPLE_STAFF_TICKET_PAYLOAD,
  EXAMPLE_STAFF_BIND_WECOM_IDENTITY_REQUEST,
  EXAMPLE_STAFF_BIND_WECOM_IDENTITY_RESPONSE,
  EXAMPLE_VERIFY_RESULT,
  ExpertsPageSchema,
  GuideOverviewResponseSchema,
  GuideStoresQuerySchema,
  GuideStoresResponseSchema,
  GuideSetGuidesRequestSchema,
  GuideSetGuidesResponseSchema,
  GuideSetStoresRequestSchema,
  GuideSetStoresResponseSchema,
  GuideOverviewQuerySchema,
  NOTIFY_STAFF_WECOM_ENDPOINT,
  NOTIFY_STAFF_WECOM_SCOPE,
  NotifyStaffWecomRequestSchema,
  NotifyStaffWecomResponseSchema,
  OPEN_MALL_SCOPES,
  OPEN_WRITE_ENDPOINTS,
  OPEN_WRITE_SCOPES,
  PERSON_MAP_ENDPOINT,
  PersonMapItemSchema,
  PersonMapPageSchema,
  PersonMapQuerySchema,
  InspectResultSchema,
  ProductsPageSchema,
  QUERY_ENDPOINTS,
  QUERY_SCOPES,
  SOURCE_TIME_PATTERN,
  STAFF_TICKET_KEY_SUFFIX,
  STAFF_TICKET_SCOPE,
  STAFF_TICKET_TTL_SECONDS,
  STAFF_BIND_WECOM_IDENTITY_ENDPOINT,
  STAFF_BIND_WECOM_IDENTITY_REASONS,
  STAFF_BIND_WECOM_IDENTITY_SCOPE,
  StaffBindWecomIdentityRequestSchema,
  StaffBindWecomIdentityResponseSchema,
  StaffQuerySchema,
  StaffTicketPayloadSchema,
  VerifyResultSchema,
  buildSignaturePayload,
} from './open-mall-contract.js';

/**
 * 契约守护测试：示例数据必须永远通过 schema（admin-nav.spec 同款思路）。
 * 契约或示例任一侧漂移都会在这里炸，避免两边仓各自实现后再对不上。
 */
describe('open-mall-contract 示例与 schema 一致性', () => {
  it('dealers 示例通过 DealersPageSchema', () => {
    expect(DealersPageSchema.parse(EXAMPLE_DEALERS_PAGE)).toEqual(EXAMPLE_DEALERS_PAGE);
  });

  it('experts 示例通过 ExpertsPageSchema', () => {
    expect(ExpertsPageSchema.parse(EXAMPLE_EXPERTS_PAGE)).toEqual(EXAMPLE_EXPERTS_PAGE);
  });

  it('products 示例通过 ProductsPageSchema', () => {
    expect(ProductsPageSchema.parse(EXAMPLE_PRODUCTS_PAGE)).toEqual(EXAMPLE_PRODUCTS_PAGE);
  });

  it('guide_overview 示例通过 GuideOverviewResponseSchema（item 103）', () => {
    expect(GuideOverviewResponseSchema.parse(EXAMPLE_GUIDE_OVERVIEW_RESPONSE)).toEqual(
      EXAMPLE_GUIDE_OVERVIEW_RESPONSE,
    );
    expect(QUERY_ENDPOINTS.guide_overview).toBe('/open/mall/query/guide_overview');
    expect(QUERY_SCOPES.guide_overview).toBe('query:guide_overview');
  });

  it('guide_stores 示例通过 GuideStoresResponseSchema（item 124）', () => {
    expect(GuideStoresResponseSchema.parse(EXAMPLE_GUIDE_STORES_RESPONSE)).toEqual(
      EXAMPLE_GUIDE_STORES_RESPONSE,
    );
    expect(QUERY_ENDPOINTS.guide_stores).toBe('/open/mall/query/guide_stores');
    expect(QUERY_SCOPES.guide_stores).toBe('query:guide_stores');
    expect(GuideStoresQuerySchema.parse({ dealerId: '25', keyword: '银泰' })).toEqual({
      dealerId: 25,
      keyword: '银泰',
    });
    expect(GuideStoresQuerySchema.parse({})).toEqual({});
    expect(GuideStoresQuerySchema.safeParse({ dealerId: 0 }).success).toBe(false);
    expect(GuideStoresQuerySchema.safeParse({ keyword: 'x'.repeat(65) }).success).toBe(false);
  });

  it('inspect 示例通过 InspectResultSchema', () => {
    expect(InspectResultSchema.parse(EXAMPLE_INSPECT_RESULT)).toEqual(EXAMPLE_INSPECT_RESULT);
  });

  it('verify 示例通过 VerifyResultSchema', () => {
    expect(VerifyResultSchema.parse(EXAMPLE_VERIFY_RESULT)).toEqual(EXAMPLE_VERIFY_RESULT);
  });

  it('claim 请求/结果/状态/冲突示例通过各自 schema', () => {
    expect(ClaimRequestSchema.parse(EXAMPLE_CLAIM_REQUEST)).toEqual(EXAMPLE_CLAIM_REQUEST);
    expect(ClaimResultSchema.parse(EXAMPLE_CLAIM_RESULT)).toEqual(EXAMPLE_CLAIM_RESULT);
    expect(ClaimStatusSchema.parse(EXAMPLE_CLAIM_STATUS)).toEqual(EXAMPLE_CLAIM_STATUS);
    expect(ErrorBodySchema.parse(EXAMPLE_CLAIM_CONFLICT)).toEqual(EXAMPLE_CLAIM_CONFLICT);
  });

  it('ClaimResult 带扫码绑店锚点（currentDealerId/isInStore，2026-12-11 契约补字段）', () => {
    // 商城用 currentDealerId → Store.externalId 查门店做扫码绑店；isInStore=false 不绑
    expect(EXAMPLE_CLAIM_RESULT.currentDealerId).toBe(88);
    expect(EXAMPLE_CLAIM_RESULT.isInStore).toBe(true);
    expect(
      ClaimResultSchema.safeParse({ ...EXAMPLE_CLAIM_RESULT, currentDealerId: null }).success,
    ).toBe(true);
    expect(ClaimResultSchema.safeParse({ ...EXAMPLE_CLAIM_RESULT, isInStore: false }).success).toBe(
      true,
    );
    // 缺字段拒绝（mono 侧恒回两字段，nullable 只豁免 currentDealerId 的值）
    expect(
      ClaimResultSchema.safeParse({
        ...EXAMPLE_CLAIM_RESULT,
        currentDealerId: undefined,
      } as Record<string, unknown>).success,
    ).toBe(false);
    expect(
      ClaimResultSchema.safeParse({
        ...EXAMPLE_CLAIM_RESULT,
        isInStore: undefined,
      } as Record<string, unknown>).success,
    ).toBe(false);
  });

  it('claim.revoked 通知示例通过 ClaimRevokedEventSchema', () => {
    expect(ClaimRevokedEventSchema.parse(EXAMPLE_CLAIM_REVOKED_EVENT)).toEqual(
      EXAMPLE_CLAIM_REVOKED_EVENT,
    );
  });

  it('请求侧 code 是密文段、响应侧 code 是解密明码（语义钉死防实现混淆）', () => {
    // 请求/通知里的 code 走 EXAMPLE_CODE_SEGMENT（base64url 密文段形态）
    expect(EXAMPLE_CLAIM_REQUEST.code).toBe(EXAMPLE_CODE_SEGMENT);
    expect(EXAMPLE_CLAIM_REVOKED_EVENT.code).toBe(EXAMPLE_CODE_SEGMENT);
    // 响应里的 code 是解密后的码值（中台 verifyCode 解密查询的产物）
    expect(EXAMPLE_VERIFY_RESULT.code).not.toBe(EXAMPLE_CODE_SEGMENT);
  });
});

describe('签名协议', () => {
  it('签名串为 appId/timestamp/nonce/bodyHash 以 \\n 域分隔', () => {
    expect(buildSignaturePayload('app-1', '1700000000', 'nonce-1', 'abc123')).toBe(
      'app-1\n1700000000\nnonce-1\nabc123',
    );
  });

  it('updateTime 格式约束（varchar 字典序可比）', () => {
    expect(SOURCE_TIME_PATTERN.test('2026-11-28 10:00:00')).toBe(true);
    expect(SOURCE_TIME_PATTERN.test('2026-11-28T10:00:00Z')).toBe(false);
    expect(SOURCE_TIME_PATTERN.test('2026-11-28')).toBe(false);
  });
});

describe('员工端 M1 追加契约', () => {
  it('员工票固定向量通过 StaffTicketPayloadSchema（与 mono 签票互为镜像的锚点）', () => {
    expect(StaffTicketPayloadSchema.parse(EXAMPLE_STAFF_TICKET_PAYLOAD)).toEqual(
      EXAMPLE_STAFF_TICKET_PAYLOAD,
    );
  });

  it('员工票常量钉死（域分离前缀/作用域/有效期，mono 侧同值）', () => {
    expect(STAFF_TICKET_SCOPE).toBe('staff:ticket');
    expect(STAFF_TICKET_KEY_SUFFIX).toBe('staff-ticket:v1');
    expect(STAFF_TICKET_TTL_SECONDS).toBe(120);
  });

  it('查询端点与作用域一一对应（fail-closed 判定的依据）', () => {
    expect(Object.keys(QUERY_SCOPES)).toEqual(Object.keys(QUERY_ENDPOINTS));
    for (const key of Object.keys(QUERY_ENDPOINTS) as (keyof typeof QUERY_ENDPOINTS)[]) {
      expect(QUERY_SCOPES[key]).toBe(`query:${key}`);
    }
  });

  it('查询端点是完整路径（与 DICT/CODE 端点同惯例，客户端 baseUrl + path 直接拼）', () => {
    for (const path of Object.values(QUERY_ENDPOINTS)) {
      expect(path.startsWith('/open/mall/query/')).toBe(true);
    }
  });

  it('StaffQuerySchema：staffUserId 必填、page/size 默认与上限、GET query 字符串可归一', () => {
    // 字符串入参归一（controller 直接透传 HTTP query）
    const parsed = StaffQuerySchema.parse({ staffUserId: '12', page: '2', size: '50' });
    expect(parsed).toEqual({ staffUserId: 12, page: 2, size: 50 });
    // 缺 staffUserId 拒绝
    expect(StaffQuerySchema.safeParse({ page: 1 }).success).toBe(false);
    // size 超上限 200 拒绝
    expect(StaffQuerySchema.safeParse({ staffUserId: 1, size: 201 }).success).toBe(false);
  });
});

describe('item 113 美导下辖门店下钻与写接口契约', () => {
  it('GuideOverviewQuerySchema includeUnbound 兼容布尔与字符串 true/false', () => {
    expect(
      GuideOverviewQuerySchema.parse({ staffUserId: '12', includeUnbound: true }).includeUnbound,
    ).toBe(true);
    expect(
      GuideOverviewQuerySchema.parse({ staffUserId: '12', includeUnbound: 'true' }).includeUnbound,
    ).toBe(true);
    expect(
      GuideOverviewQuerySchema.parse({ staffUserId: '12', includeUnbound: 'false' }).includeUnbound,
    ).toBe(false);
    expect(GuideOverviewQuerySchema.parse({ staffUserId: '12' }).includeUnbound).toBeUndefined();
    expect(
      GuideOverviewQuerySchema.safeParse({ staffUserId: '12', includeUnbound: 'yes' }).success,
    ).toBe(false);
  });

  it('写端点路径与作用域钉死（mono 侧同名同路径）', () => {
    expect(OPEN_WRITE_ENDPOINTS.guide_set_stores).toBe('/open/mall/guide/set_stores');
    expect(OPEN_WRITE_ENDPOINTS.guide_set_guides).toBe('/open/mall/guide/set_guides');
    expect(OPEN_WRITE_SCOPES.guide_set_stores).toBe('write:guide_stores');
    expect(OPEN_WRITE_SCOPES.guide_set_guides).toBe('write:guide_stores');
    expect(Object.keys(OPEN_WRITE_SCOPES)).toEqual(Object.keys(OPEN_WRITE_ENDPOINTS));
  });

  it('set_stores 请求/响应 schema', () => {
    const req = GuideSetStoresRequestSchema.parse({
      staffUserId: '12',
      guideExtId: '301',
      storeExtIds: [88, 89],
    });
    expect(req).toEqual({ staffUserId: 12, guideExtId: 301, storeExtIds: [88, 89] });
    expect(
      GuideSetStoresRequestSchema.safeParse({
        staffUserId: '12',
        guideExtId: '301',
        storeExtIds: [-1],
      }).success,
    ).toBe(false);
    const res = GuideSetStoresResponseSchema.parse({
      ok: true,
      guideExtId: 301,
      storeExtIds: [88, 89],
    });
    expect(res.ok).toBe(true);
    expect(
      GuideSetStoresResponseSchema.safeParse({ ok: false, guideExtId: 301, storeExtIds: [] })
        .success,
    ).toBe(false);
  });

  it('set_guides 请求/响应 schema', () => {
    const req = GuideSetGuidesRequestSchema.parse({
      staffUserId: '12',
      storeExtId: '88',
      guideExtIds: [301, 302],
    });
    expect(req).toEqual({ staffUserId: 12, storeExtId: 88, guideExtIds: [301, 302] });
    expect(
      GuideSetGuidesResponseSchema.parse({ ok: true, storeExtId: 88, guideExtIds: [301] }),
    ).toEqual({ ok: true, storeExtId: 88, guideExtIds: [301] });
  });
});

describe('员工票 staff.qywxUserId 可选字段（企微登录 P1 契约）', () => {
  it('旧票（staff 内无 qywxUserId）仍通过 schema', () => {
    expect(StaffTicketPayloadSchema.parse(EXAMPLE_STAFF_TICKET_PAYLOAD)).toEqual(
      EXAMPLE_STAFF_TICKET_PAYLOAD,
    );
  });

  it('staff 内带 qywxUserId 通过 schema', () => {
    const parsed = StaffTicketPayloadSchema.parse({
      ...EXAMPLE_STAFF_TICKET_PAYLOAD,
      staff: { ...EXAMPLE_STAFF_TICKET_PAYLOAD.staff, qywxUserId: 'zhangxl' },
    });
    expect(parsed.staff.qywxUserId).toBe('zhangxl');
  });

  it('staff.qywxUserId 空串被拒（z.string().min(1).optional()）', () => {
    const res = StaffTicketPayloadSchema.safeParse({
      ...EXAMPLE_STAFF_TICKET_PAYLOAD,
      staff: { ...EXAMPLE_STAFF_TICKET_PAYLOAD.staff, qywxUserId: '' },
    });
    expect(res.success).toBe(false);
  });
});

describe('开放通道 scope 黄金清单契约（防两仓漂移）', () => {
  it('黄金清单每项非空字符串且无重复', () => {
    expect(OPEN_MALL_SCOPES.length).toBeGreaterThan(0);
    for (const scope of OPEN_MALL_SCOPES) {
      expect(typeof scope).toBe('string');
      expect(scope.trim().length).toBeGreaterThan(0);
    }
    expect(new Set(OPEN_MALL_SCOPES).size).toBe(OPEN_MALL_SCOPES.length);
  });

  it('黄金清单中 query:guide_stores 位于 query:guide_overview 之后、staff:ticket 之前（与 mono 顺序一致）', () => {
    const i = OPEN_MALL_SCOPES.indexOf('query:guide_stores');
    expect(i).toBeGreaterThan(0);
    expect(OPEN_MALL_SCOPES[i - 1]).toBe('query:guide_overview');
    expect(OPEN_MALL_SCOPES[i + 1]).toBe('staff:ticket');
  });

  it('黄金清单包含 write:person_bind 与 write:staff_notify（共 17 项，与 mono 顺序一致）', () => {
    expect(OPEN_MALL_SCOPES).toHaveLength(17);
    const bindIdx = OPEN_MALL_SCOPES.indexOf('write:person_bind');
    expect(bindIdx).toBeGreaterThan(0);
    expect(OPEN_MALL_SCOPES[bindIdx - 1]).toBe('write:guide_stores');
    const notifyIdx = OPEN_MALL_SCOPES.indexOf('write:staff_notify');
    expect(notifyIdx).toBe(bindIdx + 1);
    expect(OPEN_MALL_SCOPES[OPEN_MALL_SCOPES.length - 1]).toBe('write:staff_notify');
  });

  it('契约内所有 scope 常量均 ∈ 黄金清单', () => {
    const golden = new Set<string>(OPEN_MALL_SCOPES);
    for (const scope of [
      ...Object.values(QUERY_SCOPES),
      ...Object.values(OPEN_WRITE_SCOPES),
      STAFF_TICKET_SCOPE,
      STAFF_BIND_WECOM_IDENTITY_SCOPE,
      NOTIFY_STAFF_WECOM_SCOPE,
    ]) {
      expect(golden.has(scope)).toBe(true);
    }
  });
});

describe('员工企微通知统一推送契约 notify_staff_wecom（meiliclub → mono 开放写入端点）', () => {
  it('端点路径与 scope 钉死（mono 侧同名同路径）', () => {
    expect(NOTIFY_STAFF_WECOM_ENDPOINT).toBe('/open/mall/notify/staff-wecom');
    expect(NOTIFY_STAFF_WECOM_SCOPE).toBe('write:staff_notify');
  });

  it('请求/响应示例通过 schema', () => {
    expect(NotifyStaffWecomRequestSchema.parse(EXAMPLE_NOTIFY_STAFF_WECOM_REQUEST)).toEqual(
      EXAMPLE_NOTIFY_STAFF_WECOM_REQUEST,
    );
    expect(NotifyStaffWecomResponseSchema.parse(EXAMPLE_NOTIFY_STAFF_WECOM_RESPONSE)).toEqual(
      EXAMPLE_NOTIFY_STAFF_WECOM_RESPONSE,
    );
  });

  it('请求 schema：msgType 默认 template_card、字符串 trim、边界与可选字段校验', () => {
    expect(
      NotifyStaffWecomRequestSchema.parse({
        wecomUserId: '  zhangxl  ',
        title: ' 新顾客绑定 ',
        body: ' 顾客「小美」已绑定 ',
      }),
    ).toEqual({
      wecomUserId: 'zhangxl',
      msgType: 'template_card',
      title: '新顾客绑定',
      body: '顾客「小美」已绑定',
    });
    expect(
      NotifyStaffWecomRequestSchema.parse({
        wecomUserId: 'zhangxl',
        msgType: 'text',
        title: 't',
        body: 'b',
      }).msgType,
    ).toBe('text');

    expect(
      NotifyStaffWecomRequestSchema.safeParse({ wecomUserId: '   ', title: 't', body: 'b' })
        .success,
    ).toBe(false);
    expect(
      NotifyStaffWecomRequestSchema.safeParse({ wecomUserId: 'u', title: '', body: 'b' }).success,
    ).toBe(false);
    expect(
      NotifyStaffWecomRequestSchema.safeParse({ wecomUserId: 'u', title: 't', body: '' }).success,
    ).toBe(false);
    expect(
      NotifyStaffWecomRequestSchema.safeParse({
        wecomUserId: 'u',
        msgType: 'markdown',
        title: 't',
        body: 'b',
      }).success,
    ).toBe(false);
    expect(
      NotifyStaffWecomRequestSchema.safeParse({
        wecomUserId: 'u',
        title: 't',
        body: 'b',
        brandId: 0,
      }).success,
    ).toBe(false);
    expect(
      NotifyStaffWecomRequestSchema.safeParse({
        wecomUserId: 'u',
        title: 't',
        body: 'b',
        avatarUrl: 'not-a-url',
      }).success,
    ).toBe(false);
  });

  it('响应 schema：status 仅收 SENT/SKIPPED/FAILED，error 最长 500', () => {
    for (const status of ['SENT', 'SKIPPED', 'FAILED'] as const) {
      expect(NotifyStaffWecomResponseSchema.parse({ status })).toEqual({ status });
    }
    expect(
      NotifyStaffWecomResponseSchema.parse({
        status: 'SENT',
        error: 'FALLBACK_TEXT: 卡片被拒(errcode=90207)',
      }),
    ).toEqual({
      status: 'SENT',
      error: 'FALLBACK_TEXT: 卡片被拒(errcode=90207)',
    });
    expect(NotifyStaffWecomResponseSchema.safeParse({ status: 'PENDING' }).success).toBe(false);
    expect(
      NotifyStaffWecomResponseSchema.safeParse({ status: 'FAILED', error: 'x'.repeat(501) })
        .success,
    ).toBe(false);
  });
});

describe('员工端企微身份绑定写回契约 bind_wecom_identity（meiliclub → mono 开放写入端点）', () => {
  it('端点路径与 scope 钉死（mono 侧同名同路径）', () => {
    expect(STAFF_BIND_WECOM_IDENTITY_ENDPOINT).toBe('/open/mall/staff/bind_wecom_identity');
    expect(STAFF_BIND_WECOM_IDENTITY_SCOPE).toBe('write:person_bind');
  });

  it('请求/响应示例通过 schema', () => {
    expect(
      StaffBindWecomIdentityRequestSchema.parse(EXAMPLE_STAFF_BIND_WECOM_IDENTITY_REQUEST),
    ).toEqual(EXAMPLE_STAFF_BIND_WECOM_IDENTITY_REQUEST);
    expect(
      StaffBindWecomIdentityResponseSchema.parse(EXAMPLE_STAFF_BIND_WECOM_IDENTITY_RESPONSE),
    ).toEqual(EXAMPLE_STAFF_BIND_WECOM_IDENTITY_RESPONSE);
  });

  it('请求 schema：wecomUserId/mobile 必填非空，matchedExpertId/matchedGuideId 可选正整数', () => {
    expect(
      StaffBindWecomIdentityRequestSchema.parse({
        wecomUserId: 'zhangxl',
        mobile: '13800000001',
      }),
    ).toEqual({ wecomUserId: 'zhangxl', mobile: '13800000001' });
    expect(
      StaffBindWecomIdentityRequestSchema.safeParse({ wecomUserId: '', mobile: '13800000001' })
        .success,
    ).toBe(false);
    expect(
      StaffBindWecomIdentityRequestSchema.safeParse({ wecomUserId: '   ', mobile: '13800000001' })
        .success,
    ).toBe(false);
    expect(
      StaffBindWecomIdentityRequestSchema.safeParse({ wecomUserId: 'zhangxl', mobile: '' }).success,
    ).toBe(false);
    expect(
      StaffBindWecomIdentityRequestSchema.safeParse({
        wecomUserId: 'zhangxl',
        mobile: '13800000001',
        matchedExpertId: 0,
      }).success,
    ).toBe(false);
    expect(
      StaffBindWecomIdentityRequestSchema.safeParse({
        wecomUserId: 'zhangxl',
        mobile: '13800000001',
        matchedGuideId: 1.5,
      }).success,
    ).toBe(false);
  });

  it('响应 schema：ok=true 可带 personId/staffId/matchedBy；ok=false 的 reason 仅收契约枚举', () => {
    expect(
      StaffBindWecomIdentityResponseSchema.parse({ ok: true, personId: 9001, staffId: 12 }),
    ).toEqual({ ok: true, personId: 9001, staffId: 12 });
    for (const reason of STAFF_BIND_WECOM_IDENTITY_REASONS) {
      expect(StaffBindWecomIdentityResponseSchema.parse({ ok: false, reason }).reason).toBe(reason);
    }
    expect(
      StaffBindWecomIdentityResponseSchema.safeParse({ ok: false, reason: 'UNKNOWN_REASON' })
        .success,
    ).toBe(false);
    expect(StaffBindWecomIdentityResponseSchema.safeParse({}).success).toBe(false);
  });
});

describe('人员主档批 2 契约可选字段（向后兼容）', () => {
  it('experts 字典 personExtId 可选：旧字典缺省仍通过，带正整数通过', () => {
    const base = EXAMPLE_EXPERTS_PAGE.items[0];
    // 旧字典（无 personExtId）兼容
    expect(ExpertsPageSchema.parse({ items: [base], hasMore: false }).items[0].personExtId).toBe(
      undefined,
    );
    // 新字典带 personExtId
    expect(
      ExpertsPageSchema.parse({ items: [{ ...base, personExtId: 701 }], hasMore: false }).items[0]
        .personExtId,
    ).toBe(701);
    // 字段口径与 mono 一致：int().positive().optional()（非正整数/字符串/null 拒绝）
    for (const bad of ['701', 0, -1, 7.5, null]) {
      expect(
        ExpertsPageSchema.safeParse({ items: [{ ...base, personExtId: bad }], hasMore: false })
          .success,
        `personExtId=${JSON.stringify(bad)} 应被拒`,
      ).toBe(false);
    }
  });

  it('员工票 staff.personExtId 可选：旧票缺省仍通过，带正整数通过', () => {
    const oldTicket = StaffTicketPayloadSchema.parse(EXAMPLE_STAFF_TICKET_PAYLOAD);
    expect(oldTicket.staff.personExtId).toBeUndefined();

    const withPerson = StaffTicketPayloadSchema.parse({
      ...EXAMPLE_STAFF_TICKET_PAYLOAD,
      staff: { ...EXAMPLE_STAFF_TICKET_PAYLOAD.staff, personExtId: 801 },
    });
    expect(withPerson.staff.personExtId).toBe(801);

    for (const bad of ['801', 0, -1, 7.5, null]) {
      expect(
        StaffTicketPayloadSchema.safeParse({
          ...EXAMPLE_STAFF_TICKET_PAYLOAD,
          staff: { ...EXAMPLE_STAFF_TICKET_PAYLOAD.staff, personExtId: bad },
        }).success,
        `personExtId=${JSON.stringify(bad)} 应被拒`,
      ).toBe(false);
    }
  });
});

describe('组织人员主数据收口 P0 契约可选字段（向后兼容）', () => {
  it('experts 字典 wecomUserid 可选：旧字典缺省仍通过，带字符串通过，非字符串拒绝', () => {
    const base = EXAMPLE_EXPERTS_PAGE.items[0];
    expect(ExpertsPageSchema.parse({ items: [base], hasMore: false }).items[0].wecomUserid).toBe(
      undefined,
    );
    expect(
      ExpertsPageSchema.parse({
        items: [{ ...base, wecomUserid: 'wangxl' }],
        hasMore: false,
      }).items[0].wecomUserid,
    ).toBe('wangxl');
    for (const bad of [123, null, {}]) {
      expect(
        ExpertsPageSchema.safeParse({ items: [{ ...base, wecomUserid: bad }], hasMore: false })
          .success,
        `wecomUserid=${JSON.stringify(bad)} 应被拒`,
      ).toBe(false);
    }
  });

  it('dealers 字典 wecomDeptId 可选：旧字典缺省仍通过，带字符串通过，非字符串拒绝', () => {
    const base = EXAMPLE_DEALERS_PAGE.items[0];
    expect(DealersPageSchema.parse({ items: [base], hasMore: false }).items[0].wecomDeptId).toBe(
      undefined,
    );
    expect(
      DealersPageSchema.parse({
        items: [{ ...base, wecomDeptId: '12' }],
        hasMore: false,
      }).items[0].wecomDeptId,
    ).toBe('12');
    for (const bad of [12, null]) {
      expect(
        DealersPageSchema.safeParse({ items: [{ ...base, wecomDeptId: bad }], hasMore: false })
          .success,
        `wecomDeptId=${JSON.stringify(bad)} 应被拒`,
      ).toBe(false);
    }
  });

  it('person_map 分页契约：端点路径 + 示例恒过 schema', () => {
    expect(PERSON_MAP_ENDPOINT).toBe('/open/mall/query/person_map');
    expect(PersonMapPageSchema.parse(EXAMPLE_PERSON_MAP_PAGE)).toEqual(EXAMPLE_PERSON_MAP_PAGE);
    expect(
      PersonMapQuerySchema.parse({ since: '2026-12-31 10:00:00', cursor: 'c1', limit: 100 }),
    ).toEqual({ since: '2026-12-31 10:00:00', cursor: 'c1', limit: 100 });
    // limit 边界：1..500，越界/非整数拒绝
    expect(PersonMapQuerySchema.safeParse({ limit: 1 }).success).toBe(true);
    expect(PersonMapQuerySchema.safeParse({ limit: 500 }).success).toBe(true);
    expect(PersonMapQuerySchema.safeParse({ limit: 0 }).success).toBe(false);
    expect(PersonMapQuerySchema.safeParse({ limit: 501 }).success).toBe(false);
    expect(PersonMapQuerySchema.safeParse({ limit: 1.5 }).success).toBe(false);
    expect(PersonMapItemSchema.safeParse({ personId: 0 }).success).toBe(false);
  });

  it('person_map 响应兼容 mono 实际形态：version/serverTime + 数字 status + 可选 wecomUserids', () => {
    const parsed = PersonMapPageSchema.parse({
      version: 1,
      items: [
        {
          personId: 9001,
          personName: '王小丽',
          phone: null,
          wecomUserid: 'wangxl',
          wecomUserids: ['wangxl', 'wangxl2'],
          expertIds: [301],
          guideIds: [],
          staffIds: [12],
          baseUserIds: [],
          status: 2,
          mergedIntoId: 9100,
          updatedAt: '2026-12-31T10:00:00+08:00',
        },
      ],
      nextCursor: 'opaque-cursor',
      hasMore: true,
      serverTime: '2026-12-31T10:00:01+08:00',
    });
    expect(parsed.version).toBe(1);
    expect(parsed.serverTime).toBe('2026-12-31T10:00:01+08:00');
    expect(parsed.items[0].wecomUserids).toEqual(['wangxl', 'wangxl2']);
    // 旧形态（无 version/serverTime/wecomUserids）仍通过
    expect(
      PersonMapPageSchema.parse({
        items: [{ ...EXAMPLE_PERSON_MAP_PAGE.items[0], wecomUserids: undefined }],
        nextCursor: null,
        hasMore: false,
      }).version,
    ).toBeUndefined();
  });
});

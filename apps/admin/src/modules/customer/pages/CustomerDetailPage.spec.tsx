import { type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { renderWithProviders } from '../../../test/render';

const mockTrpc = vi.hoisted(() => ({
  customer: { getOne: { query: vi.fn() } },
  channel: {
    binding: {
      history: { query: vi.fn() },
      rebind: { mutate: vi.fn() },
    },
  },
  wechatKf: {
    contact: { update: { mutate: vi.fn() }, updateProfile: { mutate: vi.fn() } },
    contactMemory: {
      getMany: { query: vi.fn() },
      save: { mutate: vi.fn() },
      confirm: { mutate: vi.fn() },
      setLock: { mutate: vi.fn() },
      remove: { mutate: vi.fn() },
    },
    session: { getMany: { query: vi.fn() } },
  },
  order: { getMany: { query: vi.fn() } },
  coupon: { issued: { getMany: { query: vi.fn() } } },
  points: {
    ledger: { getMany: { query: vi.fn() } },
    adjustPoints: { mutate: vi.fn() },
  },
  employee: { getMany: { query: vi.fn() } },
  store: { getMany: { query: vi.fn() } },
  tagDef: { getMany: { query: vi.fn() } },
  contactTag: { addTags: { mutate: vi.fn() }, removeTag: { mutate: vi.fn() } },
  skin: {
    report: {
      list: { query: vi.fn() },
      getOne: { query: vi.fn() },
    },
  },
}));

vi.mock('../../../shared/trpc/trpcClient', () => ({
  getTrpcClient: () => mockTrpc,
}));

vi.mock('../../../shared/auth', () => ({
  useAuth: () => ({
    user: { roles: [{ slug: 'super_admin' }], permissions: [] },
  }),
}));

vi.mock('../../../shared/components/PermissionGuard', () => ({
  PermissionGuard: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

if (!('ResizeObserver' in globalThis)) {
  class ResizeObserverMock {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = ResizeObserverMock;
}

import { CustomerDetailPage } from './CustomerDetailPage';

const CUSTOMER_DETAIL = {
  id: 'c1',
  contactId: 'c1',
  userId: 'u1',
  mergeStatus: 'MERGED' as const,
  nickname: '林小美',
  avatarUrl: null,
  phone: '13800138000',
  gender: 2,
  status: 'ACTIVE',
  intentLevel: 'HIGH',
  openId: 'kf_open_1',
  unionId: 'union_1',
  externalUserId: 'ext_1',
  userOpenid: 'wx_open_1',
  userUnionid: 'union_1',
  username: 'linxiaomei',
  email: null,
  utmSource: 'douyin',
  utmMedium: null,
  utmCampaign: null,
  paidAmountFen: 58000,
  totalPaidFen: 128000,
  pointsBalance: 320,
  cycleGrowthValue: 600,
  lifetimeGrowthValue: 1800,
  currentCycleEndAt: '2027-06-01T00:00:00.000Z',
  level: { id: 'lv2', name: '金卡会员', icon: null },
  ownerEmployeeId: 'emp_owner',
  ownerName: '张销售',
  ownerWecomUserid: 'zhang_sales',
  hasAdvisor: true,
  advisorStaffId: 'staff_1',
  advisorStaffName: '李美容师',
  advisorStaffPhone: '13900001111',
  advisorEmployeeId: 'emp_advisor',
  advisorEmployeeName: '李美容师',
  advisorStoreId: 'store_1',
  advisorStoreName: '罗丽芬滨江旗舰店',
  advisorWecomPaired: true,
  activeBinding: {
    id: 'bind_1',
    source: 'WECOM_ADD',
    createdAt: '2026-12-01T10:00:00.000Z',
    storeId: 'store_1',
    storeName: '罗丽芬滨江旗舰店',
    storeStaffId: 'staff_1',
    storeStaffName: '李美容师',
  },
  profileSummary: '混合偏干肌，关注补水维稳与抗初老。',
  profilePoints: null,
  profileUpdatedAt: '2026-12-10T08:00:00.000Z',
  tags: [{ name: '高意向', source: 'MANUAL' }],
  metadata: null,
  firstActiveAt: '2026-10-01T00:00:00.000Z',
  lastActiveAt: '2026-12-20T09:00:00.000Z',
  createdAt: '2026-10-01T00:00:00.000Z',
  counts: { orders: 1, coupons: 1, memories: 1, sessions: 1, skinReports: 1 },
  recentSkinReports: [
    {
      id: 'sr1',
      source: 'SOFT',
      skinType: '混合偏干',
      concerns: ['缺水干燥'],
      summary: '角质层偏干，建议加强补水修护。',
      reportedAt: '2026-12-18T10:00:00.000Z',
    },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  mockTrpc.customer.getOne.query.mockResolvedValue(CUSTOMER_DETAIL);
  mockTrpc.channel.binding.history.query.mockResolvedValue([]);
  mockTrpc.wechatKf.contactMemory.getMany.query.mockResolvedValue({
    items: [
      {
        id: 'm1',
        contactId: 'c1',
        type: 'TABOO',
        subject: '酒精过敏',
        content: '含高浓度酒精护肤品会泛红',
        confidence: 0.95,
        status: 'ACTIVE',
        sourceType: 'profile_run',
        lockedAt: null,
        updatedAt: '2026-12-15T10:00:00.000Z',
      },
    ],
    total: 1,
  });
  mockTrpc.order.getMany.query.mockResolvedValue({
    items: [
      {
        id: 'ord_1',
        orderNo: 'ORD20261220001',
        source: 'MINIAPP',
        status: 'COMPLETED',
        totalAmountFen: 128000,
        createdAt: '2026-12-19T12:00:00.000Z',
        product: { id: 'p1', name: '修护精华液' },
      },
    ],
    total: 1,
  });
  mockTrpc.coupon.issued.getMany.query.mockResolvedValue({
    items: [
      {
        id: 'cp1',
        token: 'tok_12345678',
        status: 'ISSUED',
        issuedVia: 'STORE_CLAIM',
        expireAt: '2027-01-31T00:00:00.000Z',
        createdAt: '2026-12-10T00:00:00.000Z',
        template: { id: 'ct1', name: '到店水光体验券' },
        order: null,
      },
    ],
    total: 1,
  });
  mockTrpc.points.ledger.getMany.query.mockResolvedValue({
    items: [
      {
        id: 'pl1',
        delta: 120,
        balanceAfter: 320,
        reason: '下单消费奖励',
        reasonCode: 'ORDER_PAID',
        createdAt: '2026-12-19T12:05:00.000Z',
      },
    ],
    total: 1,
  });
  mockTrpc.wechatKf.session.getMany.query.mockResolvedValue({
    items: [
      {
        id: 'sess_1',
        sessionKey: 'sk_1',
        openKfId: 'wk_123',
        state: 'CONVERTED',
        intentLevel: 'HIGH',
        kfServiceState: 1,
        sessionRound: 2,
        turnCount: 8,
        lastActiveAt: '2026-12-19T11:30:00.000Z',
      },
    ],
    total: 1,
  });
  mockTrpc.skin.report.list.query.mockResolvedValue({
    items: [
      {
        id: 'sr1',
        source: 'SOFT',
        skinType: '混合偏干',
        concerns: ['缺水干燥'],
        summary: '角质层偏干，建议加强补水修护。',
        overallScore: 72,
        recommendCount: 2,
        recommendServiceCount: 1,
        recommendGoodsCount: 1,
        hasClaimedCouponAfter: true,
        hasOrderedAfter: false,
        reportedAt: '2026-12-18T10:00:00.000Z',
      },
    ],
    total: 1,
  });
  mockTrpc.skin.report.getOne.query.mockResolvedValue({
    id: 'sr1',
    userId: 'u1',
    contactId: 'c1',
    customerId: 'c1',
    user: { id: 'u1', nickname: '林小美', avatar: null, phone: '13800138000' },
    source: 'SOFT',
    skinType: '混合偏干',
    concerns: ['缺水干燥'],
    summary: '角质层偏干，建议加强补水修护。',
    advice: ['早晚温和补水'],
    answers: null,
    overallScore: 72,
    metricViews: [],
    recommend: { items: [] },
    hasPhoto: false,
    consentAt: null,
    hasClaimedCouponAfter: true,
    hasOrderedAfter: false,
    reportedAt: '2026-12-18T10:00:00.000Z',
    createdAt: '2026-12-18T10:00:00.000Z',
  });
});

function renderCustomerPage(route = '/customers/c1') {
  return renderWithProviders(
    <Routes>
      <Route path="/customers/:id" element={<CustomerDetailPage />} />
    </Routes>,
    { route },
  );
}

describe('CustomerDetailPage（客户 360 详情页）', () => {
  it('展示客户摘要、双口径归属并列与不一致人话解释、以及测肤记录', async () => {
    renderCustomerPage();

    expect(await screen.findByRole('heading', { name: '林小美' })).toBeInTheDocument();
    expect(screen.getByText('专属美容师（已加企微绑定）')).toBeInTheDocument();
    expect(screen.getByText('归属销售（任务派单）')).toBeInTheDocument();
    expect(screen.getByText(/两者业务口径相互独立/)).toBeInTheDocument();
    expect(screen.getByText('角质层偏干，建议加强补水修护。')).toBeInTheDocument();
  });

  it('可切换画像与记忆、订单与卡券、积分与会员、客服会话 4 个业务 Tab', async () => {
    renderCustomerPage();
    await screen.findByRole('heading', { name: '林小美' });

    fireEvent.click(screen.getByRole('tab', { name: /画像与记忆/ }));
    expect(await screen.findByText('混合偏干肌，关注补水维稳与抗初老。')).toBeInTheDocument();
    expect(await screen.findByText('酒精过敏')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: /订单与卡券/ }));
    const orderLink = await screen.findByRole('link', { name: 'ORD20261220001' });
    expect(orderLink).toHaveAttribute('href', '/orders/ord_1');
    expect(await screen.findByText('到店水光体验券')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: /积分与会员/ }));
    expect(await screen.findByText('下单消费奖励')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '手动调分' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: /客服会话/ }));
    expect(await screen.findByText('sess_1')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '进入会话' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: /测肤记录/ }));
    expect(await screen.findByText('72 分')).toBeInTheDocument();
    expect(screen.getByText('服务 1 · 商品 1')).toBeInTheDocument();
    expect(mockTrpc.skin.report.list.query).toHaveBeenCalledWith({
      userId: 'u1',
      page: 1,
      pageSize: 10,
    });
  });
});

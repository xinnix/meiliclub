import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { renderWithProviders } from '../../../test/render';

const mockTrpc = vi.hoisted(() => ({
  store: {
    getDetail: { query: vi.fn() },
    update: { mutate: vi.fn() },
  },
  channel: {
    guide: { stores: { query: vi.fn() } },
  },
  dashboard: {
    getStoreHealthTrend: { query: vi.fn() },
  },
  merchant: {
    bindExisting: { mutate: vi.fn() },
    bindCandidates: { query: vi.fn() },
  },
  settlement: {
    getProfitSharingEngineStatus: { query: vi.fn() },
  },
}));

const authState = vi.hoisted(() => ({
  user: { roles: [{ slug: 'super_admin' }], permissions: [] as string[] } as {
    roles: { slug: string }[];
    permissions: string[];
  },
}));

vi.mock('../../../shared/trpc/trpcClient', () => ({
  getTrpcClient: () => mockTrpc,
}));

vi.mock('../../../shared/auth', () => ({
  useAuth: () => ({ user: authState.user }),
}));

vi.mock('../../../shared/auth/AuthContext', () => ({
  useAuth: () => ({ user: authState.user }),
}));

vi.mock('@refinedev/core', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('@refinedev/core');
  return {
    ...actual,
    useList: () => ({ result: { data: [] } }),
  };
});

if (!('ResizeObserver' in globalThis)) {
  class ResizeObserverMock {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = ResizeObserverMock;
}

import { StoreDetailPage } from './StoreDetailPage';

const STORE_DETAIL = {
  id: 'store_1',
  name: '罗丽芬滨江旗舰店',
  code: 'HZ-BJ-001',
  address: '杭州市滨江区江南大道 100 号',
  phone: '0571-88886666',
  province: '浙江省',
  city: '杭州市',
  district: '滨江区',
  latitude: 30.20841,
  longitude: 120.21201,
  status: 'ACTIVE',
  sort: 1,
  remark: '重点标杆门店',
  liveCodeId: 'lc_1',
  externalId: 9001,
  sourceUpdatedAt: '2026-12-20T02:00:00.000Z',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-12-20T02:00:00.000Z',
  dealer: {
    id: 'd1',
    externalId: 101,
    dealerCode: 'DLR-ZJ-01',
    name: '浙江华东经销商',
    level: '地区',
    phone: '13800001111',
    contact: '王总',
    province: '浙江省',
    city: '杭州市',
    district: null,
    isActive: true,
  },
  liveCode: {
    id: 'lc_1',
    name: '滨江店专属活码',
    state: 'lc_binjiang01',
    status: 'ACTIVE',
    qrUrl: 'https://example.com/qr-binjiang.png',
    scene: 2,
    memberUserids: ['emp1', 'emp2'],
  },
  staff: [
    {
      id: 'st1',
      externalId: 501,
      salerCode: 'EX501',
      name: '李美容师',
      phone: '13900001111',
      status: 'ACTIVE',
      isActive: true,
      employeeId: 'emp1',
      sourceUpdatedAt: '2026-12-20T02:00:00.000Z',
      employee: {
        id: 'emp1',
        name: '李美容师',
        wecomUserid: 'li_beautician',
        phone: '13900001111',
        isActive: true,
      },
    },
  ],
  merchant: {
    id: 'm1',
    ownerType: 'STORE',
    merchantShortname: '罗丽芬滨江店',
    merchantFullName: '杭州滨江罗丽芬美容馆',
    servicePhone: '0571-88886666',
    subMchid: '1900008888',
    applyState: 'FINISH',
    signState: 'SIGNED',
    profitSharingStatus: 'RECEIVER_ADDED',
    brandStoreJoined: true,
    isDirectOperated: false,
    bindSource: 'APPLY4SUB',
    updatedAt: '2026-12-19T10:00:00.000Z',
    applyments: [],
  },
  wecomDepartments: [
    {
      deptId: 2001,
      name: '杭州滨江旗舰店',
      parentId: 100,
      employeeCount: 4,
      syncedAt: '2026-12-20T01:00:00.000Z',
    },
  ],
  counts: {
    staffTotal: 1,
    staffActive: 1,
    staffPaired: 1,
    activeBindings: 46,
    orders: 120,
    wecomDepts: 1,
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  authState.user = { roles: [{ slug: 'super_admin' }], permissions: [] };
  mockTrpc.merchant.bindExisting.mutate.mockResolvedValue({ id: 'm1' });
  mockTrpc.settlement.getProfitSharingEngineStatus.query.mockResolvedValue({
    brandSharingEnabled: true,
  });
  mockTrpc.store.getDetail.query.mockResolvedValue(STORE_DETAIL);
  mockTrpc.channel.guide.stores.query.mockResolvedValue({
    generatedAt: '2026-12-20T03:00:00.000Z',
    guides: [
      {
        guideExtId: 88,
        name: '周美导',
        guideCode: 'GD88',
        ownerType: 'DEALER',
        dealerId: 101,
        dealerName: '浙江华东经销商',
        storeCount: 1,
        stores: [{ storeExtId: 9001, name: '罗丽芬滨江旗舰店' }],
      },
    ],
  });
  mockTrpc.dashboard.getStoreHealthTrend.query.mockResolvedValue([
    {
      date: '2026-12-19',
      storeExternalId: '9001',
      storeName: '罗丽芬滨江旗舰店',
      grade: 'GREEN',
      totalScore: 86.5,
      fiveScores: { acquisition: 85, visit: 90, performance: 88, team: 82, customer: 87 },
      metrics: {},
      missingMetrics: [],
    },
  ]);
});

function renderStorePage(route = '/stores/store_1') {
  return renderWithProviders(
    <Routes>
      <Route path="/stores/:id" element={<StoreDetailPage />} />
    </Routes>,
    { route },
  );
}

describe('StoreDetailPage（门店 360 详情页）', () => {
  it('展示门店中台来源徽标、一物一码只读提示与基础档案', async () => {
    renderStorePage();

    expect(await screen.findByRole('heading', { name: '罗丽芬滨江旗舰店' })).toBeInTheDocument();
    expect(screen.getByText(/来源：一物一码中台/)).toBeInTheDocument();
    expect(
      screen.getByText(/基础档案同步自一物一码中台，新增、迁属、停用请在一物一码后台操作/),
    ).toBeInTheDocument();
    expect(screen.getByText('浙江华东经销商')).toBeInTheDocument();
  });

  it('切换人员/美导/企微部门、获客码与商户进件、门店健康趋势 Tab 正常渲染', async () => {
    renderStorePage();
    await screen.findByRole('heading', { name: '罗丽芬滨江旗舰店' });

    fireEvent.click(screen.getByRole('tab', { name: /人员、美导与企微部门/ }));
    expect(await screen.findByText('EX501')).toBeInTheDocument();
    expect(await screen.findByText(/周美导/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '管理企微部门映射' })).toHaveAttribute(
      'href',
      '/channel-org?tab=dept-mapping',
    );

    fireEvent.click(screen.getByRole('tab', { name: /获客码与商户进件/ }));
    expect(await screen.findByText('lc_binjiang01')).toBeInTheDocument();
    expect(screen.getByText('1900008888')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '前往门店活码管理' })).toHaveAttribute(
      'href',
      '/live-codes?tab=store',
    );
    expect(screen.getByRole('link', { name: '前往商户进件台账' })).toHaveAttribute(
      'href',
      '/merchants',
    );
    expect(screen.getByRole('link', { name: '前往获客码中心-门店群' })).toHaveAttribute(
      'href',
      '/live-codes?tab=group',
    );

    fireEvent.click(screen.getByRole('tab', { name: /门店健康趋势/ }));
    expect(await screen.findByText(/综合分 86.5/)).toBeInTheDocument();
    expect(screen.getByText('绿档健康')).toBeInTheDocument();
  });

  it('已配置门店客户群时展示群数/人数/二维码与自动扩群配置', async () => {
    mockTrpc.store.getDetail.query.mockResolvedValue({
      ...STORE_DETAIL,
      storeGroupCode: {
        id: 'gc_1',
        name: '滨江店客户群',
        state: 'gc_abc123',
        status: 'ACTIVE',
        qrUrl: 'https://example.com/qr-group.png',
        autoCreateRoom: true,
        roomBaseName: '滨江店福利群',
        roomBaseId: 1,
        seedChatIds: ['c1', 'c2'],
        updatedAt: '2026-12-24T00:00:00.000Z',
        chats: [
          {
            id: 'r1',
            chatId: 'c1',
            name: '种子群1',
            ownerUserid: 'emp1',
            memberCount: 10,
            customerCount: 8,
            isSeed: true,
            status: 'NORMAL',
            syncedAt: null,
          },
          {
            id: 'r2',
            chatId: 'c2',
            name: '种子群2',
            ownerUserid: 'emp1',
            memberCount: 20,
            customerCount: 18,
            isSeed: true,
            status: 'NORMAL',
            syncedAt: null,
          },
          {
            id: 'r3',
            chatId: 'c3',
            name: '已解散群',
            ownerUserid: 'emp1',
            memberCount: 99,
            customerCount: 99,
            isSeed: false,
            status: 'DISMISSED',
            syncedAt: null,
          },
        ],
      },
    });
    renderStorePage();
    await screen.findByRole('heading', { name: '罗丽芬滨江旗舰店' });

    fireEvent.click(screen.getByRole('tab', { name: /获客码与商户进件/ }));
    expect(await screen.findByText('滨江店客户群')).toBeInTheDocument();
    expect(screen.getByText('2 群 / 30 人（外部客户 26 人）')).toBeInTheDocument();
    expect(screen.getByText('滨江店福利群 + 序号（起始 1）')).toBeInTheDocument();
    expect(screen.getByText('gc_abc123')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /下载群二维码/ })).toHaveAttribute(
      'href',
      'https://example.com/qr-group.png',
    );
  });

  it('有 merchant:manage 权限：展示修改商户绑定按钮，点击打开预选当前门店的抽屉并提交 STORE payload', async () => {
    authState.user = { roles: [], permissions: ['merchant:manage'] };
    renderStorePage();
    await screen.findByRole('heading', { name: '罗丽芬滨江旗舰店' });

    fireEvent.click(screen.getByRole('tab', { name: /获客码与商户进件/ }));
    const bindBtn = await screen.findByRole('button', { name: '修改商户绑定' });
    fireEvent.click(bindBtn);

    expect(await screen.findByText(/绑定主体：门店 · 罗丽芬滨江旗舰店/)).toBeInTheDocument();
    expect(document.querySelector('.ant-select-selector')).toBeNull();

    fireEvent.change(screen.getByPlaceholderText('已有特约商户号（纯数字）'), {
      target: { value: '1900008888' },
    });
    fireEvent.change(screen.getByPlaceholderText(/商户全称/), {
      target: { value: '杭州滨江罗丽芬美容馆' },
    });
    fireEvent.click(screen.getByRole('button', { name: '保存绑定' }));

    await waitFor(() =>
      expect(mockTrpc.merchant.bindExisting.mutate).toHaveBeenCalledWith({
        ownerType: 'STORE',
        isDirectOperated: false,
        merchantFullName: '杭州滨江罗丽芬美容馆',
        merchantShortname: undefined,
        storeId: 'store_1',
        brandStoreJoined: false,
        subMchid: '1900008888',
      }),
    );
  });

  it('该门店尚未绑定商户时展示「绑定已有特约商户 / 标记直营」入口', async () => {
    authState.user = { roles: [], permissions: ['merchant:manage'] };
    mockTrpc.store.getDetail.query.mockResolvedValue({ ...STORE_DETAIL, merchant: null });
    renderStorePage();
    await screen.findByRole('heading', { name: '罗丽芬滨江旗舰店' });

    fireEvent.click(screen.getByRole('tab', { name: /获客码与商户进件/ }));
    expect(
      await screen.findByRole('button', { name: '绑定已有特约商户 / 标记直营' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '前往商户进件台账' })).toBeInTheDocument();
  });

  it('无 merchant:manage 权限：不展示绑定入口按钮但保留商户进件台账链接', async () => {
    authState.user = { roles: [], permissions: [] };
    renderStorePage();
    await screen.findByRole('heading', { name: '罗丽芬滨江旗舰店' });

    fireEvent.click(screen.getByRole('tab', { name: /获客码与商户进件/ }));
    expect(await screen.findByText('1900008888')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /修改商户绑定|绑定已有特约商户/ }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: '前往商户进件台账' })).toBeInTheDocument();
  });
});

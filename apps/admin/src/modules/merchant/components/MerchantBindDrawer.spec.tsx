import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { renderWithAntd } from '../../../test/render';

const mocks = vi.hoisted(() => ({
  merchant: {
    bindExisting: { mutate: vi.fn() },
    bindCandidates: { query: vi.fn() },
  },
  settlement: {
    getProfitSharingEngineStatus: { query: vi.fn() },
  },
}));

vi.mock('../../../shared/trpc/trpcClient', () => ({
  getTrpcClient: () => mocks,
}));

if (!('ResizeObserver' in globalThis)) {
  class ResizeObserverMock {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = ResizeObserverMock;
}

import { MerchantBindDrawer } from './MerchantBindDrawer';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.merchant.bindExisting.mutate.mockResolvedValue({ id: 'm-1' });
  mocks.merchant.bindCandidates.query.mockResolvedValue({
    stores: [{ id: 'store-1', name: '思明门店', code: 'S001' }],
    dealers: [{ id: 'dealer-1', name: '厦门经销商', level: '地区' }],
  });
  mocks.settlement.getProfitSharingEngineStatus.query.mockResolvedValue({
    brandSharingEnabled: true,
  });
});

function fillMerchantInputs(subMchid: string, fullName: string, shortname?: string) {
  fireEvent.change(screen.getByPlaceholderText('已有特约商户号（纯数字）'), {
    target: { value: subMchid },
  });
  fireEvent.change(
    screen.getByPlaceholderText(
      '商户全称（营业执照全称；添加分账接收方时必填，须与微信登记全称一致）',
    ),
    { target: { value: fullName } },
  );
  if (shortname !== undefined) {
    fireEvent.change(screen.getByPlaceholderText('商户简称（选填）'), {
      target: { value: shortname },
    });
  }
}

describe('MerchantBindDrawer', () => {
  it('未锁定目标：加载候选下拉，选中门店后提交 payload 含 storeId 与品牌分账勾选', async () => {
    const onClose = vi.fn();
    const onSuccess = vi.fn();
    renderWithAntd(<MerchantBindDrawer open onClose={onClose} onSuccess={onSuccess} />);

    await waitFor(() => expect(mocks.merchant.bindCandidates.query).toHaveBeenCalled());

    // 打开目标下拉并选择门店
    const selectors = document.querySelectorAll('.ant-select-selector');
    expect(selectors.length).toBe(2);
    fireEvent.mouseDown(selectors[1]);
    fireEvent.click(await screen.findByTitle('思明门店（S001）'));

    fillMerchantInputs('1900000900', '厦门罗丽芬美容店', '罗丽芬思明店');
    fireEvent.click(screen.getByRole('checkbox', { name: /已通过连锁品牌工具箱加入本品牌/ }));

    fireEvent.click(screen.getByRole('button', { name: '保存绑定' }));

    await waitFor(() =>
      expect(mocks.merchant.bindExisting.mutate).toHaveBeenCalledWith({
        ownerType: 'STORE',
        isDirectOperated: false,
        merchantFullName: '厦门罗丽芬美容店',
        merchantShortname: '罗丽芬思明店',
        storeId: 'store-1',
        brandStoreJoined: true,
        subMchid: '1900000900',
      }),
    );
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSuccess).toHaveBeenCalledTimes(1);
  });

  it('锁定经销商：隐藏类型/目标选择器与直营选项，不请求候选，提交 ownerType=DEALER + dealerId', async () => {
    const onClose = vi.fn();
    renderWithAntd(
      <MerchantBindDrawer
        open
        onClose={onClose}
        lockTarget={{ ownerType: 'DEALER', targetId: 'dealer-1', targetLabel: '厦门经销商' }}
      />,
    );

    expect(mocks.merchant.bindCandidates.query).not.toHaveBeenCalled();
    expect(document.querySelectorAll('.ant-select-selector').length).toBe(0);
    expect(screen.getByText(/绑定主体：经销商 · 厦门经销商/)).toBeInTheDocument();
    expect(screen.queryByText(/标记为品牌直营店/)).not.toBeInTheDocument();
    expect(screen.queryByText(/已通过连锁品牌工具箱加入本品牌/)).not.toBeInTheDocument();

    fillMerchantInputs('1900000901', '厦门经销商有限公司');
    fireEvent.click(screen.getByRole('button', { name: '保存绑定' }));

    await waitFor(() =>
      expect(mocks.merchant.bindExisting.mutate).toHaveBeenCalledWith({
        ownerType: 'DEALER',
        isDirectOperated: false,
        merchantFullName: '厦门经销商有限公司',
        merchantShortname: undefined,
        dealerId: 'dealer-1',
        subMchid: '1900000901',
      }),
    );
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('锁定门店：可勾选标记品牌直营店并隐藏商户号/全称/简称输入', async () => {
    renderWithAntd(
      <MerchantBindDrawer
        open
        onClose={vi.fn()}
        lockTarget={{ ownerType: 'STORE', targetId: 'store-1', targetLabel: '思明门店' }}
      />,
    );

    expect(screen.getByText(/绑定主体：门店 · 思明门店/)).toBeInTheDocument();
    expect(screen.getByPlaceholderText('已有特约商户号（纯数字）')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('checkbox', { name: /标记为品牌直营店/ }));

    expect(screen.queryByPlaceholderText('已有特约商户号（纯数字）')).not.toBeInTheDocument();
    expect(screen.queryByText(/已通过连锁品牌工具箱加入本品牌/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '保存绑定' }));

    await waitFor(() =>
      expect(mocks.merchant.bindExisting.mutate).toHaveBeenCalledWith({
        ownerType: 'STORE',
        isDirectOperated: true,
        merchantFullName: undefined,
        merchantShortname: undefined,
        storeId: 'store-1',
        brandStoreJoined: false,
      }),
    );
  });

  it('普通服务商分账模式下不展示连锁品牌工具箱选项', async () => {
    mocks.settlement.getProfitSharingEngineStatus.query.mockResolvedValue({
      brandSharingEnabled: false,
    });
    renderWithAntd(
      <MerchantBindDrawer
        open
        onClose={vi.fn()}
        lockTarget={{ ownerType: 'STORE', targetId: 'store-1', targetLabel: '思明门店' }}
      />,
    );

    expect(await screen.findByPlaceholderText('已有特约商户号（纯数字）')).toBeInTheDocument();
    await waitFor(() =>
      expect(mocks.settlement.getProfitSharingEngineStatus.query).toHaveBeenCalled(),
    );
    expect(screen.queryByText(/已通过连锁品牌工具箱加入本品牌/)).not.toBeInTheDocument();
  });

  it('未选目标时提示 warning 且不调用 bindExisting', async () => {
    renderWithAntd(<MerchantBindDrawer open onClose={vi.fn()} />);
    await waitFor(() => expect(mocks.merchant.bindCandidates.query).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('button', { name: '保存绑定' }));

    expect(await screen.findByText('请选择门店')).toBeInTheDocument();
    expect(mocks.merchant.bindExisting.mutate).not.toHaveBeenCalled();
  });
});

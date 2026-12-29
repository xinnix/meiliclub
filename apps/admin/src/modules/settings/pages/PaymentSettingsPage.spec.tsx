import { useMemo, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { SETTING_GROUPS } from '@meiliclub/shared';
import { renderWithAntd } from '../../../test/render';
import { SettingsContext, type SettingsContextValue } from '../components/useSettings';
import type { Edits, GroupState } from '../types';
import { PaymentSettingsPage } from './PaymentSettingsPage';

vi.mock('../../../shared/auth', () => ({
  useAuth: () => ({ user: { roles: ['super_admin'], permissions: [] } }),
}));

const toGroupState = (key: 'wepay' | 'wepay_sp' | 'profit_sharing'): GroupState => {
  const g = SETTING_GROUPS.find((item) => item.key === key)!;
  return {
    key: g.key,
    label: g.label,
    description: g.description,
    domain: g.domain,
    kind: g.kind,
    fields: g.fields.map((f) => ({
      key: f.key,
      label: f.label,
      type: f.type,
      isSecret: f.isSecret,
      derivedOnly: f.derivedOnly ?? false,
      isSet: false,
      source: 'none' as const,
      defaultValue: f.defaultValue,
      options: f.options,
      placeholder: f.placeholder,
      help: f.help,
    })),
  };
};

const GROUPS = [toGroupState('wepay'), toGroupState('wepay_sp'), toGroupState('profit_sharing')];

function renderPage(initialEdits: Edits = {}) {
  const Harness = () => {
    const [edits, setEdits] = useState<Edits>(initialEdits);
    const value = useMemo<SettingsContextValue>(
      () => ({
        groups: GROUPS,
        edits,
        loading: false,
        savingGroup: null,
        setEdit: (key, v) => setEdits((prev) => ({ ...prev, [key]: v })),
        saveGroup: vi.fn(async () => {}),
        clearSetting: vi.fn(async () => {}),
        reload: vi.fn(async () => {}),
        publicOrigin: '',
      }),
      [edits],
    );
    return (
      <SettingsContext.Provider value={value}>
        <PaymentSettingsPage />
      </SettingsContext.Provider>
    );
  };
  renderWithAntd(
    <MemoryRouter>
      <Harness />
    </MemoryRouter>,
  );
}

const findFieldLabel = (label: string) => {
  const matches = screen.getAllByText(label).filter((el) => !el.closest('.ant-tag'));
  if (matches.length === 0) throw new Error(`未找到字段标签：${label}`);
  return matches[0];
};

const inputForLabel = (label: string) => {
  const labelEl = findFieldLabel(label);
  let wrapper = labelEl.parentElement;
  while (wrapper && !wrapper.querySelector('input,textarea')) {
    wrapper = wrapper.parentElement;
  }
  const input = wrapper?.querySelector('input,textarea');
  if (!input) throw new Error(`未找到字段输入框：${label}`);
  return input as HTMLInputElement;
};

const overviewText = () => screen.getByText('配置概览').closest('.ant-alert')?.textContent ?? '';

const switchForLabel = (label: string) => {
  const labelEl = findFieldLabel(label);
  let wrapper = labelEl.parentElement;
  while (wrapper && !wrapper.querySelector('.ant-switch')) {
    wrapper = wrapper.parentElement;
  }
  const el = wrapper?.querySelector('.ant-switch');
  if (!el) throw new Error(`未找到开关：${label}`);
  return el as HTMLElement;
};

const openModeSelect = async () => {
  const select = screen
    .getByText('支付接入模式')
    .parentElement!.parentElement!.parentElement!.querySelector('.ant-select-selector')!;
  fireEvent.mouseDown(select);
};

describe('PaymentSettingsPage 按接入模式与分账开关分区展示', () => {
  it('direct：配置概览 + A 直连分区 + D 回调/高级，不显示服务商/分账分区与品牌字段', () => {
    renderPage({ WX_PAY_MODE: 'direct' });
    expect(screen.getByText('配置概览')).toBeInTheDocument();
    expect(overviewText()).toContain('直连普通商户（direct）');
    expect(screen.getByText('A 接入模式与凭据')).toBeInTheDocument();
    expect(screen.getByText('A 直连模式凭据（direct）')).toBeInTheDocument();
    expect(screen.getByText('D 回调地址（自动生成）')).toBeInTheDocument();
    expect(screen.getByText('D 高级与兼容')).toBeInTheDocument();

    // 服务商/分账分区与品牌字段在 direct 模式不渲染
    expect(screen.queryByText('A 服务商收款参数（partner）')).not.toBeInTheDocument();
    expect(screen.queryByText('B 分账模式')).not.toBeInTheDocument();
    expect(screen.queryByText('微信支付（服务商）')).not.toBeInTheDocument();
    expect(screen.queryByText('三方分账')).not.toBeInTheDocument();
    expect(screen.queryByText('连锁品牌分账（品牌分账）')).not.toBeInTheDocument();
    expect(screen.queryByText('B 连锁品牌分账：品牌（服务商）商户全称')).not.toBeInTheDocument();
    expect(findFieldLabel('商户号')).toBeInTheDocument();
  });

  it('partner 普通服务商分账（默认）：分区 A/B/C 显示，带普通分账提示，不含品牌全称字段', () => {
    renderPage({ WX_PAY_MODE: 'partner', WX_PAY_SUB_MCH_ID: '1900000108' });
    expect(overviewText()).toContain('服务商模式（partner）');
    expect(overviewText()).toContain('普通服务商分账（/v3/profitsharing/*）');
    expect(screen.getByText('A 服务商收款参数（partner）')).toBeInTheDocument();
    expect(screen.getByText('B 分账模式')).toBeInTheDocument();
    expect(screen.getByText('收款子商户号（sub_mchid，partner 必填）')).toBeInTheDocument();
    expect(screen.getByText('连锁品牌分账（品牌分账）')).toBeInTheDocument();

    // 普通服务商分账提示
    expect(
      screen.getByText(/普通服务商分账（WX_PAY_BRAND_SHARING_ENABLED=false）/),
    ).toBeInTheDocument();

    // 服务商组：A 凭据 + C 进件 + 进件回调，无品牌全称
    expect(screen.getByText('A 服务商凭据（partner）')).toBeInTheDocument();
    expect(findFieldLabel('服务商商户号')).toBeInTheDocument();
    expect(screen.getByText('C 特约商户进件')).toBeInTheDocument();
    expect(screen.getByText(/共用同一进件表单，无额外字段/)).toBeInTheDocument();
    expect(screen.getByText('C 特约商户进件回调地址（自动生成）')).toBeInTheDocument();
    expect(screen.queryByText('B 连锁品牌分账：品牌（服务商）商户全称')).not.toBeInTheDocument();
    expect(screen.queryByText('品牌（服务商）商户全称（必填）')).not.toBeInTheDocument();

    // 分账引擎参数（profit_sharing 组迁入支付页）
    expect(screen.getByText('三方分账')).toBeInTheDocument();
    expect(screen.getByText('B 分账引擎参数')).toBeInTheDocument();
    expect(screen.getByText('真实分账引擎开关')).toBeInTheDocument();

    // 直连凭据隐藏
    expect(screen.queryByText('A 直连模式凭据（direct）')).not.toBeInTheDocument();
    expect(screen.queryByText('商户证书序列号')).not.toBeInTheDocument();
  });

  it('partner 连锁品牌分账开启：显示必填品牌全称、品牌提示、品牌主商户号口径与待补必填项', () => {
    renderPage({
      WX_PAY_MODE: 'partner',
      WX_PAY_BRAND_SHARING_ENABLED: 'true',
      WX_PAY_SUB_MCH_ID: '1900000100',
    });
    expect(overviewText()).toContain('连锁品牌分账（/v3/brand/profitsharing/*）');
    // WX_PAY_SUB_MCH_ID 文案切换为品牌主商户号
    expect(screen.getByText('品牌主商户号（brand_mchid，partner 必填）')).toBeInTheDocument();
    // 品牌全称分区与必填标识
    expect(screen.getByText('B 连锁品牌分账：品牌（服务商）商户全称')).toBeInTheDocument();
    expect(screen.getByText('品牌（服务商）商户全称（必填）')).toBeInTheDocument();
    expect(screen.getByText(/开启连锁品牌分账后必填/)).toBeInTheDocument();
    expect(screen.getAllByText('必填').length).toBeGreaterThan(0);
    // 品牌分账提示（品牌认证后最高 50%）
    expect(screen.getByText(/品牌认证后分账上限最高可申请 50%/)).toBeInTheDocument();
    // 待补必填项列出品牌全称
    expect(overviewText()).toContain('待补必填项');
    expect(overviewText()).toContain('品牌（服务商）商户全称');
  });

  it('切换品牌分账开关即时显隐品牌全称字段', async () => {
    renderPage({ WX_PAY_MODE: 'partner', WX_PAY_SUB_MCH_ID: '1900000100' });
    expect(screen.queryByText('B 连锁品牌分账：品牌（服务商）商户全称')).not.toBeInTheDocument();

    fireEvent.click(switchForLabel('连锁品牌分账（品牌分账）'));
    expect(screen.getByText('B 连锁品牌分账：品牌（服务商）商户全称')).toBeInTheDocument();
    expect(screen.getByText('品牌（服务商）商户全称（必填）')).toBeInTheDocument();

    // 切回关闭：品牌字段隐藏，文案恢复收款子商户号口径
    fireEvent.click(switchForLabel('连锁品牌分账（品牌分账）'));
    expect(screen.queryByText('B 连锁品牌分账：品牌（服务商）商户全称')).not.toBeInTheDocument();
    expect(screen.getByText('收款子商户号（sub_mchid，partner 必填）')).toBeInTheDocument();
  });

  it('切换模式即时显隐，且隐藏字段已填值保留在表单里', async () => {
    renderPage({ WX_PAY_MODE: 'direct' });
    fireEvent.change(inputForLabel('商户号'), { target: { value: '1234567890' } });
    expect(inputForLabel('商户号')).toHaveValue('1234567890');

    await openModeSelect();
    fireEvent.click(await screen.findByText('微信支付服务商模式（partner）'));

    expect(screen.getByText('A 服务商收款参数（partner）')).toBeInTheDocument();
    expect(findFieldLabel('服务商商户号')).toBeInTheDocument();
    expect(screen.queryByText('A 直连模式凭据（direct）')).not.toBeInTheDocument();

    await openModeSelect();
    fireEvent.click(await screen.findByText('直连普通商户（direct）'));
    expect(screen.getByText('A 直连模式凭据（direct）')).toBeInTheDocument();
    expect(inputForLabel('商户号')).toHaveValue('1234567890');
  });
});

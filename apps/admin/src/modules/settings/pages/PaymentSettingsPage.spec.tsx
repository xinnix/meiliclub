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

const toGroupState = (key: 'wepay' | 'wepay_sp'): GroupState => {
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

const GROUPS = [toGroupState('wepay'), toGroupState('wepay_sp')];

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

const inputForLabel = (label: string) => {
  const labelEl = screen.getByText(label);
  let wrapper = labelEl.parentElement;
  while (wrapper && !wrapper.querySelector('input,textarea')) {
    wrapper = wrapper.parentElement;
  }
  const input = wrapper?.querySelector('input,textarea');
  if (!input) throw new Error(`未找到字段输入框：${label}`);
  return input as HTMLInputElement;
};

describe('PaymentSettingsPage 按接入模式分区展示', () => {
  it('direct：只显示公共模式设置块 + 直连模式参数块', () => {
    renderPage({ WX_PAY_MODE: 'direct' });
    expect(screen.getByText('模式设置')).toBeInTheDocument();
    expect(screen.getByText('直连模式参数（direct）')).toBeInTheDocument();
    expect(screen.queryByText('服务商模式参数（partner）')).not.toBeInTheDocument();
    expect(screen.queryByText('微信支付（服务商）')).not.toBeInTheDocument();
    expect(screen.queryByText('服务商商户号')).not.toBeInTheDocument();
    // 公共项常显
    expect(screen.getByText('支付接入模式')).toBeInTheDocument();
    expect(screen.getByText('高级与兼容')).toBeInTheDocument();
    // 直连字段可见
    expect(screen.getByText('商户号')).toBeInTheDocument();
  });

  it('partner：只显示公共模式设置块 + 服务商模式参数块', () => {
    renderPage({ WX_PAY_MODE: 'partner' });
    expect(screen.getByText('模式设置')).toBeInTheDocument();
    expect(screen.getByText('服务商模式参数（partner）')).toBeInTheDocument();
    expect(screen.getByText('服务商商户号')).toBeInTheDocument();
    expect(screen.getByText('服务商模式参数：特约商户进件')).toBeInTheDocument();
    // 直连块整体隐藏
    expect(screen.queryByText('直连模式参数（direct）')).not.toBeInTheDocument();
    expect(screen.queryByText('商户证书序列号')).not.toBeInTheDocument();
  });

  it('切换模式即时显隐，且隐藏字段已填值保留在表单里', async () => {
    renderPage({ WX_PAY_MODE: 'direct' });
    fireEvent.change(inputForLabel('商户号'), { target: { value: '1234567890' } });
    expect(inputForLabel('商户号')).toHaveValue('1234567890');

    // 在表单里切换到 partner（下拉即时响应，不依赖已保存值）
    const modeLabel = screen.getByText('支付接入模式');
    const select =
      modeLabel.parentElement?.parentElement?.parentElement?.querySelector('.ant-select');
    expect(select).toBeTruthy();
    fireEvent.mouseDown(select!.querySelector('.ant-select-selector')!);
    fireEvent.click(await screen.findByText('微信支付服务商模式（partner）'));

    expect(screen.getByText('服务商模式参数（partner）')).toBeInTheDocument();
    expect(screen.getByText('服务商商户号')).toBeInTheDocument();
    expect(screen.queryByText('直连模式参数（direct）')).not.toBeInTheDocument();

    // 切回 direct：直连参数块恢复显示且值仍在表单里
    fireEvent.mouseDown(
      screen
        .getByText('支付接入模式')
        .parentElement!.parentElement!.parentElement!.querySelector('.ant-select-selector')!,
    );
    fireEvent.click(await screen.findByText('直连普通商户（direct）'));
    expect(screen.getByText('直连模式参数（direct）')).toBeInTheDocument();
    expect(inputForLabel('商户号')).toHaveValue('1234567890');
  });
});

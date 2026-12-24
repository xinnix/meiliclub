import { describe, expect, it, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import { renderWithAntd } from '../../../test/render';
import { SettingsContext, type SettingsContextValue } from './useSettings';
import { SettingGroupCard } from './SettingGroupCard';
import type { GroupState } from '../types';
import type { SettingFieldView } from '@meiliclub/shared';

vi.mock('../../../shared/auth', () => ({
  useAuth: () => ({ user: { roles: [], permissions: [] } }),
}));

vi.mock('../../../shared/trpc/trpcClient', () => ({
  getTrpcClient: () => ({}),
}));

const baseField = (overrides: Partial<SettingFieldView>): SettingFieldView => ({
  key: 'FIELD',
  label: '字段',
  type: 'text',
  isSecret: false,
  derivedOnly: false,
  isSet: false,
  source: 'none',
  ...overrides,
});

function createGroup(fields: SettingFieldView[]): GroupState {
  return {
    key: 'wepay_sp',
    label: '微信支付（服务商）',
    description: '服务商凭据',
    domain: 'channel',
    kind: 'system',
    fields,
  };
}

function renderCard(group: GroupState) {
  const setEdit = vi.fn();
  const ctx: SettingsContextValue = {
    groups: [group],
    edits: {},
    loading: false,
    savingGroup: null,
    setEdit,
    saveGroup: vi.fn(async () => {}),
    clearSetting: vi.fn(async () => {}),
    reload: vi.fn(async () => {}),
    publicOrigin: '',
  };
  renderWithAntd(
    <SettingsContext.Provider value={ctx}>
      <SettingGroupCard group={group} extraContent={<></>} />
    </SettingsContext.Provider>,
  );
  return { setEdit };
}

describe('SettingGroupCard PEM 私密字段渲染', () => {
  it('key 以 _PEM 结尾的 secret 字段渲染为多行 TextArea，保持掩码 placeholder 与编辑态为空', () => {
    const pemField = baseField({
      key: 'WX_PAY_SP_PRIVATE_KEY_PEM',
      label: '商户私钥 PEM',
      type: 'secret',
      isSecret: true,
      isSet: true,
      source: 'db',
      maskedValue: 'abcd****',
    });
    const apiKeyField = baseField({
      key: 'WX_PAY_SP_API_KEY',
      label: 'APIv3 密钥',
      type: 'secret',
      isSecret: true,
      isSet: true,
      source: 'db',
      maskedValue: '1234****',
    });
    const { setEdit } = renderCard(createGroup([pemField, apiKeyField]));

    const pemInput = screen.getByPlaceholderText('已设置（abcd****），留空则不修改');
    expect(pemInput.tagName).toBe('TEXTAREA');
    expect(pemInput).toHaveAttribute('rows', '4');
    expect(pemInput).toHaveValue('');

    const apiKeyInput = screen.getByPlaceholderText('已设置（1234****），留空则不修改');
    expect(apiKeyInput.tagName).toBe('INPUT');
    expect(apiKeyInput).toHaveValue('');

    const multilinePem = [
      ['-----BEGIN', 'PRIVATE KEY-----'].join(' '),
      'AAAA',
      ['-----END', 'PRIVATE KEY-----'].join(' '),
    ].join('\n');
    fireEvent.change(pemInput, { target: { value: multilinePem } });
    expect(setEdit).toHaveBeenCalledWith('WX_PAY_SP_PRIVATE_KEY_PEM', multilinePem);
  });
});

describe('SettingGroupCard 需重启 API 提示', () => {
  it('requiresRestart 字段渲染「需重启 API」标签与本组告警，普通字段不渲染', () => {
    const restartField = baseField({
      key: 'AIBOT_ENABLED',
      label: '启用长连接',
      type: 'boolean',
      defaultValue: 'false',
      requiresRestart: true,
    });
    const normalField = baseField({ key: 'AIBOT_DAILY_REPORT_CHATID', label: '经营日报推送目标' });
    renderCard(createGroup([restartField, normalField]));

    expect(screen.getByText('需重启 API')).toBeInTheDocument();
    expect(screen.getByText('本组含需重启 API 才生效的项')).toBeInTheDocument();
    expect(screen.getByText('启用长连接')).toBeInTheDocument();
  });

  it('无 requiresRestart 字段时不渲染重启告警', () => {
    renderCard(createGroup([baseField({ key: 'WX_APP_ID', label: 'AppID' })]));
    expect(screen.queryByText('需重启 API')).not.toBeInTheDocument();
    expect(screen.queryByText('本组含需重启 API 才生效的项')).not.toBeInTheDocument();
  });
});

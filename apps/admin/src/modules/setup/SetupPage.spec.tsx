import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import type { SetupStageResult, SetupStatusResult, SetupStepResult } from '@meiliclub/shared';
import { renderWithProviders } from '../../test/render';
import { SetupPage } from './SetupPage';

const authState = vi.hoisted(() => ({
  user: {
    roles: [{ slug: 'super_admin' }],
    permissions: [] as string[],
  } as { roles: Array<{ slug: string }>; permissions: string[] },
}));

const api = vi.hoisted(() => ({
  setupStatus: vi.fn(),
  confirmSetupStep: vi.fn(),
  runSetupProbe: vi.fn(),
  groups: vi.fn(),
  getGroup: vi.fn(),
  saveGroup: vi.fn(),
}));

vi.mock('../../shared/auth', () => ({ useAuth: () => authState }));
vi.mock('../../shared/trpc/trpcClient', () => ({
  getTrpcClient: () => ({
    system: {
      setupStatus: { query: api.setupStatus },
      confirmSetupStep: { mutate: api.confirmSetupStep },
      runSetupProbe: { mutate: api.runSetupProbe },
    },
    settings: {
      groups: { query: api.groups },
      getGroup: { query: api.getGroup },
      saveGroup: { mutate: api.saveGroup },
    },
  }),
}));

const mkStep = (overrides: Partial<SetupStepResult>): SetupStepResult => ({
  key: 'foundation.infra',
  stageKey: 'foundation',
  title: '步骤',
  summary: '步骤摘要',
  status: 'pending',
  required: true,
  manual: false,
  skippable: false,
  dependsOn: [],
  locked: false,
  lockedBy: [],
  metrics: {},
  blockers: [],
  warnings: [],
  manualConfirmed: false,
  manualConfirmedAt: null,
  skipped: false,
  skippedAt: null,
  probeResults: [],
  ...overrides,
});

const mkStage = (overrides: Partial<SetupStageResult>): SetupStageResult => ({
  key: 'foundation',
  index: 0,
  title: '底座与公网入口',
  description: '',
  core: true,
  dependsOn: [],
  status: 'in_progress',
  locked: false,
  lockedBy: [],
  requiredDone: 1,
  requiredTotal: 2,
  steps: [],
  ...overrides,
});

const publicUrlStep = mkStep({
  key: 'foundation.public_url',
  title: '公网 API 地址',
  summary: '对外回调与扫码入口的根地址',
  status: 'pending',
  metrics: { apiUrl: 'https://api.example.com' },
});
const infraStep = mkStep({ key: 'foundation.infra', title: '底座连通', status: 'ready' });
const wecomAccessStep = mkStep({
  key: 'wecom.access',
  stageKey: 'wecom_miniapp',
  title: '企微自建应用凭据',
  status: 'pending',
  locked: true,
  lockedBy: ['底座与公网入口'],
});
const manualStep = mkStep({
  key: 'payment.manual',
  stageKey: 'payment',
  title: '商户号绑 AppID 与协议确认',
  status: 'manual_pending',
  manual: true,
  required: true,
});
const optionalStep = mkStep({
  key: 'extra.kf',
  stageKey: 'optional',
  title: '微信客服接入（可选）',
  status: 'pending',
  required: false,
  skippable: true,
});

const buildStatus = (): SetupStatusResult => {
  const foundationSteps = [infraStep, publicUrlStep];
  const wecomSteps = [wecomAccessStep];
  const paymentSteps = [manualStep];
  const optionalSteps = [optionalStep];
  return {
    checkedAt: '2026-12-24T02:00:00.000Z',
    settingsVersion: 5,
    coreStageTotal: 6,
    coreStageCompleted: 1,
    coreCompleted: false,
    nextStep: {
      key: 'foundation.public_url',
      title: '公网 API 地址',
      stageKey: 'foundation',
      stageTitle: '底座与公网入口',
    },
    completedAt: null,
    completedById: null,
    stages: [
      mkStage({ key: 'foundation', steps: foundationSteps }),
      mkStage({
        key: 'wecom_miniapp',
        index: 1,
        title: '小程序与企微',
        status: 'locked',
        locked: true,
        lockedBy: ['底座与公网入口'],
        requiredDone: 0,
        requiredTotal: 1,
        steps: wecomSteps,
      }),
      mkStage({
        key: 'payment',
        index: 4,
        title: '支付与收款',
        status: 'manual_pending',
        requiredDone: 0,
        requiredTotal: 1,
        steps: paymentSteps,
      }),
      mkStage({
        key: 'optional',
        index: 6,
        title: '按需扩展',
        core: false,
        status: 'pending',
        requiredDone: 0,
        requiredTotal: 0,
        steps: optionalSteps,
      }),
    ],
    steps: [...foundationSteps, ...wecomSteps, ...paymentSteps, ...optionalSteps],
  };
};

const mockSettings = () => {
  api.groups.mockResolvedValue([
    { key: 'base', label: '基础与存储', description: '基础', domain: 'base', kind: 'system' },
    {
      key: 'wecom',
      label: '企业微信',
      description: '企微',
      domain: 'channel',
      kind: 'system',
    },
  ]);
  api.getGroup.mockImplementation(async ({ group }: { group: string }) => {
    if (group === 'base') {
      return {
        fields: [
          {
            key: 'PUBLIC_API_URL',
            label: '公网 API 地址',
            type: 'string',
            isSecret: false,
            derivedOnly: false,
            isSet: true,
            source: 'db',
            value: 'https://api.example.com',
          },
          {
            key: 'SERVER_URL',
            label: '服务端地址（自动派生）',
            type: 'string',
            isSecret: false,
            derivedOnly: true,
            isSet: true,
            source: 'derived',
            value: 'https://api.example.com',
          },
        ],
      };
    }
    return { fields: [] };
  });
};

describe('SetupPage', () => {
  beforeEach(() => {
    authState.user = { roles: [{ slug: 'super_admin' }], permissions: [] };
    api.setupStatus.mockReset();
    api.confirmSetupStep.mockReset();
    api.runSetupProbe.mockReset();
    api.groups.mockReset();
    api.getGroup.mockReset();
    api.saveGroup.mockReset();
    api.setupStatus.mockImplementation(async () => buildStatus());
    api.confirmSetupStep.mockResolvedValue({ success: true, state: {} });
    mockSettings();
  });

  it('渲染阶段进度树与当前步骤卡片，可在步骤间切换并切换上一步/下一步', async () => {
    renderWithProviders(<SetupPage />);

    // 顶部汇总 + 左侧树 + 按需扩展默认折叠
    expect(await screen.findByText('已完成 1/6 核心阶段')).toBeInTheDocument();
    expect(screen.getByText(/下一步：底座与公网入口 · 公网 API 地址/)).toBeInTheDocument();
    expect(screen.getAllByText(/底座与公网入口/).length).toBeGreaterThan(0);
    expect(screen.getByText(/已折叠（1 项可选扩展/)).toBeInTheDocument();
    expect(screen.queryByText('微信客服接入（可选）')).not.toBeInTheDocument();

    // 右侧展开下一步卡片：四段式内容
    expect(screen.getAllByText('公网 API 地址').length).toBeGreaterThan(0);
    expect(screen.getByText('解锁什么')).toBeInTheDocument();
    expect(screen.getByText('不配会怎样')).toBeInTheDocument();
    expect(screen.getByText(/当前状态（后端实时派生）/)).toBeInTheDocument();
    // 页内直填编辑器加载 base 分组字段
    expect(await screen.findByText(/基础与存储/)).toBeInTheDocument();
    expect(screen.getAllByDisplayValue('https://api.example.com').length).toBeGreaterThan(0);

    // 点击下一步进入锁定步骤，显示「需先完成」文案
    fireEvent.click(screen.getByRole('button', { name: /下一步/ }));
    expect((await screen.findAllByText('企微自建应用凭据')).length).toBeGreaterThan(0);
    expect(screen.getByText('当前步骤已锁定：需先完成前置步骤/阶段')).toBeInTheDocument();
    expect(screen.getAllByText(/需先完成：底座与公网入口/).length).toBeGreaterThan(0);
    // 锁定步骤探测按钮禁用
    expect(screen.getByRole('button', { name: '运行主动探测' })).toBeDisabled();

    // 打开按需扩展分组，可见可选步骤
    fireEvent.click(screen.getByRole('button', { name: '展开按需扩展阶段' }));
    expect(await screen.findByText('微信客服接入（可选）')).toBeInTheDocument();
  });

  it('人工核对步骤勾选全部清单后可确认，调用 confirmSetupStep(confirm_manual) 并刷新', async () => {
    renderWithProviders(<SetupPage />);
    await screen.findByText('已完成 1/6 核心阶段');

    // 切到支付人工确认步骤
    fireEvent.click(screen.getByText('商户号绑 AppID 与协议确认'));
    expect(await screen.findByText('人工核对清单（外部后台项，无法自动探测）')).toBeInTheDocument();

    const items = screen.getAllByRole('checkbox');
    expect(items.length).toBeGreaterThan(0);
    const confirmBtn = screen.getByRole('button', { name: /确认人工核对已完成/ });
    expect(confirmBtn).toBeDisabled();

    for (const item of items) fireEvent.click(item);
    expect(confirmBtn).toBeEnabled();
    fireEvent.click(confirmBtn);

    // Popconfirm 确认
    const okBtn = await screen.findByRole('button', { name: '确认完成' });
    fireEvent.click(okBtn);

    await waitFor(() => {
      expect(api.confirmSetupStep).toHaveBeenCalledWith({
        stepKey: 'payment.manual',
        action: 'confirm_manual',
      });
    });
    // 确认后刷新状态
    await waitFor(() => expect(api.setupStatus).toHaveBeenCalledTimes(2));
  });

  it('未锁定步骤点击「运行主动探测」调用 runSetupProbe 并渲染失败错误码与修复指引', async () => {
    const base = buildStatus();
    const unlockedStatus: SetupStatusResult = {
      ...base,
      stages: base.stages.map((st) =>
        st.key === 'wecom_miniapp'
          ? {
              ...st,
              status: 'in_progress',
              locked: false,
              lockedBy: [],
              steps: st.steps.map((step) => ({
                ...step,
                locked: false,
                lockedBy: [],
              })),
            }
          : st,
      ),
      steps: base.steps.map((step) =>
        step.key === 'wecom.access' ? { ...step, locked: false, lockedBy: [] } : step,
      ),
    };
    api.setupStatus.mockResolvedValue(unlockedStatus);
    api.runSetupProbe.mockResolvedValue({
      stepKey: 'wecom.access',
      settingsVersion: 5,
      results: [
        {
          probeKey: 'wecom.org',
          ok: false,
          summary: 'gettoken 失败：invalid appid (errcode: 40013)',
          error: {
            code: 'WECOM_ERRCODE_40013',
            message: 'invalid appid',
          },
          durationMs: 15,
          checkedAt: '2026-12-24T02:01:00.000Z',
          cached: false,
          settingsVersion: 5,
        },
      ],
    });
    renderWithProviders(<SetupPage />);
    await screen.findByText('已完成 1/6 核心阶段');

    // 切到解锁的企微凭据步骤
    fireEvent.click(screen.getAllByText('企微自建应用凭据')[0]);
    const probeBtn = await screen.findByRole('button', { name: '运行主动探测' });
    expect(probeBtn).toBeEnabled();
    fireEvent.click(probeBtn);

    await waitFor(() => {
      expect(api.runSetupProbe).toHaveBeenCalledWith({ stepKey: 'wecom.access' });
    });
    expect(await screen.findByText('WECOM_ERRCODE_40013')).toBeInTheDocument();
    expect(screen.getAllByText(/修复指引/).length).toBeGreaterThan(0);
  });

  it('无权限账号显示 403 且不请求 setupStatus', () => {
    authState.user = { roles: [{ slug: 'operator' }], permissions: [] };
    renderWithProviders(<SetupPage />);
    expect(screen.getByText('无权限访问初始化引导')).toBeInTheDocument();
    expect(api.setupStatus).not.toHaveBeenCalled();
  });

  it('状态查询失败时展示错误与重试按钮', async () => {
    api.setupStatus.mockRejectedValue(new Error('数据库不可用'));
    renderWithProviders(<SetupPage />);
    expect(await screen.findByText('加载初始化状态失败')).toBeInTheDocument();
    expect(screen.getByText('数据库不可用')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /重\s*试/ }));
    await waitFor(() => expect(api.setupStatus).toHaveBeenCalledTimes(2));
  });
});

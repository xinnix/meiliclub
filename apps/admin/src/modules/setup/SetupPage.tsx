import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  App as AntApp,
  Button,
  Card,
  Empty,
  Progress,
  Result,
  Space,
  Spin,
  Tag,
  Typography,
} from 'antd';
import {
  CheckOutlined,
  DownOutlined,
  ReloadOutlined,
  RightOutlined,
  RocketOutlined,
} from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import {
  canAccessSetup,
  type SetupStageResult,
  type SetupStatusResult,
  type SetupStepResult,
} from '@meiliclub/shared';
import { useAuth } from '../../shared/auth';
import { getTrpcClient } from '../../shared/trpc/trpcClient';
import { PageHeader } from '../../shared/components/PageHeader';
import { ADMIN_BRAND_COLORS } from '../../shared/theme/adminTheme';
import type { LooseValue } from '../../types/api';
import { formatDateTime } from './constants';
import { SetupStepCard } from './components/SetupStepCard';
import { SetupStageStatusTag, SetupStatusIcon } from './components/SetupStatusIcon';

const STEP_INDENT = 34;

/**
 * 系统初始化引导（/setup）：
 * - 左侧：7 阶段纵向进度树（核心 6 阶段 + 按需扩展默认折叠）
 * - 右侧：一次只展开当前 1 步卡片（解锁/风险、配置与操作、主动探测、人工确认）
 * - 业务完成态 100% 由后端 setupStatus 实时派生；确认/跳过写入 SETUP_WIZARD_STATE
 */
export const SetupPage = () => {
  const { user } = useAuth();
  const { message } = AntApp.useApp();
  const trpc = useMemo(() => getTrpcClient() as LooseValue, []);
  const [selectedStepKey, setSelectedStepKey] = useState<string | null>(null);
  const [optionalOpen, setOptionalOpen] = useState(false);
  const [completing, setCompleting] = useState(false);

  const allowed = canAccessSetup(user);
  const statusQuery = useQuery({
    queryKey: ['system', 'setupStatus'],
    queryFn: async () => (await trpc.system.setupStatus.query()) as SetupStatusResult,
    enabled: allowed,
    retry: false,
    refetchInterval: 60_000,
  });
  const { refetch } = statusQuery;
  const refresh = useCallback(async () => {
    await refetch();
  }, [refetch]);

  const status = statusQuery.data;

  // 首次加载/所选步骤消失时，定位到后端建议的下一步
  useEffect(() => {
    if (!status) return;
    if (!selectedStepKey || !status.steps.some((s) => s.key === selectedStepKey)) {
      setSelectedStepKey(status.nextStep?.key ?? status.steps[0]?.key ?? null);
    }
  }, [status, selectedStepKey]);

  const selectedStep: SetupStepResult | undefined = status?.steps.find(
    (s) => s.key === selectedStepKey,
  );
  const selectedStage: SetupStageResult | undefined = status?.stages.find(
    (s) => s.key === selectedStep?.stageKey,
  );

  // 选中按需扩展阶段的步骤时自动展开该阶段
  useEffect(() => {
    if (selectedStep?.stageKey === 'optional') setOptionalOpen(true);
  }, [selectedStep?.stageKey]);

  const flatSteps = status?.steps ?? [];
  const selectedIndex = flatSteps.findIndex((s) => s.key === selectedStepKey);
  const prevStep = selectedIndex > 0 ? flatSteps[selectedIndex - 1] : undefined;
  const nextStep = selectedIndex >= 0 ? flatSteps[selectedIndex + 1] : undefined;

  const completeSetup = async () => {
    setCompleting(true);
    try {
      await trpc.system.confirmSetupStep.mutate({ action: 'complete' });
      message.success('初始化引导已标记完成');
      await refresh();
    } catch (e) {
      message.error(`标记失败：${(e as Error)?.message ?? e}`);
    } finally {
      setCompleting(false);
    }
  };

  if (!allowed) {
    return (
      <Result
        status="403"
        title="无权限访问初始化引导"
        subTitle="需要超管账号，或持有 system:read / 相关模块只读权限。"
      />
    );
  }

  if (statusQuery.isLoading) {
    return <Spin size="large" style={{ display: 'block', margin: '120px auto' }} />;
  }

  if (statusQuery.isError || !status) {
    return (
      <>
        <PageHeader title="初始化引导" subtitle="按阶段完成系统对接与开业配置" />
        <Alert
          type="error"
          showIcon
          message="加载初始化状态失败"
          description={(statusQuery.error as Error)?.message ?? '请稍后重试'}
          action={
            <Button size="small" onClick={() => void refresh()}>
              重试
            </Button>
          }
        />
      </>
    );
  }

  const corePercent =
    status.coreStageTotal > 0
      ? Math.round((status.coreStageCompleted / status.coreStageTotal) * 100)
      : 0;

  const renderStageTree = (stage: SetupStageResult) => {
    const collapsed = !stage.core && !optionalOpen;
    const stageIconStatus = stage.locked ? 'locked' : stage.status;
    return (
      <div key={stage.key} style={{ marginBottom: 4 }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '6px 8px',
            borderRadius: 6,
            background: stage.locked ? '#fafafa' : '#fff',
          }}
        >
          <SetupStatusIcon status={stageIconStatus} size={16} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <Typography.Text strong style={{ fontSize: 13 }}>
              {stage.index}. {stage.title}
            </Typography.Text>
            {!stage.core && (
              <Tag style={{ marginLeft: 6, marginInlineEnd: 0 }} color="default">
                按需扩展
              </Tag>
            )}
            <div style={{ marginTop: 2 }}>
              <Typography.Text type="secondary" style={{ fontSize: 11 }}>
                必填 {stage.requiredDone}/{stage.requiredTotal}
                {stage.core ? '' : '（不计入 x/6）'}
              </Typography.Text>
            </div>
          </div>
          {!stage.core ? (
            <Button
              type="text"
              size="small"
              icon={collapsed ? <RightOutlined /> : <DownOutlined />}
              onClick={() => setOptionalOpen((v) => !v)}
              aria-label={collapsed ? '展开按需扩展阶段' : '收起按需扩展阶段'}
            />
          ) : (
            <SetupStageStatusTag status={stage.status} />
          )}
        </div>

        {collapsed && (
          <div style={{ padding: '2px 8px 4px', marginLeft: STEP_INDENT - 6 }}>
            <Typography.Text type="secondary" style={{ fontSize: 11 }}>
              已折叠（{stage.steps.length} 项可选扩展，点击右侧箭头展开）
            </Typography.Text>
          </div>
        )}

        {!collapsed && (
          <div style={{ marginTop: 2 }}>
            {stage.steps.map((step) => {
              const selected = step.key === selectedStepKey;
              const iconStatus = step.locked ? 'locked' : step.status;
              return (
                <button
                  key={step.key}
                  type="button"
                  onClick={() => setSelectedStepKey(step.key)}
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: 8,
                    width: '100%',
                    textAlign: 'left',
                    padding: '6px 8px 6px 10px',
                    marginBottom: 2,
                    marginLeft: 8,
                    border: 'none',
                    borderLeft: selected
                      ? `3px solid ${ADMIN_BRAND_COLORS.primary}`
                      : '3px solid transparent',
                    borderRadius: 6,
                    background: selected ? ADMIN_BRAND_COLORS.primaryBg : 'transparent',
                    cursor: 'pointer',
                  }}
                >
                  <span style={{ marginTop: 2 }}>
                    <SetupStatusIcon status={iconStatus} size={14} />
                  </span>
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span
                      style={{
                        display: 'block',
                        fontSize: 13,
                        fontWeight: selected ? 600 : 400,
                        color: '#1F1B2E',
                        lineHeight: '20px',
                      }}
                    >
                      {step.title}
                      {!step.required && (
                        <Tag style={{ marginLeft: 6, marginInlineEnd: 0 }} color="default">
                          可选
                        </Tag>
                      )}
                    </span>
                    <span
                      style={{
                        display: 'block',
                        fontSize: 11,
                        color: '#8c8c8c',
                        lineHeight: '16px',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                      title={step.summary}
                    >
                      {step.summary}
                    </span>
                    {step.locked && (
                      <span style={{ display: 'block', fontSize: 11, color: '#fa8c16' }}>
                        需先完成：{step.lockedBy.join('、') || '前置步骤'}
                      </span>
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  return (
    <div>
      <PageHeader
        title="初始化引导"
        subtitle="按 6 个核心阶段完成底座、小程序/企微、中台对接、三端组织门店、支付与 AI 开业冷启动即可上线营业"
        badge={
          status.coreCompleted ? (
            <Tag color="success" style={{ marginInlineEnd: 0 }}>
              核心阶段已就绪
            </Tag>
          ) : (
            <Tag color="processing" style={{ marginInlineEnd: 0 }}>
              进行中 {status.coreStageCompleted}/{status.coreStageTotal}
            </Tag>
          )
        }
        extra={
          <Button
            icon={<ReloadOutlined />}
            loading={statusQuery.isFetching}
            onClick={() => void refresh()}
          >
            刷新状态
          </Button>
        }
      />

      <Card size="small" style={{ marginBottom: 16 }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <Space size={10} wrap>
            <RocketOutlined style={{ color: ADMIN_BRAND_COLORS.primary }} />
            <Typography.Text strong>
              已完成 {status.coreStageCompleted}/{status.coreStageTotal} 核心阶段
            </Typography.Text>
            {status.nextStep ? (
              <Typography.Text style={{ fontSize: 13 }}>
                下一步：{status.nextStep.stageTitle} · {status.nextStep.title}
              </Typography.Text>
            ) : status.coreCompleted ? (
              <Typography.Text type="success" style={{ fontSize: 13 }}>
                所有核心阶段业务态均已就绪
              </Typography.Text>
            ) : null}
            {status.completedAt && (
              <Tag color="success" style={{ marginInlineEnd: 0 }}>
                初始化已完成于 {formatDateTime(status.completedAt)}
              </Tag>
            )}
          </Space>
          <Space size={8}>
            {status.coreCompleted && !status.completedAt && (
              <Button
                type="primary"
                icon={<CheckOutlined />}
                loading={completing}
                onClick={() => void completeSetup()}
              >
                标记初始化完成
              </Button>
            )}
            {status.nextStep && selectedStepKey !== status.nextStep.key && (
              <Button onClick={() => setSelectedStepKey(status.nextStep!.key)}>定位到下一步</Button>
            )}
          </Space>
        </div>
        <Progress
          percent={corePercent}
          size="small"
          strokeColor={ADMIN_BRAND_COLORS.primary}
          style={{ marginTop: 8, marginBottom: 0 }}
        />
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          状态检查于 {formatDateTime(status.checkedAt)} · 业务完成态由后端按 SystemSetting / 关键表
          / 就绪态实时派生； 主动探测仅在步骤内点击时外呼第三方接口。
        </Typography.Text>
      </Card>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: '300px minmax(0, 1fr)',
          gap: 16,
          alignItems: 'start',
        }}
      >
        <Card
          size="small"
          title="配置阶段"
          styles={{ body: { padding: 10, maxHeight: 'calc(100vh - 220px)', overflowY: 'auto' } }}
          style={{ position: 'sticky', top: 16 }}
        >
          {status.stages.map(renderStageTree)}
        </Card>

        <div>
          {selectedStep && selectedStage ? (
            <SetupStepCard
              key={selectedStep.key}
              stage={selectedStage}
              step={selectedStep}
              hasPrev={Boolean(prevStep)}
              hasNext={Boolean(nextStep)}
              prevTitle={prevStep?.title}
              nextTitle={nextStep?.title}
              onPrev={() => prevStep && setSelectedStepKey(prevStep.key)}
              onNext={() => nextStep && setSelectedStepKey(nextStep.key)}
              onRefresh={refresh}
            />
          ) : (
            <Card>
              <Empty description="请选择左侧步骤开始配置" />
            </Card>
          )}
        </div>
      </div>
    </div>
  );
};

export default SetupPage;

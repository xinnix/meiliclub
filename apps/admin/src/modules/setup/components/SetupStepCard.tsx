import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  App as AntApp,
  Button,
  Card,
  Checkbox,
  Descriptions,
  Popconfirm,
  Space,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import {
  ArrowLeftOutlined,
  ArrowRightOutlined,
  CheckCircleOutlined,
  ExclamationCircleOutlined,
  RocketOutlined,
  SafetyCertificateOutlined,
  ThunderboltOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import {
  getSetupStepDef,
  type SetupProbeResult,
  type SetupStageResult,
  type SetupStepResult,
} from '@meiliclub/shared';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import { useAuth } from '../../../shared/auth';
import type { LooseValue } from '../../../types/api';
import { ADMIN_BRAND_COLORS } from '../../../shared/theme/adminTheme';
import {
  formatDateTime,
  formatMetricValue,
  getMetricLabel,
  getProbeLabel,
  hasSetupPermission,
  stepFieldGroups,
} from '../constants';
import { STEP_SYNC_ACTIONS } from '../actions';
import { ProbeResultPanel } from './ProbeResultPanel';
import { SetupGroupEditor } from './SetupGroupEditor';
import { SetupStepStatusTag } from './SetupStatusIcon';

interface Props {
  stage: SetupStageResult;
  step: SetupStepResult;
  hasPrev: boolean;
  hasNext: boolean;
  prevTitle?: string;
  nextTitle?: string;
  onPrev: () => void;
  onNext: () => void;
  onRefresh: () => Promise<void> | void;
}

const InfoBox = ({
  icon,
  title,
  text,
  color,
  bg,
}: {
  icon: React.ReactNode;
  title: string;
  text: string;
  color: string;
  bg: string;
}) => (
  <div style={{ background: bg, borderRadius: 8, padding: '10px 14px', height: '100%' }}>
    <Typography.Text strong style={{ color, fontSize: 13 }}>
      {icon} {title}
    </Typography.Text>
    <div style={{ marginTop: 4, fontSize: 13, lineHeight: '20px', color: '#3A3350' }}>{text}</div>
  </div>
);

/** 右侧「一次只展开当前 1 步」的步骤卡片：四段式（解锁/风险 → 状态与操作 → 探测 → 人工确认） */
export const SetupStepCard = ({
  stage,
  step,
  hasPrev,
  hasNext,
  prevTitle,
  nextTitle,
  onPrev,
  onNext,
  onRefresh,
}: Props) => {
  const stepDef = getSetupStepDef(step.key);
  const trpc = useMemo(() => getTrpcClient() as LooseValue, []);
  const { message } = AntApp.useApp();
  const { user } = useAuth();
  const navigate = useNavigate();

  const [freshProbes, setFreshProbes] = useState<Record<string, SetupProbeResult>>({});
  const [runningKey, setRunningKey] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [managingSkip, setManagingSkip] = useState(false);
  const [runningAction, setRunningAction] = useState<string | null>(null);
  const [checked, setChecked] = useState<boolean[]>([]);

  const specs = useMemo(() => (stepDef ? stepFieldGroups(stepDef) : []), [stepDef]);

  useEffect(() => {
    setFreshProbes({});
    setChecked(new Array(stepDef?.manualItems?.length ?? 0).fill(false));
  }, [step.key, stepDef]);

  if (!stepDef) {
    return (
      <Card>
        <Alert
          type="error"
          showIcon
          message={`未知步骤「${step.key}」`}
          description="shared 契约中未定义该步骤，请刷新页面或检查前后端版本是否一致。"
        />
      </Card>
    );
  }

  const locked = step.locked || stage.locked;
  const lockedBy = Array.from(new Set([...stage.lockedBy, ...step.lockedBy]));
  const syncActions = STEP_SYNC_ACTIONS[step.key] ?? [];
  const probeKeys = stepDef.probes ?? [];
  const manualItems = stepDef.manualItems ?? [];

  const mergedProbes = probeKeys.map((probeKey) => ({
    probeKey,
    fresh: freshProbes[probeKey],
    cached: step.probeResults.find((r) => r.probeKey === probeKey),
  }));

  const runProbes = async () => {
    setRunningKey('__all__');
    try {
      const res = (await trpc.system.runSetupProbe.mutate({ stepKey: step.key })) as {
        results: SetupProbeResult[];
      };
      const next = { ...freshProbes };
      for (const r of res.results) next[r.probeKey] = r;
      setFreshProbes(next);
      const failed = res.results.filter((r) => !r.ok);
      if (failed.length === 0) {
        message.success(`探测通过（${res.results.length} 项）`);
      } else {
        message.warning(
          `探测完成：${failed.length}/${res.results.length} 项失败，请看下方修复指引`,
        );
      }
      await onRefresh();
    } catch (e) {
      message.error(`探测执行失败：${(e as Error)?.message ?? e}`);
    } finally {
      setRunningKey(null);
    }
  };

  const confirmManual = async () => {
    setConfirming(true);
    try {
      await trpc.system.confirmSetupStep.mutate({ stepKey: step.key, action: 'confirm_manual' });
      message.success('已确认人工核对项');
      await onRefresh();
    } catch (e) {
      message.error(`确认失败：${(e as Error)?.message ?? e}`);
    } finally {
      setConfirming(false);
    }
  };

  const toggleSkip = async () => {
    setManagingSkip(true);
    try {
      await trpc.system.confirmSetupStep.mutate({
        stepKey: step.key,
        action: step.skipped ? 'unskip' : 'skip',
      });
      message.success(step.skipped ? '已取消跳过' : '已跳过该可选步骤');
      await onRefresh();
    } catch (e) {
      message.error(`操作失败：${(e as Error)?.message ?? e}`);
    } finally {
      setManagingSkip(false);
    }
  };

  const runSyncAction = async (actionKey: string) => {
    const action = syncActions.find((a) => a.key === actionKey);
    if (!action) return;
    setRunningAction(actionKey);
    try {
      const result = await action.run(trpc);
      if (result.ok) message.success(result.message);
      else message.warning(result.message);
      await onRefresh();
    } catch (e) {
      message.error(`执行失败：${(e as Error)?.message ?? e}`);
    } finally {
      setRunningAction(null);
    }
  };

  const metricEntries = Object.entries(step.metrics).filter(
    ([, v]) => v !== undefined && v !== null && v !== '',
  );

  const manualAllChecked = manualItems.length > 0 && checked.every(Boolean);

  return (
    <Card
      style={{ marginBottom: 16 }}
      title={
        <Space size={8} wrap>
          <Typography.Text strong style={{ fontSize: 16 }}>
            {step.title}
          </Typography.Text>
          <SetupStepStatusTag status={step.status} />
          <Tag color={step.required ? 'purple' : 'default'} style={{ marginInlineEnd: 0 }}>
            {step.required ? '核心必填' : '可选/指示灯'}
          </Tag>
          {stepDef.manual && (
            <Tag color="blue" style={{ marginInlineEnd: 0 }}>
              人工核对
            </Tag>
          )}
          {step.skipped && (
            <Tag color="default" style={{ marginInlineEnd: 0 }}>
              已跳过
            </Tag>
          )}
        </Space>
      }
      extra={
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          {stage.title} · 步骤 {stage.steps.findIndex((s) => s.key === step.key) + 1}/
          {stage.steps.length}
        </Typography.Text>
      }
    >
      <Typography.Paragraph type="secondary" style={{ marginTop: 0 }}>
        {step.summary}
      </Typography.Paragraph>

      {locked && (
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 14 }}
          message="当前步骤已锁定：需先完成前置步骤/阶段"
          description={
            lockedBy.length > 0
              ? `需先完成：${lockedBy.join('、')}。完成前置后本步骤自动解锁（可先查看说明与配置项，操作按钮已禁用）。`
              : '完成前置阶段后自动解锁。'
          }
        />
      )}

      {step.blockers.length > 0 && (
        <Alert
          type="error"
          showIcon
          style={{ marginBottom: 14 }}
          message={<Typography.Text strong>当前阻塞项</Typography.Text>}
          description={
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              {step.blockers.map((b, idx) => (
                <li key={idx}>{b}</li>
              ))}
            </ul>
          }
        />
      )}

      {step.warnings.length > 0 && (
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 14 }}
          message="注意事项"
          description={
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              {step.warnings.map((w, idx) => (
                <li key={idx}>{w}</li>
              ))}
            </ul>
          }
        />
      )}

      {stepDef.note && (
        <Alert type="info" showIcon style={{ marginBottom: 14 }} message={stepDef.note} />
      )}

      {/* ① 解锁什么 / 不配会怎样 */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)',
          gap: 12,
          marginBottom: 16,
        }}
      >
        <InfoBox
          icon={<CheckCircleOutlined />}
          title="解锁什么"
          text={stepDef.unlocks}
          color="#389e0d"
          bg="#f6ffed"
        />
        <InfoBox
          icon={<WarningOutlined />}
          title="不配会怎样"
          text={stepDef.risk}
          color="#d46b08"
          bg="#fff7e6"
        />
      </div>

      {/* ② 当前状态指标 */}
      {metricEntries.length > 0 && (
        <div style={{ marginBottom: 16 }}>
          <Typography.Title level={5} style={{ marginTop: 0, marginBottom: 8 }}>
            <ExclamationCircleOutlined style={{ marginRight: 6 }} />
            当前状态（后端实时派生）
          </Typography.Title>
          <Descriptions
            size="small"
            bordered
            column={2}
            items={metricEntries.map(([key, value]) => ({
              key,
              label: getMetricLabel(key),
              children: formatMetricValue(key, value),
            }))}
          />
        </div>
      )}

      {/* ③ 配置与操作 */}
      {(specs.length > 0 || syncActions.length > 0 || stepDef.actionPath) && (
        <div style={{ marginBottom: 16 }}>
          <Typography.Title level={5} style={{ marginTop: 0, marginBottom: 8 }}>
            <ThunderboltOutlined style={{ marginRight: 6 }} />
            配置与操作
          </Typography.Title>

          {specs.length > 0 && (
            <div style={{ marginBottom: syncActions.length > 0 || stepDef.actionPath ? 12 : 0 }}>
              <SetupGroupEditor
                specs={specs}
                locked={locked}
                onSaved={async () => {
                  await onRefresh();
                }}
              />
            </div>
          )}

          {syncActions.length > 0 && (
            <Space direction="vertical" style={{ width: '100%' }} size={10}>
              {syncActions.map((action) => {
                const allowed = hasSetupPermission(user, action.permission);
                const btn = (
                  <Button
                    type="primary"
                    icon={<RocketOutlined />}
                    loading={runningAction === action.key}
                    disabled={
                      locked || !allowed || (runningAction !== null && runningAction !== action.key)
                    }
                    onClick={() => void runSyncAction(action.key)}
                  >
                    {action.label}
                  </Button>
                );
                return (
                  <div key={action.key}>
                    {allowed ? (
                      btn
                    ) : (
                      <Tooltip title={`缺少权限 ${action.permission}，请联系超管授权`}>
                        {btn}
                      </Tooltip>
                    )}
                    <div style={{ marginTop: 4 }}>
                      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                        {action.description}
                        {!allowed && `（需权限 ${action.permission}）`}
                      </Typography.Text>
                    </div>
                  </div>
                );
              })}
            </Space>
          )}

          {stepDef.actionPath && (
            <div style={{ marginTop: syncActions.length > 0 || specs.length > 0 ? 12 : 0 }}>
              <Button
                icon={<SafetyCertificateOutlined />}
                disabled={locked}
                onClick={() => navigate(stepDef.actionPath!)}
              >
                前往业务页处理（表格/映射类操作）
              </Button>
              <Typography.Text type="secondary" style={{ fontSize: 12, marginLeft: 8 }}>
                业务页顶部会显示「返回初始化引导」引导条
              </Typography.Text>
            </div>
          )}
        </div>
      )}

      {/* ④ 探测与验证 */}
      {probeKeys.length > 0 && (
        <div style={{ marginBottom: 16 }}>
          <Typography.Title level={5} style={{ marginTop: 0, marginBottom: 8 }}>
            <ThunderboltOutlined style={{ marginRight: 6 }} />
            主动探测与验证
          </Typography.Title>
          <Space wrap style={{ marginBottom: 10 }}>
            <Button
              type="primary"
              ghost
              loading={runningKey === '__all__'}
              disabled={locked}
              onClick={() => void runProbes()}
            >
              {step.key === 'itemcode.credentials' ? '一键全链路探测' : '运行主动探测'}
            </Button>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              仅在点击时外呼第三方接口；结果按配置版本缓存 5 分钟（失败缓存 30 秒）
            </Typography.Text>
          </Space>
          {mergedProbes.map(({ probeKey, fresh, cached }) => {
            if (fresh) {
              return <ProbeResultPanel key={probeKey} result={fresh} fresh />;
            }
            if (cached) {
              return <ProbeResultPanel key={probeKey} result={cached} />;
            }
            return (
              <Alert
                key={probeKey}
                type="info"
                showIcon
                style={{ marginBottom: 10 }}
                message={`${getProbeLabel(probeKey)}：尚未探测`}
                description="点击上方按钮执行主动探测；通过后才会给出实时结论。"
              />
            );
          })}
        </div>
      )}

      {/* ⑤ 人工核对确认 */}
      {(stepDef.manual || manualItems.length > 0) && (
        <div style={{ marginBottom: 16 }}>
          <Typography.Title level={5} style={{ marginTop: 0, marginBottom: 8 }}>
            <SafetyCertificateOutlined style={{ marginRight: 6 }} />
            人工核对清单（外部后台项，无法自动探测）
          </Typography.Title>
          {stepDef.manualWarning && (
            <Alert
              type="error"
              showIcon
              style={{ marginBottom: 10 }}
              message="请在对应后台逐项人工核对（自动探测无法覆盖）"
              description={stepDef.manualWarning}
            />
          )}
          {step.manualConfirmed ? (
            <Alert
              type="success"
              showIcon
              style={{ marginBottom: 10 }}
              message={`已人工确认${step.manualConfirmedAt ? `（${formatDateTime(step.manualConfirmedAt)}）` : ''}`}
            />
          ) : (
            <>
              <Space direction="vertical" size={6} style={{ width: '100%', marginBottom: 10 }}>
                {manualItems.map((item, idx) => (
                  <Checkbox
                    key={idx}
                    checked={checked[idx] ?? false}
                    disabled={locked}
                    onChange={(e) =>
                      setChecked((prev) => {
                        const next = [...prev];
                        next[idx] = e.target.checked;
                        return next;
                      })
                    }
                  >
                    {item}
                  </Checkbox>
                ))}
              </Space>
              <Popconfirm
                title="确认已在外部后台完成以上全部核对？"
                description="确认后会记录操作人；后续如外部配置有变，可重新核对。"
                okText="确认完成"
                disabled={!manualAllChecked || locked}
                onConfirm={() => void confirmManual()}
              >
                <Button type="primary" loading={confirming} disabled={!manualAllChecked || locked}>
                  确认人工核对已完成（{checked.filter(Boolean).length}/{manualItems.length}）
                </Button>
              </Popconfirm>
            </>
          )}
        </div>
      )}

      {/* 可选步骤跳过 */}
      {step.skippable && (
        <div style={{ marginBottom: 12 }}>
          <Button size="small" loading={managingSkip} onClick={() => void toggleSkip()}>
            {step.skipped ? '取消跳过（恢复为待完成）' : '暂时跳过该可选步骤'}
          </Button>
        </div>
      )}

      {/* 底部导航 */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          borderTop: `1px solid ${ADMIN_BRAND_COLORS.borderSecondary}`,
          paddingTop: 14,
          marginTop: 4,
        }}
      >
        <Button icon={<ArrowLeftOutlined />} disabled={!hasPrev} onClick={onPrev}>
          {hasPrev ? `上一步${prevTitle ? `：${prevTitle}` : ''}` : '已是第一步'}
        </Button>
        <Button type="primary" disabled={!hasNext} onClick={onNext}>
          {hasNext ? `下一步${nextTitle ? `：${nextTitle}` : ''}` : '已是最后一步'}
          {hasNext && <ArrowRightOutlined />}
        </Button>
      </div>
    </Card>
  );
};

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Badge, Button, Card, Col, Row, Space, Spin, Tag, Tooltip, Typography } from 'antd';
import {
  ApiOutlined,
  CheckCircleFilled,
  CloseCircleFilled,
  DatabaseOutlined,
  LinkOutlined,
  ReloadOutlined,
} from '@ant-design/icons';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import type { LooseValue } from '../../../types/api';

interface FieldCheck {
  key: string;
  label: string;
  configured: boolean;
  source: 'db' | 'env' | 'derived' | 'none';
  isSecret: boolean;
  optional: boolean;
  help?: string;
}

interface GroupCheck {
  key: string;
  label: string;
  description: string;
  /** 参数性质：system=部署配置 / business=运营配置（驱动两大分区展示） */
  kind: 'system' | 'business';
  guideLabel?: string;
  guideUrl?: string;
  fields: FieldCheck[];
  missingCount: number;
}

interface ConstraintCheck {
  key: string;
  label: string;
  ok: boolean;
  message: string;
}

interface SystemReport {
  checkedAt: string;
  settingsVersion: number;
  infra: { database: { ok: boolean; message: string }; redis: { ok: boolean; message: string } };
  groups: GroupCheck[];
  checks: ConstraintCheck[];
}

interface TradeManagedProbe {
  ok: boolean;
  managed: boolean | null;
  cached: boolean;
  checkedAt: string;
  message: string;
}

const SOURCE_LABEL: Record<string, string> = {
  db: '数据库',
  env: '环境变量',
  derived: '自动生成',
};

const InfraItem = ({
  icon,
  title,
  ok,
  message,
}: {
  icon: React.ReactNode;
  title: string;
  ok: boolean;
  message: string;
}) => (
  <Space size={8} align="center">
    {icon}
    <Typography.Text strong>{title}</Typography.Text>
    <Tag color={ok ? 'success' : 'error'} icon={ok ? <CheckCircleFilled /> : <CloseCircleFilled />}>
      {ok ? '正常' : '异常'}
    </Tag>
    {!ok && (
      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
        {message}
      </Typography.Text>
    )}
  </Space>
);

export const SystemHealthPage = () => {
  const trpcClient = useMemo(() => getTrpcClient() as LooseValue, []);
  const [report, setReport] = useState<SystemReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [tradeProbe, setTradeProbe] = useState<TradeManagedProbe | null>(null);
  const [probingTrade, setProbingTrade] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await trpcClient.system.report.query();
      setReport(data);
    } catch {
      // 错误提示由全局拦截处理
    } finally {
      setLoading(false);
    }
  }, [trpcClient]);

  useEffect(() => {
    load();
  }, [load]);

  const probeTradeManaged = useCallback(async () => {
    setProbingTrade(true);
    try {
      const data = await trpcClient.system.probeTradeManaged.mutate();
      setTradeProbe(data);
    } catch {
      // 错误提示由全局拦截处理
    } finally {
      setProbingTrade(false);
    }
  }, [trpcClient]);

  if (loading && !report) {
    return (
      <div style={{ textAlign: 'center', padding: 80 }}>
        <Spin tip="正在体检…" />
      </div>
    );
  }

  if (!report) return null;

  const failedChecks = report.checks.filter((c) => !c.ok);

  return (
    <div>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: 16,
        }}
      >
        <div>
          <Typography.Title level={4} style={{ marginBottom: 4 }}>
            <ApiOutlined /> 系统体检
          </Typography.Title>
          <Typography.Text type="secondary">
            只读检查平台配置与依赖状态；配置项的值不会展示，仅显示已配置/缺失
          </Typography.Text>
        </div>
        <Space>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            检查时间：{new Date(report.checkedAt).toLocaleString()}
          </Typography.Text>
          <Button icon={<ReloadOutlined />} onClick={load} loading={loading}>
            重新体检
          </Button>
        </Space>
      </div>

      {/* 基础设施 */}
      <Card size="small" style={{ marginBottom: 16 }}>
        <Space size={32} wrap>
          <InfraItem
            icon={<DatabaseOutlined />}
            title="数据库"
            ok={report.infra.database.ok}
            message={report.infra.database.message}
          />
          <InfraItem
            icon={<ApiOutlined />}
            title="Redis"
            ok={report.infra.redis.ok}
            message={report.infra.redis.message}
          />
        </Space>
      </Card>

      {/* 关键约束 */}
      <Card size="small" title="关键约束检查" style={{ marginBottom: 16 }}>
        {failedChecks.length > 0 && (
          <Alert
            type="warning"
            showIcon
            style={{ marginBottom: 12 }}
            message={`${failedChecks.length} 项关键约束未通过，相关功能可能不可用`}
          />
        )}
        <Row gutter={[8, 8]}>
          {report.checks.map((c) => (
            <Col key={c.key} xs={24} md={12}>
              <Space size={8} align="start">
                {c.ok ? (
                  <CheckCircleFilled style={{ color: '#52c41a', marginTop: 4 }} />
                ) : (
                  <Tooltip title={c.message}>
                    <CloseCircleFilled style={{ color: '#ff4d4f', marginTop: 4 }} />
                  </Tooltip>
                )}
                <div>
                  <Typography.Text strong={c.ok}>{c.label}</Typography.Text>
                  <Typography.Text
                    type={c.ok ? 'secondary' : 'danger'}
                    style={{ fontSize: 12, display: 'block' }}
                  >
                    {c.message}
                  </Typography.Text>
                </div>
              </Space>
            </Col>
          ))}
        </Row>
      </Card>

      {/* 主动探测：会外呼第三方 API，按需触发，不参与被动体检 */}
      <Card size="small" title="主动探测" style={{ marginBottom: 16 }}>
        <Space wrap align="center" size={12}>
          <Button onClick={probeTradeManaged} loading={probingTrade}>
            探测微信发货信息管理
          </Button>
          {tradeProbe && (
            <Space size={8} align="center">
              {tradeProbe.ok ? (
                <CheckCircleFilled style={{ color: '#52c41a' }} />
              ) : (
                <CloseCircleFilled style={{ color: '#ff4d4f' }} />
              )}
              <Typography.Text type={tradeProbe.ok ? undefined : 'danger'}>
                {tradeProbe.message}
              </Typography.Text>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {tradeProbe.cached ? '缓存结果 · ' : ''}
                {new Date(tradeProbe.checkedAt).toLocaleString()}
              </Typography.Text>
            </Space>
          )}
        </Space>
        <Typography.Text type="secondary" style={{ fontSize: 12, display: 'block', marginTop: 8 }}>
          主动探测会实时调用微信接口（结果缓存 60
          秒）；未配置小程序凭据时可能无法查询，不代表其他配置异常。
        </Typography.Text>
      </Card>

      {/* 配置分组：系统参数（部署配置）与业务参数（运营配置）两大分区 */}
      {(['system', 'business'] as const).map((kind) => {
        const kindGroups = report.groups.filter((g) => g.kind === kind);
        if (kindGroups.length === 0) return null;
        return (
          <div key={kind} style={{ marginBottom: 24 }}>
            <Typography.Title level={5} style={{ marginTop: 8, marginBottom: 4 }}>
              {kind === 'system' ? '系统参数（部署配置）' : '业务参数（运营配置）'}
            </Typography.Title>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {kind === 'system'
                ? '接入凭据与地址类，一次配好不再改动；缺失会阻断相关功能。'
                : '文案、开关与阈值类，随业务口径调整；未配置时大多走内置默认。'}
            </Typography.Text>
            <Row gutter={[16, 16]} style={{ marginTop: 12 }}>
              {kindGroups.map((g) => (
                <Col key={g.key} xs={24} lg={12} xl={8}>
                  <Card
                    size="small"
                    title={
                      <Space>
                        <span>{g.label}</span>
                        {g.missingCount > 0 ? (
                          <Badge count={`${g.missingCount} 项缺失`} color="#faad14" />
                        ) : (
                          <Tag color="success">完整</Tag>
                        )}
                      </Space>
                    }
                    extra={
                      g.guideUrl && (
                        <a
                          href={g.guideUrl}
                          target="_blank"
                          rel="noreferrer"
                          style={{ fontSize: 12 }}
                        >
                          <LinkOutlined /> {g.guideLabel ?? '申请入口'}
                        </a>
                      )
                    }
                  >
                    {g.description && (
                      <Typography.Paragraph
                        type="secondary"
                        style={{ fontSize: 12, marginBottom: 8 }}
                      >
                        {g.description}
                      </Typography.Paragraph>
                    )}
                    {g.fields.map((f) => {
                      const ok = f.configured;
                      const optionalMissing = !ok && f.optional;
                      return (
                        <div
                          key={f.key}
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            gap: 8,
                            padding: '3px 0',
                          }}
                        >
                          <Typography.Text
                            type={!ok && !optionalMissing ? undefined : 'secondary'}
                            style={{ fontSize: 13, minWidth: 0 }}
                            ellipsis={{
                              tooltip: `${f.label}（${f.key}）${f.help ? `：${f.help}` : ''}`,
                            }}
                          >
                            {f.label}
                          </Typography.Text>
                          <Space size={4} style={{ flexShrink: 0 }}>
                            {ok && SOURCE_LABEL[f.source] && (
                              <Typography.Text type="secondary" style={{ fontSize: 11 }}>
                                {SOURCE_LABEL[f.source]}
                              </Typography.Text>
                            )}
                            <Tag
                              color={ok ? 'success' : optionalMissing ? 'default' : 'error'}
                              style={{ marginInlineEnd: 0 }}
                            >
                              {ok ? '已配置' : optionalMissing ? '可选' : '缺失'}
                            </Tag>
                          </Space>
                        </div>
                      );
                    })}
                  </Card>
                </Col>
              ))}
            </Row>
          </div>
        );
      })}
    </div>
  );
};

import { Alert, Space, Tag, Typography } from 'antd';
import { getSetupProbeErrorHint, type SetupProbeResult } from '@meiliclub/shared';
import { formatDateTime, getProbeLabel } from '../constants';

interface Props {
  result: SetupProbeResult;
  /** 探针刚由用户主动触发（非缓存） */
  fresh?: boolean;
}

const DETAIL_LABELS: Record<string, string> = {
  appId: 'AppID',
  latencyMs: '延迟(ms)',
  clockSkewSeconds: '时钟偏移(s)',
  warning: '提示',
  rootDeptId: '根部门 ID',
  departmentCount: '部门数',
  sampleDepartments: '部门样例',
  total: '总数',
  grantedCount: '已授权',
  deniedScopes: '缺失 scope',
  sampleCount: '抽样条数',
  sampleName: '抽样名称',
  hasMore: '还有更多',
  configName: '配置名',
  host: '接入地址',
  count: '数量',
  models: '模型列表',
  configuredModel: '默认模型',
  credentialReady: '凭据就绪',
  toCreateCount: '待生成门店数',
  boundCount: '已绑定门店数',
  missingTotal: '缺员工门店数',
  missingNoMapping: '未映射部门门店数',
  missingMappedNoEmployee: '映射无员工门店数',
};

const formatDetailValue = (v: unknown): string => {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'boolean') return v ? '是' : '否';
  if (Array.isArray(v)) return v.length > 0 ? v.slice(0, 10).join('、') : '—';
  return String(v);
};

/** 探针结果卡片：成功/失败 + 精准报错码与修复指引 + scope/缺员工明细 */
export const ProbeResultPanel = ({ result, fresh }: Props) => {
  const code = result.error?.code;
  const hint = result.error?.hint ?? getSetupProbeErrorHint(code);
  const detail = result.detail ?? {};
  const scopeItems = Array.isArray((detail as { items?: unknown }).items)
    ? ((detail as { items: Array<Record<string, unknown>> }).items ?? [])
    : null;
  const missingEmployees = Array.isArray(
    (detail as { missingEmployees?: unknown }).missingEmployees,
  )
    ? ((detail as { missingEmployees: Array<Record<string, unknown>> }).missingEmployees ?? [])
    : null;

  const genericEntries = Object.entries(detail).filter(
    ([k, v]) => k !== 'items' && k !== 'missingEmployees' && v !== undefined,
  );

  return (
    <Alert
      type={result.ok ? 'success' : 'error'}
      showIcon
      style={{ marginBottom: 10 }}
      message={
        <Space size={8} wrap>
          <Typography.Text strong>{getProbeLabel(result.probeKey)}</Typography.Text>
          <Tag color={result.ok ? 'success' : 'error'} style={{ marginInlineEnd: 0 }}>
            {result.ok ? '通过' : '失败'}
          </Tag>
          {fresh && (
            <Tag color="blue" style={{ marginInlineEnd: 0 }}>
              本次探测
            </Tag>
          )}
          <Typography.Text>{result.summary}</Typography.Text>
        </Space>
      }
      description={
        <div style={{ fontSize: 12 }}>
          <Typography.Text type="secondary">
            耗时 {result.durationMs}ms · {formatDateTime(result.checkedAt)}
            {result.cached ? ' · 命中缓存（5 分钟内且配置未变更）' : ''}
          </Typography.Text>

          {!result.ok && (code || hint) && (
            <div style={{ marginTop: 6 }}>
              {code && (
                <Tag color="red" style={{ marginInlineEnd: 6 }}>
                  {code}
                </Tag>
              )}
              {hint && <Typography.Text style={{ fontSize: 12 }}>修复指引：{hint}</Typography.Text>}
            </div>
          )}

          {scopeItems && scopeItems.length > 0 && (
            <div style={{ marginTop: 8 }}>
              <Typography.Text strong style={{ fontSize: 12 }}>
                开放通道 scope 明细：
              </Typography.Text>
              <div style={{ marginTop: 4, display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                {scopeItems.map((item, idx) => {
                  const granted = item.outcome === 'granted';
                  const denied = item.outcome === 'denied';
                  const label = String(item.scope ?? item.key ?? `scope-${idx}`);
                  return (
                    <Tag
                      key={`${label}-${idx}`}
                      color={granted ? 'success' : denied ? 'error' : 'warning'}
                      style={{ marginInlineEnd: 0 }}
                    >
                      {label}
                      {granted ? ' ✓' : denied ? ' 缺授权' : ` ${String(item.code ?? '异常')}`}
                    </Tag>
                  );
                })}
              </div>
            </div>
          )}

          {missingEmployees && missingEmployees.length > 0 && (
            <div style={{ marginTop: 8 }}>
              <Typography.Text strong style={{ fontSize: 12 }}>
                缺员工门诊明细（最多展示 20 家）：
              </Typography.Text>
              <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                {missingEmployees.map((m, idx) => (
                  <li key={idx}>
                    {String(m.storeName ?? '门店')}：
                    {m.reason === 'MAPPED_NO_EMPLOYEE'
                      ? `已映射部门（${formatDetailValue(m.deptNames)}）但没有员工`
                      : '未映射企微部门'}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {genericEntries.length > 0 && (
            <div style={{ marginTop: 6 }}>
              {genericEntries.map(([k, v]) => (
                <span key={k} style={{ marginRight: 12 }}>
                  <Typography.Text type="secondary">{DETAIL_LABELS[k] ?? k}：</Typography.Text>
                  <Typography.Text>{formatDetailValue(v)}</Typography.Text>
                </span>
              ))}
            </div>
          )}
        </div>
      }
    />
  );
};

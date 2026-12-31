import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Descriptions,
  Modal,
  Space,
  Spin,
  Tag,
  Typography,
  message,
} from 'antd';
import {
  ReloadOutlined,
  SafetyCertificateOutlined,
  SyncOutlined,
  UserSwitchOutlined,
} from '@ant-design/icons';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import type { LooseValue } from '../../../types/api';

/**
 * 一物一码字典同步状态（运维面板型页面，非 CRUD 列表；参照系统体检页先例）。
 * 数据面：trpc.itemcode.syncStatus；操作面：trpc.itemcode.triggerSync。
 * 凭据与开关在「平台参数 → 一物一码中台」维护，本页只读展示配置就绪情况。
 * 凭据连通性自检（trpc.itemcode.probe）：一键验证与 mono 的凭据链路 + 时钟偏移。
 */

interface SyncCursorView {
  dictType: 'dealers' | 'experts' | 'products';
  cursorUpdateTime: string | null;
  cursorId: number | null;
  lastIncrSyncAt: string | null;
  lastFullCheckAt: string | null;
  lastStatus: 'NEVER' | 'OK' | 'ERROR';
  lastError: string | null;
  lastCount: number | null;
}

interface SyncStatusView {
  enabled: boolean;
  configGaps: string[];
  cursors: SyncCursorView[];
}

interface TriggerOutcome {
  dictType: string;
  mode: 'incremental' | 'full';
  skippedReason?: string;
  upserts: number;
  deactivated: number;
  truncated: boolean;
}

/** 凭据连通性自检出参（形状见 api ItemcodeProbeResult；admin 侧 AppRouter 为 any，本地声明） */
interface ProbeResult {
  ok: boolean;
  appId: string;
  latencyMs: number;
  clockSkewSeconds: number | null;
  warning: string | null;
  error: { code: string; message: string } | null;
}

/** 人员主档对账出参（形状见 api PersonMasterSyncOutcome；admin 侧 AppRouter 为 any，本地声明） */
interface PersonMasterOutcome {
  skippedReason?: string;
  pages: number;
  scanned: number;
  filled: number;
  kept: number;
  conflict: number;
  manual: unknown[];
}

const DICT_LABELS: Record<string, string> = {
  dealers: '经销商 / 门店',
  experts: '美容师',
  products: '产品字典',
};

const DICT_HINTS: Record<string, string> = {
  dealers: '缓存到门店管理（externalId 标记同步行）；A-P3 用于选店与归因',
  experts: '缓存待 A-P3 与企微成员按手机号配对',
  products: '货号 ↔ 品牌，验真页展示与券规则配置的数据基础',
};

function formatTime(v: string | null): string {
  if (!v) return '—';
  return v;
}

function StatusTag({ status }: { status: SyncCursorView['lastStatus'] }) {
  if (status === 'OK') return <Tag color="success">正常</Tag>;
  if (status === 'ERROR') return <Tag color="error">异常</Tag>;
  return <Tag>从未同步</Tag>;
}

export function ItemcodeSyncStatusPage() {
  const trpcClient = useMemo(() => getTrpcClient() as LooseValue, []);
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<SyncStatusView | null>(null);
  const [syncing, setSyncing] = useState<string | null>(null);
  const [probing, setProbing] = useState(false);
  const [reconciling, setReconciling] = useState(false);
  const [probeResult, setProbeResult] = useState<ProbeResult | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await trpcClient.itemcode.syncStatus.query();
      setData(res);
    } finally {
      setLoading(false);
    }
  }, [trpcClient]);

  useEffect(() => {
    void load();
  }, [load]);

  const runProbe = useCallback(async () => {
    setProbing(true);
    try {
      const res: ProbeResult = await trpcClient.itemcode.probe.mutate();
      setProbeResult(res);
    } catch (e) {
      Modal.error({
        title: '自检请求失败',
        content: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setProbing(false);
    }
  }, [trpcClient]);

  const trigger = useCallback(
    async (dictType: string, mode: 'incremental' | 'full') => {
      setSyncing(`${dictType}:${mode}`);
      try {
        const outcome: TriggerOutcome = await trpcClient.itemcode.triggerSync.mutate({
          dictType,
          mode,
        });
        if (outcome.skippedReason) {
          message.warning(`已跳过：${outcome.skippedReason}`);
        } else {
          message.success(
            `${DICT_LABELS[dictType] ?? dictType} ${mode === 'full' ? '全量校对' : '增量同步'}完成：写入 ${outcome.upserts} 行` +
              (outcome.deactivated > 0 ? `，失效 ${outcome.deactivated} 行` : '') +
              (outcome.truncated ? '（因保险丝截断，未拉完）' : ''),
          );
        }
        await load();
      } catch (e) {
        Modal.error({
          title: '同步失败',
          content: e instanceof Error ? e.message : String(e),
        });
      } finally {
        setSyncing(null);
      }
    },
    [trpcClient, load],
  );

  const reconcilePersonMaster = useCallback(async () => {
    setReconciling(true);
    try {
      const outcome: PersonMasterOutcome = await trpcClient.itemcode.reconcilePersonMaster.mutate();
      if (outcome.skippedReason) {
        message.warning(`已跳过：${outcome.skippedReason}`);
      } else {
        message.success(
          `人员主档对账完成：扫描 ${outcome.scanned}，补空 ${outcome.filled}，保留 ${outcome.kept}，冲突/人工清单 ${outcome.manual.length} 条`,
        );
      }
    } catch (e) {
      Modal.error({
        title: '人员主档对账失败',
        content: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setReconciling(false);
    }
  }, [trpcClient]);

  if (loading && !data) {
    return (
      <div style={{ textAlign: 'center', padding: 48 }}>
        <Spin />
      </div>
    );
  }

  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <Typography.Title level={4} style={{ margin: 0 }}>
          一物一码 · 同步状态
        </Typography.Title>
        <Space>
          <Button
            icon={<UserSwitchOutlined />}
            loading={reconciling}
            onClick={() => void reconcilePersonMaster()}
          >
            人员主档对账
          </Button>
          <Button
            icon={<SafetyCertificateOutlined />}
            loading={probing}
            onClick={() => void runProbe()}
          >
            凭据连通性自检
          </Button>
          <Button icon={<ReloadOutlined />} onClick={() => void load()} loading={loading}>
            刷新
          </Button>
        </Space>
      </div>

      {data && !data.enabled && (
        <Alert
          type="warning"
          showIcon
          message="对接未启用"
          description="在「系统设置 → 平台参数 → 一物一码中台」打开开关并填入凭据后，定时同步才会运行；本页仍可手动触发（会被跳过并提示原因）。"
        />
      )}
      {data && data.enabled && data.configGaps.length > 0 && (
        <Alert
          type="error"
          showIcon
          message="凭据未配齐"
          description={`缺少配置项：${data.configGaps.join('、')}。请到「系统设置 → 平台参数 → 一物一码中台」补齐。`}
        />
      )}

      {probeResult && (
        <Card
          title={
            <Space>
              <span>凭据连通性自检</span>
              {probeResult.ok ? (
                <Tag color="success">连通正常</Tag>
              ) : (
                <Tag color="error">连通异常</Tag>
              )}
            </Space>
          }
        >
          <Descriptions size="small" column={{ xs: 1, md: 2, lg: 3 }}>
            <Descriptions.Item label="AppId（打码）">{probeResult.appId || '—'}</Descriptions.Item>
            <Descriptions.Item label="请求延迟">
              {probeResult.ok ? `${probeResult.latencyMs} ms` : '—'}
            </Descriptions.Item>
            <Descriptions.Item label="时钟偏移（正=本机快）">
              {probeResult.clockSkewSeconds === null ? '—' : `${probeResult.clockSkewSeconds} 秒`}
            </Descriptions.Item>
          </Descriptions>
          {probeResult.warning && (
            <Alert
              type="warning"
              showIcon
              message="时钟偏移告警"
              description={probeResult.warning}
              style={{ marginTop: 12 }}
            />
          )}
          {probeResult.error && (
            <Alert
              type="error"
              showIcon
              message={`自检失败：${probeResult.error.code}`}
              description={probeResult.error.message}
              style={{ marginTop: 12 }}
            />
          )}
          <Typography.Paragraph type="secondary" style={{ marginBottom: 0, marginTop: 12 }}>
            检测项：ITEMCODE_ENABLED 开关、平台参数凭据齐全、中台 URL 可达、appId+secret 与 mono
            凭据一致、scope 授予；另比对两端时钟（员工票 120 秒有效期，偏移 &gt;60
            秒会在跨机验证时过期）。
          </Typography.Paragraph>
        </Card>
      )}

      {(data?.cursors ?? []).map((c) => (
        <Card
          key={c.dictType}
          title={
            <Space>
              <span>{DICT_LABELS[c.dictType] ?? c.dictType}</span>
              <StatusTag status={c.lastStatus} />
            </Space>
          }
          extra={
            <Space>
              <Button
                size="small"
                icon={<SyncOutlined />}
                loading={syncing === `${c.dictType}:incremental`}
                disabled={syncing !== null}
                onClick={() => void trigger(c.dictType, 'incremental')}
              >
                增量同步
              </Button>
              <Button
                size="small"
                loading={syncing === `${c.dictType}:full`}
                disabled={syncing !== null}
                onClick={() => void trigger(c.dictType, 'full')}
              >
                全量校对
              </Button>
            </Space>
          }
        >
          <Descriptions size="small" column={{ xs: 1, md: 2, lg: 3 }}>
            <Descriptions.Item label="增量游标">
              {c.cursorUpdateTime ? `${c.cursorUpdateTime} / id>${c.cursorId ?? '—'}` : '—'}
            </Descriptions.Item>
            <Descriptions.Item label="最近增量">{formatTime(c.lastIncrSyncAt)}</Descriptions.Item>
            <Descriptions.Item label="最近全量">{formatTime(c.lastFullCheckAt)}</Descriptions.Item>
            <Descriptions.Item label="最近写入行数">{c.lastCount ?? '—'}</Descriptions.Item>
            <Descriptions.Item label="说明" span={2}>
              {DICT_HINTS[c.dictType]}
            </Descriptions.Item>
            {c.lastError && (
              <Descriptions.Item label="最近错误" span={3}>
                <Typography.Text type="danger">{c.lastError}</Typography.Text>
              </Descriptions.Item>
            )}
          </Descriptions>
        </Card>
      ))}

      <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>
        同步口径：每小时增量（游标断点续传）+ 每晚 02:30
        全量校对；源端停用/删除的行只置失效，不物理删。
        真理源在罗丽芬一物一码系统，本仓数据仅为缓存（铁律 4）。
      </Typography.Paragraph>
    </Space>
  );
}

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  App as AntApp,
  Button,
  Card,
  Image,
  Space,
  Statistic,
  Table,
  Tag,
  Typography,
} from 'antd';
import type { ColumnType } from 'antd/es/table';
import { CaretRightOutlined, ReloadOutlined } from '@ant-design/icons';
import { PermissionGuard } from '../../../../shared/components/PermissionGuard';
import { getTrpcClient } from '../../../../shared/trpc/trpcClient';

/**
 * 门店活码批量生成绑定（区域码强化）：一店一码，店内员工多人随机接待。
 * 流程：预检报表（四桶核对）→ 确认执行 → 结果与失败明细。
 * 已绑定门店永不覆盖；执行幂等可重跑（失败门店重跑自动补漏）。
 */

interface EmployeeItem {
  employeeId: string;
  name: string;
  wecomUserid: string;
  source: 'PAIRING' | 'DEPT';
}

interface CreateBucket {
  storeId: string;
  storeName: string;
  deptNames: string[];
  employees: EmployeeItem[];
}

interface SkipItem {
  storeId: string;
  storeName: string;
  qrUrl?: string | null;
}

interface MissingItem {
  storeId: string;
  storeName: string;
  reason: 'MAPPED_NO_EMPLOYEE' | 'NO_MAPPING';
  deptNames: string[];
}

interface Preflight {
  credentialReady: boolean;
  toCreate: CreateBucket[];
  skippedBound: SkipItem[];
  missingEmployees: MissingItem[];
}

interface ExecuteResult {
  created: number;
  failed: Array<{ storeId: string; storeName: string; reason: string }>;
}

const MISSING_REASON_LABELS: Record<MissingItem['reason'], string> = {
  MAPPED_NO_EMPLOYEE: '有映射但部门下无在职成员',
  NO_MAPPING: '无部门映射也无配对员工',
};

export function StoreLiveCodeBatchPage() {
  const { message, modal } = AntApp.useApp();
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<Preflight | null>(null);
  const [executing, setExecuting] = useState(false);
  const [result, setResult] = useState<ExecuteResult | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await getTrpcClient().liveCode.batchPreflightForStores.query({});
      setData(res);
      setResult(null);
    } catch (err) {
      message.error(err instanceof Error ? err.message : '预检失败');
    } finally {
      setLoading(false);
    }
  }, [message]);

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleExecute = () => {
    if (!data || data.toCreate.length === 0) return;
    modal.confirm({
      title: '确认批量生成门店活码？',
      content: `将为 ${data.toCreate.length} 家门店生成活码并绑定（已绑定门店自动跳过）。企微 API 有限速，量大时约 13 家/分钟；失败门店不影响整轮，可重跑补漏。`,
      okText: '开始执行',
      onOk: async () => {
        setExecuting(true);
        try {
          const res = await getTrpcClient().liveCode.batchExecuteForStores.mutate({});
          setResult(res);
          message.success(`执行完成：生成 ${res.created} 家，失败 ${res.failed.length} 家`);
          await load();
        } catch (err) {
          message.error(err instanceof Error ? err.message : '执行失败');
        } finally {
          setExecuting(false);
        }
      },
    });
  };

  const createColumns: ColumnType<CreateBucket>[] = [
    { title: '门店', dataIndex: 'storeName', width: 200 },
    {
      title: '映射部门',
      dataIndex: 'deptNames',
      width: 200,
      render: (names: string[]) =>
        names.length > 0 ? (
          <Space size={4} wrap>
            {names.slice(0, 3).map((n) => (
              <Tag key={n}>{n}</Tag>
            ))}
            {names.length > 3 && <Tag>+{names.length - 3}</Tag>}
          </Space>
        ) : (
          <Typography.Text type="secondary">无（仅配对员工）</Typography.Text>
        ),
    },
    {
      title: '接待成员',
      width: 280,
      render: (_: unknown, row) => (
        <Space size={4} wrap>
          {row.employees.slice(0, 5).map((e) => (
            <Tag key={e.employeeId} color={e.source === 'PAIRING' ? 'green' : 'blue'}>
              {e.name}
            </Tag>
          ))}
          {row.employees.length > 5 && <Tag>+{row.employees.length - 5}</Tag>}
        </Space>
      ),
    },
    {
      title: '成员数',
      dataIndex: 'employees',
      width: 80,
      align: 'right',
      render: (employees: EmployeeItem[]) => employees.length,
    },
  ];

  const missingColumns: ColumnType<MissingItem>[] = [
    { title: '门店', dataIndex: 'storeName', width: 200 },
    {
      title: '原因',
      dataIndex: 'reason',
      width: 220,
      render: (reason: MissingItem['reason']) => (
        <Tag color={reason === 'NO_MAPPING' ? 'warning' : 'orange'}>
          {MISSING_REASON_LABELS[reason]}
        </Tag>
      ),
    },
    {
      title: '映射部门',
      dataIndex: 'deptNames',
      render: (names: string[]) =>
        names.length > 0 ? names.join('、') : <Typography.Text type="secondary">—</Typography.Text>,
    },
  ];

  const boundColumns: ColumnType<SkipItem>[] = [
    { title: '门店', dataIndex: 'storeName', width: 200 },
    {
      title: '门店活码二维码',
      key: 'qrUrl',
      width: 120,
      render: (_, row) =>
        row.qrUrl ? (
          <Image width={48} src={row.qrUrl} alt={`${row.storeName} 活码二维码`} />
        ) : (
          <Tag>待生成</Tag>
        ),
    },
  ];

  const failedColumns: ColumnType<ExecuteResult['failed'][number]>[] = [
    { title: '门店', dataIndex: 'storeName', width: 200 },
    { title: '失败原因', dataIndex: 'reason' },
  ];

  const stats = useMemo(
    () => ({
      toCreate: data?.toCreate.length ?? 0,
      skippedBound: data?.skippedBound.length ?? 0,
      missing: data?.missingEmployees.length ?? 0,
    }),
    [data],
  );

  return (
    <PermissionGuard permission="livecode:read">
      <Card
        title="门店活码批量生成"
        extra={
          <Space>
            <Button icon={<ReloadOutlined />} onClick={() => void load()} loading={loading}>
              重新预检
            </Button>
            <Button
              type="primary"
              icon={<CaretRightOutlined />}
              disabled={!data || !data.credentialReady || stats.toCreate === 0}
              loading={executing}
              onClick={handleExecute}
            >
              批量生成（{stats.toCreate}）
            </Button>
          </Space>
        }
      >
        {data && !data.credentialReady && (
          <Alert
            type="warning"
            showIcon
            style={{ marginBottom: 16 }}
            message="企微凭证未配置：请先在「平台参数 → 企业微信」配置 CORP_ID 与 SECRET 后再执行。"
          />
        )}
        {result && (
          <Alert
            type={result.failed.length > 0 ? 'warning' : 'success'}
            showIcon
            style={{ marginBottom: 16 }}
            message={`上次执行：生成 ${result.created} 家${
              result.failed.length > 0
                ? `，失败 ${result.failed.length} 家（明细见下方，可重跑补漏）`
                : ''
            }`}
          />
        )}
        <Space size={32} style={{ marginBottom: 16 }}>
          <Statistic title="待生成" value={stats.toCreate} />
          <Statistic title="已绑定（跳过）" value={stats.skippedBound} />
          <Statistic title="缺员工" value={stats.missing} />
        </Space>

        <Typography.Title level={5}>待生成明细</Typography.Title>
        <Table
          rowKey="storeId"
          loading={loading}
          columns={createColumns}
          dataSource={data?.toCreate ?? []}
          pagination={{ pageSize: 10, showSizeChanger: false }}
          size="middle"
          style={{ marginBottom: 24 }}
        />

        <Typography.Title level={5}>已绑定门店（可查看二维码）</Typography.Title>
        <Table
          rowKey="storeId"
          loading={loading}
          columns={boundColumns}
          dataSource={data?.skippedBound ?? []}
          pagination={{ pageSize: 10, showSizeChanger: false }}
          size="middle"
          style={{ marginBottom: 24 }}
        />

        <Typography.Title level={5}>缺员工（需先补数据：部门映射或手机号配对）</Typography.Title>
        <Table
          rowKey="storeId"
          loading={loading}
          columns={missingColumns}
          dataSource={data?.missingEmployees ?? []}
          pagination={{ pageSize: 10, showSizeChanger: false }}
          size="middle"
          style={{ marginBottom: 24 }}
        />

        {result && result.failed.length > 0 && (
          <>
            <Typography.Title level={5}>上次执行失败明细</Typography.Title>
            <Table
              rowKey="storeId"
              columns={failedColumns}
              dataSource={result.failed}
              pagination={{ pageSize: 10, showSizeChanger: false }}
              size="middle"
            />
          </>
        )}
      </Card>
    </PermissionGuard>
  );
}

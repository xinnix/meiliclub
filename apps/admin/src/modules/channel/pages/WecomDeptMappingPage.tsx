import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  App as AntApp,
  Button,
  Card,
  Form,
  Input,
  Modal,
  Select,
  Space,
  Statistic,
  Table,
  Tag,
  Typography,
} from 'antd';
import type { ColumnType } from 'antd/es/table';
import { PartitionOutlined, ReloadOutlined, SyncOutlined } from '@ant-design/icons';
import { PermissionGuard } from '../../../shared/components/PermissionGuard';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';

/**
 * 企微部门 ↔ 门店映射（区域码强化）：
 * 部门须映射到具体门店才参与「门店活码批量生成」（店级精确，无经销商级兜底）。
 * 名称建议只作参考（EXACT/FUZZY），绑定一律人工确认；一部门最多绑一店，一店可收多部门。
 */

interface MappingRow {
  deptId: number;
  name: string;
  parentName: string | null;
  store: { id: string; name: string } | null;
  suggestion: { storeId: string; storeName: string; confidence: 'EXACT' | 'FUZZY' } | null;
  employeeCount: number;
  syncedAt: string;
}

interface StoreOption {
  id: string;
  name: string;
}

export function WecomDeptMappingPage() {
  const { message } = AntApp.useApp();
  const [loading, setLoading] = useState(true);
  const [rows, setRows] = useState<MappingRow[]>([]);
  const [stores, setStores] = useState<StoreOption[]>([]);
  const [storeSearch, setStoreSearch] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [bindTarget, setBindTarget] = useState<MappingRow | null>(null);
  const [saving, setSaving] = useState(false);
  const [bindForm] = Form.useForm();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await getTrpcClient().channel.wecomDeptMappings.query({});
      setRows(data);
    } catch (err) {
      message.error(err instanceof Error ? err.message : '加载部门映射失败');
    } finally {
      setLoading(false);
    }
  }, [message]);

  const loadStores = useCallback(async (search: string) => {
    try {
      const res: any = await getTrpcClient().store.getMany.query({
        page: 1,
        limit: 50,
        ...(search ? { search } : {}),
      });
      setStores((res.items ?? []) as StoreOption[]);
    } catch {
      setStores([]);
    }
  }, []);

  useEffect(() => {
    void load();
    void loadStores('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const stats = useMemo(() => {
    const bound = rows.filter((r) => r.store).length;
    const suggested = rows.filter((r) => !r.store && r.suggestion).length;
    return { total: rows.length, bound, suggested, unbound: rows.length - bound };
  }, [rows]);

  const handleSync = async () => {
    setSyncing(true);
    try {
      const result = await getTrpcClient().employee.syncFromWecom.mutate({});
      message.success(`部门同步完成：${result.deptCount} 个部门`);
      await load();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '同步失败，请检查企微配置');
    } finally {
      setSyncing(false);
    }
  };

  const openBind = (row: MappingRow) => {
    setBindTarget(row);
    setStoreSearch('');
    void loadStores('');
    bindForm.setFieldsValue({
      storeId: row.suggestion?.storeId,
    });
  };

  const handleBind = async () => {
    if (!bindTarget) return;
    const storeId = bindForm.getFieldValue('storeId') as string | undefined;
    if (!storeId) {
      message.warning('请选择门店');
      return;
    }
    setSaving(true);
    try {
      // 改绑：先解绑旧门店（幂等）再绑新店；未绑定的直接绑
      await getTrpcClient().channel.wecomDeptUnbind.mutate({ deptId: bindTarget.deptId });
      await getTrpcClient().channel.wecomDeptBind.mutate({ deptId: bindTarget.deptId, storeId });
      message.success(`已绑定：${bindTarget.name}`);
      setBindTarget(null);
      await load();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '绑定失败');
    } finally {
      setSaving(false);
    }
  };

  const handleUnbind = async (row: MappingRow) => {
    try {
      await getTrpcClient().channel.wecomDeptUnbind.mutate({ deptId: row.deptId });
      message.success(`已解绑：${row.name}`);
      await load();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '解绑失败');
    }
  };

  const columns: ColumnType<MappingRow>[] = [
    {
      title: '部门',
      dataIndex: 'name',
      width: 220,
      render: (_: unknown, row) => (
        <Space size={4}>
          <PartitionOutlined style={{ color: '#8c8c8c' }} />
          <span>{row.name}</span>
        </Space>
      ),
    },
    { title: '上级部门', dataIndex: 'parentName', width: 160, render: (v) => v ?? '—' },
    {
      title: '在职成员',
      dataIndex: 'employeeCount',
      width: 90,
      align: 'right',
      render: (v: number) => (v > 0 ? v : <Typography.Text type="secondary">0</Typography.Text>),
    },
    {
      title: '映射门店',
      width: 220,
      render: (_: unknown, row) =>
        row.store ? <Tag color="blue">{row.store.name}</Tag> : <Tag color="default">未绑定</Tag>,
    },
    {
      title: '名称建议',
      width: 240,
      render: (_: unknown, row) => {
        if (row.store) return '—';
        if (!row.suggestion) return <Typography.Text type="secondary">无</Typography.Text>;
        return (
          <Space size={4}>
            <Tag color={row.suggestion.confidence === 'EXACT' ? 'green' : 'orange'}>
              {row.suggestion.confidence === 'EXACT' ? '精确' : '模糊'}
            </Tag>
            <span>{row.suggestion.storeName}</span>
            <Button
              size="small"
              type="link"
              onClick={() => openBind(row)}
              disabled={!row.suggestion.storeId}
            >
              采纳
            </Button>
          </Space>
        );
      },
    },
    {
      title: '操作',
      width: 130,
      render: (_: unknown, row) =>
        row.store ? (
          <Button size="small" danger onClick={() => void handleUnbind(row)}>
            解绑
          </Button>
        ) : (
          <Button size="small" type="primary" onClick={() => openBind(row)}>
            绑定门店
          </Button>
        ),
    },
  ];

  return (
    <PermissionGuard permission="channel:read">
      <Card
        title="企微部门映射"
        extra={
          <Space>
            <Button icon={<SyncOutlined />} loading={syncing} onClick={() => void handleSync()}>
              从企微同步部门
            </Button>
            <Button icon={<ReloadOutlined />} onClick={() => void load()}>
              刷新
            </Button>
          </Space>
        }
      >
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 16 }}
          message="部门须绑定到具体门店，才会在「门店活码批量生成」中使用（店级精确）。名称建议仅作参考，绑定前请人工确认；一个门店可绑定多个部门（员工取并集）。"
        />
        <Space size={32} style={{ marginBottom: 16 }}>
          <Statistic title="部门总数" value={stats.total} />
          <Statistic title="已绑定" value={stats.bound} />
          <Statistic title="待采纳建议" value={stats.suggested} />
          <Statistic title="未绑定" value={stats.unbound} />
        </Space>
        <Table
          rowKey="deptId"
          loading={loading}
          columns={columns}
          dataSource={rows}
          pagination={{ pageSize: 20, showSizeChanger: false }}
          size="middle"
        />
      </Card>

      <Modal
        title={bindTarget ? `绑定门店：${bindTarget.name}` : ''}
        open={bindTarget !== null}
        onCancel={() => setBindTarget(null)}
        onOk={() => void handleBind()}
        confirmLoading={saving}
        okText="绑定"
        destroyOnClose
      >
        <Form form={bindForm} layout="vertical">
          <Form.Item
            name="storeId"
            label="门店"
            rules={[{ required: true, message: '请选择门店' }]}
            extra={
              bindTarget?.suggestion
                ? `已预填名称建议（${bindTarget.suggestion.confidence === 'EXACT' ? '精确' : '模糊'}匹配），请确认后绑定`
                : undefined
            }
          >
            <Select
              showSearch
              placeholder="搜索门店名称"
              filterOption={false}
              searchValue={storeSearch}
              onSearch={(v) => {
                setStoreSearch(v);
                void loadStores(v);
              }}
              options={stores.map((s) => ({ value: s.id, label: s.name }))}
            />
          </Form.Item>
        </Form>
      </Modal>
    </PermissionGuard>
  );
}

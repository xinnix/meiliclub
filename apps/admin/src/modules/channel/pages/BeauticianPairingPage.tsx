import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  App as AntApp,
  Button,
  Card,
  Col,
  Empty,
  Form,
  Input,
  Modal,
  Row,
  Select,
  Space,
  Statistic,
  Table,
  Tabs,
  Tag,
  Typography,
} from 'antd';
import type { ColumnType } from 'antd/es/table';
import {
  PhoneOutlined,
  ReloadOutlined,
  SyncOutlined,
  ThunderboltOutlined,
  UserDeleteOutlined,
} from '@ant-design/icons';
import { MasterDataModeBanner, SourceTag, useIsEmbedded } from '../../../shared/components';
import { PermissionGuard } from '../../../shared/components/PermissionGuard';
import { useMasterDataModes } from '../../../shared/hooks/useMasterDataModes';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import { BeauticianHandoverModal } from '../components/BeauticianHandoverModal';

/**
 * 美容师配对指认（A-P3 / C1 能力 + C4 页面）：
 * StoreStaff ↔ Employee 按手机号自动配对；配不上的在这里手工指认/改配。
 * 手机号来源：企微通讯录同步（仅 2022-06-20 前创建的自建应用会返回手机号）或本页手工维护。
 * 报表口径与 channel.pairingReport 一致（已配对/未配对/原因分布）。
 */

type MatchType = 'AUTO_PERSON' | 'AUTO_WECOM_ID' | 'AUTO_PHONE' | 'AUTO_WECOM_LOGIN' | 'MANUAL';
type UnpairedReason =
  | 'NO_PHONE'
  | 'NO_EMPLOYEE_MATCH'
  | 'AMBIGUOUS_PHONE'
  | 'AMBIGUOUS_PERSON'
  | 'AMBIGUOUS_WECOM_ID'
  | 'EMPLOYEE_OCCUPIED'
  | 'MATCH_AVAILABLE';

interface PairingEmployee {
  id: string;
  name: string;
  wecomUserid: string;
  phone: string | null;
  title?: string | null;
  personExtId?: number | null;
}

interface PairedStaffItem {
  id: string;
  name: string;
  phone: string | null;
  storeId: string | null;
  storeName: string | null;
  employee: PairingEmployee;
  matchType: MatchType;
}

interface UnpairedStaffItem {
  id: string;
  name: string;
  phone: string | null;
  storeId: string | null;
  storeName: string | null;
  reason: UnpairedReason;
}

interface PairingList {
  staffTotal: number;
  pairedTotal: number;
  unpairedTotal: number;
  paired: PairedStaffItem[];
  unpaired: UnpairedStaffItem[];
}

interface PhoneSyncResult {
  total: number;
  updated: number;
  unchanged: number;
  missingPhone: number;
  failed: Array<{ employeeId: string; wecomUserid: string; reason: string }>;
}

const REASON_LABELS: Record<UnpairedReason, { label: string; color: string }> = {
  NO_PHONE: { label: '缺身份键', color: 'default' },
  NO_EMPLOYEE_MATCH: { label: '未命中企微成员', color: 'warning' },
  AMBIGUOUS_PHONE: { label: '同号多成员（歧义）', color: 'error' },
  AMBIGUOUS_PERSON: { label: '人员主档多成员（歧义）', color: 'error' },
  AMBIGUOUS_WECOM_ID: { label: '企微 ID 多成员（歧义）', color: 'error' },
  EMPLOYEE_OCCUPIED: { label: '已配对员工被占用', color: 'volcano' },
  MATCH_AVAILABLE: { label: '可自动配对（待执行）', color: 'processing' },
};

const MATCH_TYPE_LABELS: Record<MatchType, { label: string; color: string }> = {
  AUTO_PERSON: { label: '自动（人员主档）', color: 'purple' },
  AUTO_WECOM_ID: { label: '自动（企微 ID）', color: 'geekblue' },
  AUTO_PHONE: { label: '自动（手机号）', color: 'green' },
  AUTO_WECOM_LOGIN: { label: '企微登录', color: 'cyan' },
  MANUAL: { label: '手动指认', color: 'blue' },
};

export function BeauticianPairingPage() {
  const embedded = useIsEmbedded();
  const { message } = AntApp.useApp();
  const { modes } = useMasterDataModes();
  // 主数据托管（item 234）：手机号属主数据身份属性，ORG_PERSON/STORE_DEALER 任一 MONO 即禁手工改；
  // 配对指认（assignPairing/autoPair）与离职交接始终允许（本地运营）
  const phoneReadonly =
    modes.domains.ORG_PERSON === 'MONO' || modes.domains.STORE_DEALER === 'MONO';
  const bannerDomain =
    modes.domains.ORG_PERSON === 'MONO'
      ? 'ORG_PERSON'
      : modes.domains.STORE_DEALER === 'MONO'
        ? 'STORE_DEALER'
        : null;
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<PairingList | null>(null);
  const [employees, setEmployees] = useState<PairingEmployee[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [autoPairing, setAutoPairing] = useState(false);
  const [assignTarget, setAssignTarget] = useState<{
    id: string;
    name: string;
    employeeId?: string;
  } | null>(null);
  const [assigning, setAssigning] = useState(false);
  const [phoneTarget, setPhoneTarget] = useState<{
    employeeId?: string;
    label?: string;
    phone?: string | null;
  } | null>(null);
  const [savingPhone, setSavingPhone] = useState(false);
  const [assignForm] = Form.useForm();
  const [phoneForm] = Form.useForm();
  const [handoverOpen, setHandoverOpen] = useState(false);

  const employeeOptions = useMemo(
    () =>
      employees.map((e) => ({
        value: e.id,
        label: `${e.name}（${e.wecomUserid}）${e.phone ? ` · ${e.phone}` : ' · 无手机号'}`,
      })),
    [employees],
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const trpcClient = getTrpcClient();
      const [list, emps] = await Promise.all([
        trpcClient.channel.pairingList.query(),
        trpcClient.channel.pairingEmployees.query(),
      ]);
      setData(list as PairingList);
      setEmployees(emps as PairingEmployee[]);
    } catch (err) {
      message.error(err instanceof Error ? err.message : '配对数据加载失败');
    } finally {
      setLoading(false);
    }
  }, [message]);

  useEffect(() => {
    void load();
  }, [load]);

  const reasonCounts = useMemo(() => {
    const counts: Record<UnpairedReason, number> = {
      NO_PHONE: 0,
      NO_EMPLOYEE_MATCH: 0,
      AMBIGUOUS_PHONE: 0,
      AMBIGUOUS_PERSON: 0,
      AMBIGUOUS_WECOM_ID: 0,
      EMPLOYEE_OCCUPIED: 0,
      MATCH_AVAILABLE: 0,
    };
    for (const item of data?.unpaired ?? []) counts[item.reason]++;
    return counts;
  }, [data]);

  async function handleSyncPhones() {
    setSyncing(true);
    try {
      const result = (await getTrpcClient().channel.syncEmployeePhones.mutate(
        {},
      )) as PhoneSyncResult;
      await load();
      if (result.failed.length > 0 || result.missingPhone > 0) {
        Modal.warning({
          title: '手机号同步完成（有缺失/失败）',
          width: 560,
          content: (
            <Space direction="vertical" size={4}>
              <span>
                共 {result.total} 名在册员工：更新 {result.updated}，无变化 {result.unchanged}，
                企微未返回手机号 {result.missingPhone}，失败 {result.failed.length}。
              </span>
              {result.missingPhone > 0 && (
                <Typography.Text type="warning">
                  未返回手机号：2022-06-20 后新建的自建应用不会返回手机号（企微后台无对应开关），
                  也可能是成员未填或不在应用可见范围；请在本页「维护员工手机号」手工补全。
                </Typography.Text>
              )}
              {result.failed.slice(0, 5).map((f) => (
                <Typography.Text key={f.employeeId} type="danger">
                  {f.wecomUserid}：{f.reason}
                </Typography.Text>
              ))}
              {result.failed.length > 5 && (
                <Typography.Text type="secondary">
                  其余 {result.failed.length - 5} 条失败未列出。
                </Typography.Text>
              )}
            </Space>
          ),
        });
      } else {
        message.success(
          `手机号同步完成：共 ${result.total} 名，更新 ${result.updated}，无变化 ${result.unchanged}`,
        );
      }
    } catch (err) {
      Modal.error({
        title: '手机号同步失败',
        content: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSyncing(false);
    }
  }

  async function handleAutoPair() {
    setAutoPairing(true);
    try {
      const result = (await getTrpcClient().channel.autoPair.mutate({})) as {
        paired: number;
      };
      message.success(
        result.paired > 0
          ? `自动配对完成：本次新配对 ${result.paired} 人`
          : '自动配对完成：没有新的可配对美容师',
      );
      await load();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '自动配对失败');
    } finally {
      setAutoPairing(false);
    }
  }

  // Modal 首次打开时 Form 才挂载：值回填放到挂载后的 effect，避免 setFieldsValue 早于 Form 连接
  useEffect(() => {
    if (!assignTarget) return;
    assignForm.resetFields();
    if (assignTarget.employeeId) assignForm.setFieldsValue({ employeeId: assignTarget.employeeId });
  }, [assignTarget, assignForm]);

  useEffect(() => {
    if (!phoneTarget) return;
    phoneForm.resetFields();
    if (phoneTarget.employeeId) {
      phoneForm.setFieldsValue({
        employeeId: phoneTarget.employeeId,
        phone: phoneTarget.phone ?? '',
      });
    }
  }, [phoneTarget, phoneForm]);

  function openAssign(target: { id: string; name: string }, employeeId?: string) {
    setAssignTarget({ ...target, employeeId });
  }

  async function submitAssign() {
    if (!assignTarget) return;
    const values = await assignForm.validateFields();
    setAssigning(true);
    try {
      await getTrpcClient().channel.assignPairing.mutate({
        staffId: assignTarget.id,
        employeeId: values.employeeId,
      });
      message.success(`已配对：${assignTarget.name}`);
      setAssignTarget(null);
      await load();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '指认失败');
    } finally {
      setAssigning(false);
    }
  }

  function openPhone(target: { employeeId?: string; label?: string }) {
    const employee = target.employeeId
      ? employees.find((e) => e.id === target.employeeId)
      : undefined;
    setPhoneTarget({ ...target, phone: employee?.phone ?? null });
  }

  async function submitPhone() {
    const values = await phoneForm.validateFields();
    setSavingPhone(true);
    try {
      const trimmed = (values.phone ?? '').trim();
      await getTrpcClient().channel.updateEmployeePhone.mutate({
        employeeId: values.employeeId,
        phone: trimmed ? trimmed : null,
      });
      message.success('员工手机号已更新');
      setPhoneTarget(null);
      await load();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSavingPhone(false);
    }
  }

  const pairedColumns: ColumnType<PairedStaffItem>[] = [
    { title: '美容师', dataIndex: 'name', key: 'name', width: 140 },
    {
      title: '美容师手机号',
      dataIndex: 'phone',
      key: 'phone',
      width: 130,
      render: (v) => v ?? '-',
    },
    {
      title: '归属门店',
      key: 'store',
      width: 160,
      render: (_v, record) => record.storeName ?? '-',
    },
    {
      title: '企微成员',
      key: 'employee',
      width: 180,
      render: (_v, record) => (
        <Space direction="vertical" size={0}>
          <span>{record.employee.name}</span>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {record.employee.wecomUserid}
          </Typography.Text>
        </Space>
      ),
    },
    {
      title: '成员手机号',
      key: 'employeePhone',
      width: 130,
      render: (_v, record) => record.employee.phone ?? '-',
    },
    {
      title: '来源',
      key: 'source',
      width: 110,
      render: (_v, record) => (
        <SourceTag
          source={record.employee.personExtId != null ? 'mono' : 'local'}
          externalId={record.employee.personExtId ?? undefined}
        />
      ),
    },
    {
      title: '命中方式',
      dataIndex: 'matchType',
      key: 'matchType',
      width: 120,
      render: (v: MatchType) => (
        <Tag color={MATCH_TYPE_LABELS[v].color}>{MATCH_TYPE_LABELS[v].label}</Tag>
      ),
    },
    {
      title: '操作',
      key: 'actions',
      width: 170,
      render: (_v, record) => (
        <PermissionGuard permission="channel:update">
          <Space size={4}>
            <Button
              type="link"
              size="small"
              onClick={() => openAssign({ id: record.id, name: record.name }, record.employee.id)}
            >
              改配
            </Button>
            <Button
              type="link"
              size="small"
              disabled={phoneReadonly}
              onClick={() =>
                openPhone({
                  employeeId: record.employee.id,
                  label: `${record.employee.name}（${record.employee.wecomUserid}）`,
                })
              }
            >
              设手机号
            </Button>
          </Space>
        </PermissionGuard>
      ),
    },
  ];

  const unpairedColumns: ColumnType<UnpairedStaffItem>[] = [
    { title: '美容师', dataIndex: 'name', key: 'name', width: 140 },
    {
      title: '来源',
      key: 'source',
      width: 110,
      render: () => <SourceTag source="mono" />,
    },
    { title: '手机号', dataIndex: 'phone', key: 'phone', width: 140, render: (v) => v ?? '—' },
    {
      title: '归属门店',
      key: 'store',
      width: 160,
      render: (_v, record) => record.storeName ?? '-',
    },
    {
      title: '未配对原因',
      dataIndex: 'reason',
      key: 'reason',
      width: 170,
      render: (v: UnpairedReason) => (
        <Tag color={REASON_LABELS[v].color}>{REASON_LABELS[v].label}</Tag>
      ),
    },
    {
      title: '操作',
      key: 'actions',
      width: 110,
      render: (_v, record) => (
        <PermissionGuard permission="channel:update">
          <Button
            type="link"
            size="small"
            onClick={() => openAssign({ id: record.id, name: record.name })}
          >
            指认成员
          </Button>
        </PermissionGuard>
      ),
    },
  ];

  return (
    <Space direction="vertical" size="middle" style={{ width: '100%', padding: embedded ? 0 : 24 }}>
      {bannerDomain && <MasterDataModeBanner domain={bannerDomain} style={{ marginBottom: 0 }} />}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        {!embedded ? (
          <Typography.Title level={4} style={{ margin: 0 }}>
            美容师配对
          </Typography.Title>
        ) : (
          <span />
        )}
        <Space>
          <Button icon={<ReloadOutlined />} onClick={() => void load()} loading={loading}>
            刷新
          </Button>
          <PermissionGuard permission="channel:update">
            <Button
              icon={<PhoneOutlined />}
              loading={syncing}
              disabled={phoneReadonly}
              onClick={() => void handleSyncPhones()}
            >
              同步企微手机号
            </Button>
            <Button
              icon={<SyncOutlined />}
              loading={autoPairing}
              onClick={() => void handleAutoPair()}
            >
              跑自动配对
            </Button>
            <Button
              icon={<ThunderboltOutlined />}
              disabled={phoneReadonly}
              onClick={() => openPhone({})}
            >
              维护员工手机号
            </Button>
            <Button icon={<UserDeleteOutlined />} onClick={() => setHandoverOpen(true)}>
              离职交接
            </Button>
          </PermissionGuard>
        </Space>
      </div>

      <Row gutter={16}>
        <Col span={6}>
          <Card>
            <Statistic title="在册美容师" value={data?.staffTotal ?? 0} />
          </Card>
        </Col>
        <Col span={6}>
          <Card>
            <Statistic
              title="已配对"
              value={data?.pairedTotal ?? 0}
              valueStyle={{ color: '#3f8600' }}
            />
          </Card>
        </Col>
        <Col span={6}>
          <Card>
            <Statistic
              title="未配对"
              value={data?.unpairedTotal ?? 0}
              valueStyle={{ color: '#cf1322' }}
            />
          </Card>
        </Col>
        <Col span={6}>
          <Card>
            <Statistic title="缺身份键" value={reasonCounts.NO_PHONE} />
          </Card>
        </Col>
      </Row>

      <Alert
        type="info"
        showIcon
        message="配对优先级：人员主档 person_ext_id → 企微 userid → 手机号；员工企微登录后也会按企微 userid 自动配对。自动配对只处理唯一命中且员工未被占用；多命中/已占用不猜，请手工指认。"
        description={
          <span>
            未配对原因分布：缺身份键 {reasonCounts.NO_PHONE} · 未命中企微成员{' '}
            {reasonCounts.NO_EMPLOYEE_MATCH} · 同号多成员 {reasonCounts.AMBIGUOUS_PHONE} ·
            人员主档多成员 {reasonCounts.AMBIGUOUS_PERSON} · 企微 ID 多成员{' '}
            {reasonCounts.AMBIGUOUS_WECOM_ID} · 已配对员工被占用 {reasonCounts.EMPLOYEE_OCCUPIED} ·
            可自动配对 {reasonCounts.MATCH_AVAILABLE}
          </span>
        }
      />

      <Card>
        <Tabs
          items={[
            {
              key: 'paired',
              label: `已配对（${data?.pairedTotal ?? 0}）`,
              children: (
                <Table<PairedStaffItem>
                  rowKey="id"
                  size="small"
                  loading={loading}
                  dataSource={data?.paired ?? []}
                  columns={pairedColumns}
                  pagination={{ pageSize: 20, hideOnSinglePage: true }}
                  locale={{ emptyText: <Empty description="暂无已配对美容师" /> }}
                />
              ),
            },
            {
              key: 'unpaired',
              label: `未配对（${data?.unpairedTotal ?? 0}）`,
              children: (
                <Table<UnpairedStaffItem>
                  rowKey="id"
                  size="small"
                  loading={loading}
                  dataSource={data?.unpaired ?? []}
                  columns={unpairedColumns}
                  pagination={{ pageSize: 20, hideOnSinglePage: true }}
                  locale={{ emptyText: <Empty description="全部美容师均已配对" /> }}
                />
              ),
            },
          ]}
        />
      </Card>

      <Modal
        title={`手工指认企微成员${assignTarget ? `：${assignTarget.name}` : ''}`}
        open={!!assignTarget}
        onCancel={() => setAssignTarget(null)}
        onOk={() => void submitAssign()}
        confirmLoading={assigning}
        destroyOnClose
        okText="保存配对"
      >
        <Form form={assignForm} layout="vertical">
          <Form.Item
            name="employeeId"
            label="企微成员"
            rules={[{ required: true, message: '请选择企微成员' }]}
            tooltip="选择该美容师对应的企微通讯录成员；改配会覆盖原配对"
          >
            <Select
              showSearch
              placeholder="搜索姓名 / userid / 手机号"
              options={employeeOptions}
              filterOption={(input, option) =>
                (option?.label ?? '').toString().toLowerCase().includes(input.toLowerCase())
              }
            />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title="维护员工手机号"
        open={!!phoneTarget}
        onCancel={() => setPhoneTarget(null)}
        onOk={() => void submitPhone()}
        confirmLoading={savingPhone}
        destroyOnClose
        okText="保存"
      >
        <Typography.Paragraph type="secondary">
          手机号是美容师自动配对的钥匙；留空保存 = 清空。企微读取成员接口仅对 2022-06-20
          前创建的自建应用返回手机号，同步拿不到时请在此手工维护。
        </Typography.Paragraph>
        <Form form={phoneForm} layout="vertical">
          <Form.Item
            name="employeeId"
            label="企微成员"
            rules={[{ required: true, message: '请选择企微成员' }]}
          >
            <Select
              showSearch
              disabled={!!phoneTarget?.employeeId}
              placeholder="搜索姓名 / userid"
              options={employeeOptions}
              filterOption={(input, option) =>
                (option?.label ?? '').toString().toLowerCase().includes(input.toLowerCase())
              }
            />
          </Form.Item>
          <Form.Item name="phone" label="手机号">
            <Input placeholder="如 13800138000；留空清空" allowClear />
          </Form.Item>
        </Form>
      </Modal>

      <BeauticianHandoverModal
        open={handoverOpen}
        onClose={() => setHandoverOpen(false)}
        onDone={() => void load()}
      />
    </Space>
  );
}

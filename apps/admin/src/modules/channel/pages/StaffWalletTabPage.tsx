import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Descriptions,
  Drawer,
  Input,
  Segmented,
  Select,
  Space,
  Switch,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { CheckCircleOutlined, ExclamationCircleOutlined, WalletOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import { ADMIN_BRAND_COLORS } from '../../../shared/theme/adminTheme';

interface StaffAccountRow {
  id: string;
  staffUserId: number;
  staffExtId: number;
  adminExtId: number;
  name: string;
  brandId: number;
  brandName: string;
  dealerId: number;
  dealerName: string;
  isStore: boolean;
  scope: string;
  roles: string[];
  identities: Array<{ type: string; extId: number }>;
  wecomUserid: string | null;
  wecomBound: boolean;
  isActive: boolean;
  lastSeenAt: string;
}

interface StaffAccountResponse {
  items: StaffAccountRow[];
  total: number;
  page: number;
  pageSize: number;
  summary: {
    totalCount: number;
    activeCount: number;
    wecomBoundCount: number;
    wecomUnboundActiveCount: number;
  };
}

interface StaffPointsAccountRow {
  id: string;
  identityType: string;
  identityExtId: number;
  brandId: number;
  name: string;
  balance: number;
  totalEarned: number;
  totalRevoked: number;
  totalRedeemed: number;
  totalDeducted: number;
  ledgerCount: number;
  updatedAt: string;
}

interface StaffPointsAccountsResponse {
  items: StaffPointsAccountRow[];
  total: number;
  page: number;
  pageSize: number;
}

interface StaffPointsLedgerRow {
  id: string;
  accountId: string;
  type: 'EARN' | 'REVOKE' | 'IMPORT' | 'REDEEM';
  amount: number;
  balanceAfter: number;
  credentialId: string | null;
  sourceType: string | null;
  sourceId: string | null;
  createdAt: string;
}

interface StaffPointsLedgersResponse {
  account: StaffPointsAccountRow;
  items: StaffPointsLedgerRow[];
  total: number;
  page: number;
  pageSize: number;
}

const SCOPE_META: Record<string, { label: string; color: string }> = {
  HQ: { label: '总部 (HQ)', color: 'purple' },
  DEALER: { label: '经销商 (DEALER)', color: 'blue' },
  STORE: { label: '门店 (STORE)', color: 'cyan' },
  SELF: { label: '个人 (SELF)', color: 'default' },
};

const IDENTITY_META: Record<string, { label: string; color: string }> = {
  expert: { label: '美容师', color: 'purple' },
  guide: { label: '美导', color: 'blue' },
};

const LEDGER_TYPE_META: Record<string, { label: string; color: string }> = {
  EARN: { label: '销售入账', color: 'green' },
  REVOKE: { label: '退货扣回', color: 'red' },
  IMPORT: { label: '存量导入', color: 'blue' },
  REDEEM: { label: '商城兑换', color: 'orange' },
};

const SOURCE_TYPE_LABELS: Record<string, string> = {
  CLAIM: '直领到账',
  VERIFY: '券核销',
  ACTIVATE: '挂起激活',
  RETURN: '退货回收',
};

function StaffAccountsView() {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [keywordInput, setKeywordInput] = useState('');
  const [keyword, setKeyword] = useState('');
  const [scope, setScope] = useState<string | undefined>();
  const [wecomBound, setWecomBound] = useState<'BOUND' | 'UNBOUND' | undefined>();
  const [isActive, setIsActive] = useState<boolean | undefined>();

  const query = useQuery<StaffAccountResponse>({
    queryKey: ['staff-accounts', page, pageSize, keyword, scope, wecomBound, isActive],
    queryFn: () =>
      getTrpcClient().employee.staffAccounts.query({
        page,
        pageSize,
        ...(keyword ? { keyword } : {}),
        ...(scope ? { scope } : {}),
        ...(wecomBound ? { wecomBound } : {}),
        ...(isActive !== undefined ? { isActive } : {}),
      }),
  });

  const summary = query.data?.summary;

  const columns: ColumnsType<StaffAccountRow> = [
    {
      title: '员工 / 外部 ID',
      key: 'name',
      width: 170,
      render: (_, row) => (
        <div>
          <div style={{ fontWeight: 500 }}>{row.name}</div>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            staffUserId: {row.staffUserId}
          </Typography.Text>
        </div>
      ),
    },
    {
      title: '角色与身份',
      key: 'roles',
      width: 190,
      render: (_, row) => (
        <Space size={4} wrap>
          {row.roles.length > 0 ? (
            row.roles.map((r) => (
              <Tag key={r} style={{ marginInlineEnd: 0 }}>
                {r}
              </Tag>
            ))
          ) : (
            <Typography.Text type="secondary">—</Typography.Text>
          )}
          {row.identities.map((id) => (
            <Tag
              key={`${id.type}_${id.extId}`}
              color={IDENTITY_META[id.type]?.color ?? 'default'}
              style={{ marginInlineEnd: 0 }}
            >
              {IDENTITY_META[id.type]?.label ?? id.type}#{id.extId}
            </Tag>
          ))}
        </Space>
      ),
    },
    {
      title: '数据范围',
      dataIndex: 'scope',
      key: 'scope',
      width: 140,
      render: (val: string) => {
        const meta = SCOPE_META[val] ?? { label: val, color: 'default' };
        return <Tag color={meta.color}>{meta.label}</Tag>;
      },
    },
    {
      title: '关联门店 / 经销商',
      key: 'org',
      width: 210,
      render: (_, row) => (
        <div>
          <Space size={4}>
            <Tag color={row.isStore ? 'cyan' : 'geekblue'}>{row.isStore ? '门店' : '经销商'}</Tag>
            <span>{row.dealerName}</span>
          </Space>
          <div style={{ fontSize: 12, color: '#8c8c8c' }}>
            {row.brandName} · 外部 ID: {row.dealerId}
          </div>
        </div>
      ),
    },
    {
      title: '企微通知绑定',
      key: 'wecomBound',
      width: 210,
      render: (_, row) =>
        row.wecomBound ? (
          <div>
            <Tag icon={<CheckCircleOutlined />} color="success">
              已绑企微
            </Tag>
            <div style={{ fontSize: 12, color: '#8c8c8c' }}>{row.wecomUserid}</div>
          </div>
        ) : (
          <Tooltip title="员工端会话尚未回填 qywxUserId，无法接收企微推送通知（如分账通知、日报提醒）。请让该员工从企微工作台重新打开员工端完成自动回填。">
            <Tag icon={<ExclamationCircleOutlined />} color="warning">
              未绑企微 · 无法收通知
            </Tag>
          </Tooltip>
        ),
    },
    {
      title: '账号状态',
      dataIndex: 'isActive',
      key: 'isActive',
      width: 90,
      render: (active: boolean) =>
        active ? <Tag color="success">启用</Tag> : <Tag color="default">停用</Tag>,
    },
    {
      title: '最近活跃',
      dataIndex: 'lastSeenAt',
      key: 'lastSeenAt',
      width: 155,
      render: (val: string) => dayjs(val).format('YYYY-MM-DD HH:mm'),
    },
  ];

  return (
    <Space direction="vertical" size={12} style={{ width: '100%' }}>
      <Alert
        type={summary && summary.wecomUnboundActiveCount > 0 ? 'warning' : 'info'}
        showIcon
        message={
          summary
            ? `共 ${summary.totalCount} 个员工端账号（启用 ${summary.activeCount} / 已绑企微 ${summary.wecomBoundCount} / 启用但未绑企微 ${summary.wecomUnboundActiveCount}）`
            : '员工端账号排障视图（数据源自员工端换票落库，手机号按隐私规范不展示）'
        }
        description="若某店长/经销商收不到分账或跟进通知，请优先检查其「企微通知绑定」状态；若看不到对应门店数据，请核对「数据范围」与「关联门店/经销商外部 ID」。"
      />

      <Space wrap>
        <Input.Search
          allowClear
          placeholder="搜姓名 / 企微 userid / 组织 / staffUserId"
          style={{ width: 270 }}
          value={keywordInput}
          onChange={(e) => {
            setKeywordInput(e.target.value);
            if (!e.target.value) {
              setKeyword('');
              setPage(1);
            }
          }}
          onSearch={(v) => {
            setKeyword(v.trim());
            setPage(1);
          }}
        />
        <Select
          allowClear
          placeholder="数据范围"
          style={{ width: 145 }}
          value={scope}
          options={Object.entries(SCOPE_META).map(([value, m]) => ({ value, label: m.label }))}
          onChange={(v) => {
            setScope(v);
            setPage(1);
          }}
        />
        <Select
          allowClear
          placeholder="企微绑定状态"
          style={{ width: 150 }}
          value={wecomBound}
          options={[
            { label: '已绑企微', value: 'BOUND' },
            { label: '未绑企微（异常）', value: 'UNBOUND' },
          ]}
          onChange={(v) => {
            setWecomBound(v);
            setPage(1);
          }}
        />
        <Select
          allowClear
          placeholder="启停状态"
          style={{ width: 115 }}
          value={isActive}
          options={[
            { label: '启用中', value: true },
            { label: '已停用', value: false },
          ]}
          onChange={(v) => {
            setIsActive(v);
            setPage(1);
          }}
        />
      </Space>

      {query.isError && (
        <Alert
          type="error"
          showIcon
          message="加载员工端账号失败"
          description={query.error instanceof Error ? query.error.message : '请稍后重试'}
        />
      )}

      <Table<StaffAccountRow>
        rowKey="id"
        loading={query.isLoading}
        columns={columns}
        dataSource={query.data?.items ?? []}
        scroll={{ x: 1120 }}
        pagination={{
          current: page,
          pageSize,
          total: query.data?.total ?? 0,
          showSizeChanger: true,
          showTotal: (t) => `共 ${t} 个账号`,
          onChange: (p, ps) => {
            setPage(p);
            if (ps !== pageSize) {
              setPageSize(ps);
              setPage(1);
            }
          },
        }}
      />
    </Space>
  );
}

function BeauticianPointsWalletView() {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [keywordInput, setKeywordInput] = useState('');
  const [keyword, setKeyword] = useState('');
  const [identityType, setIdentityType] = useState<'expert' | 'guide' | undefined>();
  const [negativeOnly, setNegativeOnly] = useState(false);

  const [activeAccount, setActiveAccount] = useState<StaffPointsAccountRow | null>(null);
  const [ledgerPage, setLedgerPage] = useState(1);
  const [ledgerType, setLedgerType] = useState<string | undefined>();

  const accountsQuery = useQuery<StaffPointsAccountsResponse>({
    queryKey: ['staff-points-accounts', page, pageSize, keyword, identityType, negativeOnly],
    queryFn: () =>
      getTrpcClient().employee.staffPointsAccounts.query({
        page,
        pageSize,
        ...(keyword ? { keyword } : {}),
        ...(identityType ? { identityType } : {}),
        ...(negativeOnly ? { negativeOnly: true } : {}),
      }),
  });

  const ledgersQuery = useQuery<StaffPointsLedgersResponse>({
    queryKey: ['staff-points-ledgers', activeAccount?.id, ledgerPage, ledgerType],
    enabled: Boolean(activeAccount?.id),
    queryFn: () =>
      getTrpcClient().employee.staffPointsLedgers.query({
        accountId: activeAccount!.id,
        page: ledgerPage,
        pageSize: 20,
        ...(ledgerType ? { type: ledgerType } : {}),
      }),
  });

  const openDrawer = (record: StaffPointsAccountRow) => {
    setActiveAccount(record);
    setLedgerPage(1);
    setLedgerType(undefined);
  };

  const columns: ColumnsType<StaffPointsAccountRow> = [
    {
      title: '员工信息',
      key: 'name',
      width: 210,
      render: (_, row) => {
        const meta = IDENTITY_META[row.identityType] ?? {
          label: row.identityType,
          color: 'default',
        };
        return (
          <Space size={6}>
            <Tag color={meta.color}>{meta.label}</Tag>
            <div>
              <div style={{ fontWeight: 500 }}>{row.name || `未命名#${row.identityExtId}`}</div>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                外部身份 ID: {row.identityExtId} · 品牌 {row.brandId}
              </Typography.Text>
            </div>
          </Space>
        );
      },
    },
    {
      title: '当前可用积分',
      dataIndex: 'balance',
      key: 'balance',
      width: 140,
      render: (val: number) => (
        <Typography.Text strong style={{ color: val < 0 ? '#cf1322' : ADMIN_BRAND_COLORS.primary }}>
          {val} 分{val < 0 ? '（欠扣）' : ''}
        </Typography.Text>
      ),
    },
    {
      title: '累计获得积分',
      dataIndex: 'totalEarned',
      key: 'totalEarned',
      width: 130,
      render: (val: number) => <span>+{val} 分</span>,
    },
    {
      title: '累计消费 / 扣回',
      key: 'deducted',
      width: 190,
      render: (_, row) => (
        <Space size={4} wrap>
          <Tag color="orange">兑换 {row.totalRedeemed}</Tag>
          <Tag color={row.totalRevoked > 0 ? 'red' : 'default'}>扣回 {row.totalRevoked}</Tag>
        </Space>
      ),
    },
    {
      title: '流水笔数',
      dataIndex: 'ledgerCount',
      key: 'ledgerCount',
      width: 95,
      render: (val: number) => `${val} 笔`,
    },
    {
      title: '最近变动',
      dataIndex: 'updatedAt',
      key: 'updatedAt',
      width: 155,
      render: (val: string) => dayjs(val).format('YYYY-MM-DD HH:mm'),
    },
    {
      title: '操作',
      key: 'actions',
      fixed: 'right',
      width: 110,
      render: (_, row) => (
        <Button type="link" size="small" onClick={() => openDrawer(row)}>
          查看流水
        </Button>
      ),
    },
  ];

  const ledgerColumns: ColumnsType<StaffPointsLedgerRow> = [
    {
      title: '时间',
      dataIndex: 'createdAt',
      key: 'createdAt',
      width: 155,
      render: (val: string) => dayjs(val).format('YYYY-MM-DD HH:mm'),
    },
    {
      title: '类型',
      dataIndex: 'type',
      key: 'type',
      width: 95,
      render: (val: string) => {
        const meta = LEDGER_TYPE_META[val] ?? { label: val, color: 'default' };
        return <Tag color={meta.color}>{meta.label}</Tag>;
      },
    },
    {
      title: '积分变动',
      dataIndex: 'amount',
      key: 'amount',
      width: 100,
      render: (val: number) => (
        <Typography.Text strong style={{ color: val >= 0 ? '#389e0d' : '#cf1322' }}>
          {val >= 0 ? `+${val}` : val}
        </Typography.Text>
      ),
    },
    {
      title: '变动后余额',
      dataIndex: 'balanceAfter',
      key: 'balanceAfter',
      width: 100,
      render: (val: number) => (
        <Typography.Text type={val < 0 ? 'danger' : undefined}>{val}</Typography.Text>
      ),
    },
    {
      title: '来源与凭证',
      key: 'source',
      render: (_, row) => (
        <div style={{ fontSize: 12 }}>
          <div>
            {row.sourceType ? (SOURCE_TYPE_LABELS[row.sourceType] ?? row.sourceType) : '系统/商城'}
            {row.sourceId ? ` · 单据 ${row.sourceId}` : ''}
          </div>
          {row.credentialId && (
            <Typography.Text type="secondary" style={{ fontSize: 11 }}>
              凭证: {row.credentialId}
            </Typography.Text>
          )}
        </div>
      ),
    },
  ];

  return (
    <Space direction="vertical" size={12} style={{ width: '100%' }}>
      <Space wrap>
        <Input.Search
          allowClear
          placeholder="搜员工姓名 / 外部身份 ID"
          style={{ width: 230 }}
          value={keywordInput}
          onChange={(e) => {
            setKeywordInput(e.target.value);
            if (!e.target.value) {
              setKeyword('');
              setPage(1);
            }
          }}
          onSearch={(v) => {
            setKeyword(v.trim());
            setPage(1);
          }}
        />
        <Select
          allowClear
          placeholder="身份类型"
          style={{ width: 120 }}
          value={identityType}
          options={[
            { label: '美容师', value: 'expert' },
            { label: '美导', value: 'guide' },
          ]}
          onChange={(v) => {
            setIdentityType(v);
            setPage(1);
          }}
        />
        <Space size={6}>
          <Switch
            size="small"
            checked={negativeOnly}
            onChange={(checked) => {
              setNegativeOnly(checked);
              setPage(1);
            }}
          />
          <Typography.Text style={{ fontSize: 13 }}>仅看负余额（退货扣回）</Typography.Text>
        </Space>
      </Space>

      {accountsQuery.isError && (
        <Alert
          type="error"
          showIcon
          message="加载美容师积分钱包失败"
          description={
            accountsQuery.error instanceof Error ? accountsQuery.error.message : '请稍后重试'
          }
        />
      )}

      <Table<StaffPointsAccountRow>
        rowKey="id"
        loading={accountsQuery.isLoading}
        columns={columns}
        dataSource={accountsQuery.data?.items ?? []}
        scroll={{ x: 1020 }}
        pagination={{
          current: page,
          pageSize,
          total: accountsQuery.data?.total ?? 0,
          showSizeChanger: true,
          showTotal: (t) => `共 ${t} 个积分钱包`,
          onChange: (p, ps) => {
            setPage(p);
            if (ps !== pageSize) {
              setPageSize(ps);
              setPage(1);
            }
          },
        }}
      />

      <Drawer
        title={
          <Space>
            <WalletOutlined />
            <span>
              {activeAccount
                ? `${activeAccount.name || `#${activeAccount.identityExtId}`} · 积分流水明细`
                : '积分流水明细'}
            </span>
          </Space>
        }
        placement="right"
        width={720}
        open={Boolean(activeAccount)}
        onClose={() => setActiveAccount(null)}
        destroyOnClose
      >
        {activeAccount && (
          <Space direction="vertical" size={16} style={{ width: '100%' }}>
            <Descriptions size="small" column={3} bordered>
              <Descriptions.Item label="员工姓名">
                {activeAccount.name || `未命名#${activeAccount.identityExtId}`}
              </Descriptions.Item>
              <Descriptions.Item label="当前余额">
                <Typography.Text
                  strong
                  style={{
                    color: activeAccount.balance < 0 ? '#cf1322' : ADMIN_BRAND_COLORS.primary,
                  }}
                >
                  {activeAccount.balance} 分
                </Typography.Text>
              </Descriptions.Item>
              <Descriptions.Item label="累计入账">
                +{activeAccount.totalEarned} 分
              </Descriptions.Item>
              <Descriptions.Item label="累计兑换">
                {activeAccount.totalRedeemed} 分
              </Descriptions.Item>
              <Descriptions.Item label="累计退货扣回">
                {activeAccount.totalRevoked} 分
              </Descriptions.Item>
              <Descriptions.Item label="外部身份 ID">
                {activeAccount.identityType}#{activeAccount.identityExtId}
              </Descriptions.Item>
            </Descriptions>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <Select
                allowClear
                placeholder="按流水类型筛选"
                style={{ width: 160 }}
                value={ledgerType}
                options={Object.entries(LEDGER_TYPE_META).map(([value, m]) => ({
                  value,
                  label: m.label,
                }))}
                onChange={(v) => {
                  setLedgerType(v);
                  setLedgerPage(1);
                }}
              />
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                销售积分事实源由一物一码事件按凭证幂等入账
              </Typography.Text>
            </div>

            <Table<StaffPointsLedgerRow>
              rowKey="id"
              size="small"
              loading={ledgersQuery.isLoading}
              columns={ledgerColumns}
              dataSource={ledgersQuery.data?.items ?? []}
              pagination={{
                current: ledgerPage,
                pageSize: 20,
                total: ledgersQuery.data?.total ?? 0,
                showSizeChanger: false,
                showTotal: (t) => `共 ${t} 条流水`,
                onChange: setLedgerPage,
              }}
            />
          </Space>
        )}
      </Drawer>
    </Space>
  );
}

/**
 * 渠道组织与人员 第 5 Tab：员工端与积分钱包（?tab=staff-wallet，Phase 3 盲区 2）。
 */
export function StaffWalletTabPage() {
  const [subView, setSubView] = useState<'accounts' | 'wallet'>('accounts');

  return (
    <Space direction="vertical" size={14} style={{ width: '100%' }}>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 8,
        }}
      >
        <Segmented
          value={subView}
          onChange={(v) => setSubView(v as 'accounts' | 'wallet')}
          options={[
            { label: '员工端账号状态', value: 'accounts' },
            { label: '美容师积分钱包', value: 'wallet' },
          ]}
        />
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          只读排障视图：员工端账号与美容师销售积分均由业务链路自动写入
        </Typography.Text>
      </div>

      {subView === 'accounts' ? <StaffAccountsView /> : <BeauticianPointsWalletView />}
    </Space>
  );
}

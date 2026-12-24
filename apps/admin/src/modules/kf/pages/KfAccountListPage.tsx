import { useState, useEffect, useCallback } from 'react';
import {
  Card,
  Table,
  Avatar,
  Tag,
  Switch,
  Space,
  Button,
  Modal,
  Select,
  QRCode,
  Typography,
  App,
  Empty,
} from 'antd';
import { ReloadOutlined } from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';
import { PageHeader, useIsEmbedded } from '../../../shared/components';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import type { LooseValue } from '../../../types/api';

interface KfServicer {
  userid: string;
  status: number; // 0=接待中 1=停止接待（企微 servicer_list 语义）
  name: string;
}

interface KfAccount {
  open_kfid: string;
  name: string;
  avatar?: string;
  inUse: boolean; // 本地在用推断：有同步游标或有会话记录，或为平台参数默认客服账号
  servicers: KfServicer[];
}

interface EmployeeOption {
  label: string;
  value: string;
}

export const KfAccountListPage = ({ embedded: embeddedProp }: { embedded?: boolean } = {}) => {
  const embeddedCtx = useIsEmbedded();
  const embedded = embeddedProp ?? embeddedCtx;
  const { message, modal } = App.useApp();
  const [accounts, setAccounts] = useState<KfAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAll, setShowAll] = useState(false);
  // 添加接待人员弹层（员工列表在打开时按账号拉取，排除已有接待人员）
  const [addTarget, setAddTarget] = useState<KfAccount | null>(null);
  const [employeeOptions, setEmployeeOptions] = useState<EmployeeOption[]>([]);
  const [selectedUserids, setSelectedUserids] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  // 客服二维码弹层：链接须经 kf/add_contact_way 向企微换取（open_kfid 手拼的 kfid URL 无效）
  const [qrTarget, setQrTarget] = useState<KfAccount | null>(null);
  const [qrState, setQrState] = useState<{ url: string; error: string }>({ url: '', error: '' });

  const openQrModal = async (account: KfAccount) => {
    setQrTarget(account);
    setQrState({ url: '', error: '' });
    try {
      const trpc = getTrpcClient() as LooseValue;
      const res = await trpc.wechatKf.account.getContactWay.query({ openKfid: account.open_kfid });
      if (res?.url) {
        setQrState({ url: res.url, error: '' });
      } else {
        setQrState({ url: '', error: '未获取到客服链接' });
      }
    } catch (e) {
      setQrState({ url: '', error: '获取客服链接失败: ' + (e?.message || '未知错误') });
    }
  };

  const fetchAccounts = useCallback(async () => {
    setLoading(true);
    try {
      const trpc = getTrpcClient() as LooseValue;
      const result = await trpc.wechatKf.account.getKfAccountOverview.query();
      setAccounts(result?.account_list || []);
    } catch (e) {
      message.error('加载客服账号失败: ' + (e?.message || '未知错误'));
    } finally {
      setLoading(false);
    }
  }, [message]);

  useEffect(() => {
    fetchAccounts();
  }, [fetchAccounts]);

  /** 移除接待人员（企微 kf/servicer/del；托管账号唯一调整通道） */
  const confirmRemove = (account: KfAccount, servicer: KfServicer) => {
    modal.confirm({
      title: '移除接待人员',
      content: `确定将「${servicer.name}」从「${account.name}」的接待人员中移除？`,
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          const trpc = getTrpcClient() as LooseValue;
          const res = await trpc.wechatKf.account.removeServicers.mutate({
            openKfid: account.open_kfid,
            userids: [servicer.userid],
          });
          if (res?.ok) {
            message.success(`已移除 ${servicer.name}`);
          } else {
            message.warning(`移除失败: ${res?.failed?.[0]?.errmsg || '未知错误'}`);
          }
          fetchAccounts();
        } catch (e) {
          message.error('移除失败: ' + (e?.message || '未知错误'));
        }
      },
    });
  };

  /** 添加接待人员弹层：拉取启用员工（有企微 userid），排除该账号已有接待人员 */
  const openAddModal = async (account: KfAccount) => {
    setAddTarget(account);
    setSelectedUserids([]);
    setEmployeeOptions([]);
    try {
      const trpc = getTrpcClient() as LooseValue;
      const res = await trpc.employee.getMany.query({
        page: 1,
        limit: 100,
        where: { isActive: true },
      });
      const existing = new Set(account.servicers.map((s) => s.userid));
      setEmployeeOptions(
        (res?.items || [])
          .filter((emp: LooseValue) => emp?.wecomUserid && !existing.has(emp.wecomUserid))
          .map((emp: LooseValue) => ({
            label: `${emp.name}（${emp.wecomUserid}）`,
            value: emp.wecomUserid,
          })),
      );
    } catch (e) {
      message.error('加载员工列表失败: ' + (e?.message || '未知错误'));
    }
  };

  const submitAdd = async () => {
    if (!addTarget || selectedUserids.length === 0) return;
    setSubmitting(true);
    try {
      const trpc = getTrpcClient() as LooseValue;
      const res = await trpc.wechatKf.account.addServicers.mutate({
        openKfid: addTarget.open_kfid,
        userids: selectedUserids,
      });
      if (res?.ok) {
        message.success('接待人员已添加');
        setAddTarget(null);
      } else {
        const names = (res?.failed || []).map((f: LooseValue) => f?.userid).join('、');
        message.warning(`部分添加失败: ${names}（${res?.failed?.[0]?.errmsg || '未知错误'}）`);
      }
      fetchAccounts();
    } catch (e) {
      message.error('添加失败: ' + (e?.message || '未知错误'));
    } finally {
      setSubmitting(false);
    }
  };

  const visibleAccounts = showAll ? accounts : accounts.filter((a) => a.inUse);
  const inUseCount = accounts.filter((a) => a.inUse).length;

  const columns: ColumnsType<KfAccount> = [
    {
      title: '账号',
      dataIndex: 'name',
      width: 220,
      render: (name: string, record) => (
        <Space>
          <Avatar src={record.avatar} size="small" />
          {name}
        </Space>
      ),
    },
    {
      title: 'KF ID',
      dataIndex: 'open_kfid',
      width: 220,
    },
    {
      title: '接入状态',
      dataIndex: 'inUse',
      width: 100,
      render: (inUse: boolean) => (inUse ? <Tag color="green">在用</Tag> : <Tag>未接入</Tag>),
    },
    {
      title: '接待人员',
      dataIndex: 'servicers',
      render: (servicers: KfServicer[], record) => (
        <Space wrap size={4}>
          {servicers.length === 0
            ? '—'
            : servicers.map((s) => (
                <Tag
                  key={s.userid}
                  color={s.status === 0 ? 'green' : 'default'}
                  closable
                  onClose={(e) => {
                    e.preventDefault(); // 阻止 Tag 自带移除，走企微 API + 确认弹窗
                    confirmRemove(record, s);
                  }}
                >
                  {s.name}
                  {s.status === 0 ? '' : '（已停止接待）'}
                </Tag>
              ))}
        </Space>
      ),
    },
    {
      title: '操作',
      width: 210,
      render: (_, record) => (
        <Space>
          <Button size="small" onClick={() => openQrModal(record)}>
            二维码
          </Button>
          <Button size="small" onClick={() => openAddModal(record)}>
            添加接待人员
          </Button>
        </Space>
      ),
    },
  ];

  const toolbar = (
    <Space wrap style={{ marginBottom: 16 }}>
      <Typography.Text type="secondary">
        共 {accounts.length} 个账号，{inUseCount} 个在用
      </Typography.Text>
      <Switch checked={showAll} onChange={setShowAll} />
      <Typography.Text type="secondary">显示企微全部账号</Typography.Text>
      {showAll && (
        <Button size="small" icon={<ReloadOutlined />} onClick={() => setShowAll(false)}>
          重置
        </Button>
      )}
    </Space>
  );

  const tableEl = (
    <Table
      columns={columns}
      rowKey="open_kfid"
      dataSource={visibleAccounts}
      loading={loading}
      pagination={{ pageSize: 20, hideOnSinglePage: true, showTotal: (t) => `共 ${t} 条` }}
      locale={{
        emptyText: (
          <Empty
            description={
              showAll
                ? '企微名下暂无微信客服账号'
                : '暂无在用账号，可打开「显示企微全部账号」查看企微名下所有客服账号'
            }
          />
        ),
      }}
    />
  );

  return (
    <div>
      {embedded ? (
        <>
          {toolbar}
          {tableEl}
        </>
      ) : (
        <>
          <PageHeader
            title="客服账号"
            subtitle="查看企微客服账号接入状态、维护人工接待人员及获取官方客服二维码"
            extra={
              <Button
                icon={<ReloadOutlined />}
                onClick={() => void fetchAccounts()}
                loading={loading}
              >
                刷新
              </Button>
            }
          />
          <Card variant="borderless" style={{ boxShadow: '0 1px 2px rgba(26, 22, 40, 0.04)' }}>
            {toolbar}
            {tableEl}
          </Card>
        </>
      )}
      <Modal
        title={`添加接待人员${addTarget ? ` — ${addTarget.name}` : ''}`}
        open={addTarget !== null}
        confirmLoading={submitting}
        okButtonProps={{ disabled: selectedUserids.length === 0 }}
        onOk={submitAdd}
        onCancel={() => setAddTarget(null)}
        cancelText="取消"
        okText="添加"
      >
        <p style={{ color: '#999', marginTop: 0 }}>
          从启用的员工中选择（须在企微应用可见范围内）；托管账号仅能在此调整接待人员
        </p>
        <Select
          mode="multiple"
          style={{ width: '100%' }}
          placeholder={employeeOptions.length === 0 ? '暂无可选员工' : '选择员工'}
          options={employeeOptions}
          value={selectedUserids}
          onChange={setSelectedUserids}
        />
      </Modal>
      <Modal
        title={`客服二维码${qrTarget ? ` — ${qrTarget.name}` : ''}`}
        open={qrTarget !== null}
        footer={null}
        onCancel={() => setQrTarget(null)}
      >
        <Space direction="vertical" align="center" style={{ width: '100%' }}>
          {qrState.url ? (
            <>
              <QRCode value={qrState.url} size={220} />
              <Typography.Text copyable type="secondary" style={{ fontSize: 12 }}>
                {qrState.url}
              </Typography.Text>
            </>
          ) : (
            <div style={{ padding: '32px 24px', color: qrState.error ? '#ff4d4f' : '#999' }}>
              {qrState.error || '获取客服链接中…'}
            </div>
          )}
          <span style={{ color: '#999', fontSize: 12 }}>客户扫码或打开链接直达该客服会话</span>
        </Space>
      </Modal>
    </div>
  );
};

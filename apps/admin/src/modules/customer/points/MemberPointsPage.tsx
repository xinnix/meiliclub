import { useMemo, useState } from 'react';
import { Button, Descriptions, Form, Input, InputNumber, message, Modal, Select, Tag } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { useInvalidate } from '@refinedev/core';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import { PlusOutlined } from '@ant-design/icons';
import type { LooseValue } from '../../../types/api';

const reasonCodeLabels: Record<string, { text: string; color: string }> = {
  REGISTER_WELCOME: { text: '注册欢迎', color: 'blue' },
  ORDER_PAID: { text: '订单奖励', color: 'green' },
  ORDER_REDEEM: { text: '积分兑换', color: 'orange' },
  ORDER_REDEEM_REFUND: { text: '兑换退回', color: 'cyan' },
  ADMIN_ADJUST: { text: '手动调整', color: 'purple' },
};

interface LedgerRow {
  id: string;
  userId: string;
  delta: number;
  balanceAfter: number;
  reason: string;
  reasonCode: string;
  refOrderId?: string;
  createdAt: string;
  user?: { id: string; nickname?: string; username?: string; avatar?: string };
  [key: string]: unknown;
}

interface UserOption {
  id: string;
  nickname?: string;
  username?: string;
}

interface UserSummary {
  userId: string;
  nickname?: string;
  username?: string;
  pointsBalance: number;
  totalPaidFen: number;
  cycleGrowthValue?: number;
  lifetimeGrowthValue?: number;
  level: { id: string; name: string } | null;
}

interface AdjustFormValues {
  userId: string;
  delta: number;
  reason: string;
}

const columns: ColumnType<LedgerRow>[] = [
  {
    title: '用户',
    key: 'user',
    width: 160,
    render: (_: unknown, record: LedgerRow) =>
      record.user?.nickname || record.user?.username || record.userId,
  },
  {
    title: '变动',
    dataIndex: 'delta',
    key: 'delta',
    width: 90,
    render: (val: number) => (
      <span style={{ color: val >= 0 ? '#52c41a' : '#f5222d', fontWeight: 600 }}>
        {val >= 0 ? `+${val}` : val}
      </span>
    ),
  },
  {
    title: '变动后余额',
    dataIndex: 'balanceAfter',
    key: 'balanceAfter',
    width: 110,
  },
  {
    title: '原因',
    dataIndex: 'reason',
    key: 'reason',
    width: 200,
    ellipsis: true,
  },
  {
    title: '类型',
    dataIndex: 'reasonCode',
    key: 'reasonCode',
    width: 100,
    render: (val: string) => {
      const config = reasonCodeLabels[val] || { text: val, color: 'default' };
      return <Tag color={config.color}>{config.text}</Tag>;
    },
  },
  {
    title: '关联订单',
    dataIndex: 'refOrderId',
    key: 'refOrderId',
    width: 120,
    render: (val: string) => val || '-',
  },
];

export function MemberPointsPage() {
  const trpcClient = useMemo(() => getTrpcClient() as LooseValue, []);
  const invalidate = useInvalidate();
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [form] = Form.useForm<AdjustFormValues>();
  const [userOptions, setUserOptions] = useState<UserOption[]>([]);
  const [userSearching, setUserSearching] = useState(false);
  const [summary, setSummary] = useState<UserSummary | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const searchUsers = async (keyword: string) => {
    setUserSearching(true);
    try {
      const res = await trpcClient.user.getMany.query({ where: { search: keyword }, limit: 20 });
      setUserOptions(res.items || []);
    } catch {
      // 搜索失败保留旧选项
    } finally {
      setUserSearching(false);
    }
  };

  const loadUserSummary = async (userId: string) => {
    setSummary(null);
    if (!userId) return;
    try {
      const res = await trpcClient.points.getUserSummary.query({ userId });
      setSummary(res);
    } catch {
      // 摘要失败不阻塞填单
    }
  };

  const submitAdjust = async () => {
    try {
      const values = await form.validateFields();
      setSubmitting(true);
      await trpcClient.points.adjustPoints.mutate({ data: values });
      message.success(`已${values.delta > 0 ? '增加' : '扣减'} ${Math.abs(values.delta)} 积分`);
      setAdjustOpen(false);
      form.resetFields();
      setSummary(null);
      invalidate({ resource: 'points.ledger', invalidates: ['list'] });
    } catch (error) {
      message.error(error?.message || '调分失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <StandardListPage<LedgerRow>
        resource="points.ledger"
        title="会员积分"
        columns={columns}
        hideCreateButton
        specialActions={
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => {
              form.resetFields();
              setSummary(null);
              setUserOptions([]);
              setAdjustOpen(true);
            }}
          >
            手动调分
          </Button>
        }
      />

      <Modal
        title="手动调分"
        open={adjustOpen}
        onOk={submitAdjust}
        onCancel={() => setAdjustOpen(false)}
        confirmLoading={submitting}
        okText="确认调分"
        destroyOnClose
      >
        <Form form={form} layout="vertical">
          <Form.Item
            name="userId"
            label="选择用户"
            rules={[{ required: true, message: '请选择用户' }]}
          >
            <Select
              showSearch
              placeholder="输入昵称/用户名搜索"
              filterOption={false}
              onSearch={searchUsers}
              loading={userSearching}
              notFoundContent={userSearching ? '搜索中...' : '无匹配用户'}
              onChange={(v: string) => loadUserSummary(v)}
              options={userOptions.map((u) => ({
                value: u.id,
                label: u.nickname || u.username || u.id,
              }))}
            />
          </Form.Item>

          {summary && (
            <Descriptions size="small" column={3} style={{ marginBottom: 16 }}>
              <Descriptions.Item label="当前余额">
                <strong>{summary.pointsBalance}</strong>
              </Descriptions.Item>
              <Descriptions.Item label="等级">
                {summary.level ? <Tag color="gold">{summary.level.name}</Tag> : <Tag>普通会员</Tag>}
              </Descriptions.Item>
              <Descriptions.Item label="本期成长值">
                <strong>{summary.cycleGrowthValue ?? 0}</strong>
                <span style={{ color: '#999', marginLeft: 8 }}>
                  累计 {summary.lifetimeGrowthValue ?? 0}
                </span>
              </Descriptions.Item>
              <Descriptions.Item label="累计消费">
                {`¥${((summary.totalPaidFen ?? 0) / 100).toFixed(2)}`}
              </Descriptions.Item>
            </Descriptions>
          )}

          <Form.Item
            name="delta"
            label="积分变动"
            rules={[
              { required: true, message: '请输入变动积分' },
              {
                validator: (_, value) =>
                  value === 0 ? Promise.reject(new Error('变动积分不能为 0')) : Promise.resolve(),
              },
            ]}
          >
            <InputNumber
              style={{ width: '100%' }}
              precision={0}
              placeholder="正数为增加，负数为扣减"
            />
          </Form.Item>

          <Form.Item
            name="reason"
            label="调整原因"
            rules={[{ required: true, message: '请填写调整原因' }]}
          >
            <Input.TextArea rows={2} maxLength={100} placeholder="如：活动补偿 / 客诉安抚" />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}

import { useState } from 'react';
import {
  Alert,
  App as AntApp,
  Button,
  Form,
  Input,
  Modal,
  Select,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useInvalidate } from '@refinedev/core';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import {
  FAIL_REASON_TEXT,
  MAX_BATCH_USERS,
  parseUserIds,
  USER_ID_SEPARATOR,
  type ActiveTemplateOption,
  type GrantBatchOutput,
  type GrantResultItem,
} from './couponGrantLogic';

/**
 * 定向发券（二期 D3，ADMIN_BATCH 通道）：发卡记录页顶部入口 → Modal
 * （ACTIVE 模板下拉 + userId 清单 + 预检）→ grantBatch → 逐人结果表。
 * 契约与纯逻辑见 couponGrantLogic.ts。
 */

/** 发卡记录页顶部「定向发券」入口：无 ACTIVE 模板（或加载中）时禁用并提示 */
export function GrantEntryButton({
  activeCount,
  loading,
  onClick,
}: {
  activeCount: number;
  loading?: boolean;
  onClick: () => void;
}) {
  const disabled = loading || activeCount === 0;
  const hint = loading
    ? '加载券模板中…'
    : activeCount === 0
      ? '暂无启用中的券模板，请先到「兑换卡」启用'
      : null;
  return (
    <Tooltip title={hint}>
      {/* disabled 按钮吞鼠标事件：包一层 span 才能触发 Tooltip（antd 官方建议模式） */}
      <span>
        <Button type="primary" disabled={disabled} onClick={onClick}>
          定向发券
        </Button>
      </span>
    </Tooltip>
  );
}

/** 逐人结果表：分页展示（默认每页 10 行，500 行不整渲），兑换码可复制 */
export function GrantResultTable({ results, granted, skipped }: GrantBatchOutput) {
  const columns: ColumnsType<GrantResultItem> = [
    {
      title: '用户 ID',
      dataIndex: 'userId',
      key: 'userId',
      width: 260,
      ellipsis: true,
    },
    {
      title: '结果',
      dataIndex: 'ok',
      key: 'ok',
      width: 90,
      render: (ok: boolean) =>
        ok ? <Tag color="success">成功</Tag> : <Tag color="error">失败</Tag>,
    },
    {
      title: '兑换码',
      dataIndex: 'couponToken',
      key: 'couponToken',
      width: 300,
      render: (token?: string) =>
        token ? (
          <Typography.Text copyable={{ text: token }} style={{ fontFamily: 'monospace' }}>
            {token}
          </Typography.Text>
        ) : (
          '-'
        ),
    },
    {
      title: '说明',
      key: 'note',
      render: (_v, r) => {
        if (!r.ok) {
          return r.failReason ? (FAIL_REASON_TEXT[r.failReason] ?? r.failReason) : '-';
        }
        return r.hasPendingGrant ? <Tag color="warning">已有待领券</Tag> : '-';
      },
    },
  ];
  return (
    <>
      <Alert
        type={granted > 0 ? 'success' : 'warning'}
        showIcon
        message={`发放完成：成功 ${granted} 人，失败 ${skipped} 人`}
        style={{ marginBottom: 16 }}
      />
      <Table<GrantResultItem>
        rowKey="userId"
        columns={columns}
        dataSource={results}
        size="small"
        pagination={{
          pageSize: 10,
          showSizeChanger: true,
          showTotal: (total) => `共 ${total} 条`,
        }}
      />
    </>
  );
}

interface CouponGrantModalProps {
  open: boolean;
  templates: ActiveTemplateOption[];
  templatesLoading: boolean;
  onClose: () => void;
}

/** 挂载级开关：关闭即卸载 GrantFlow，下次打开从干净表单态开始 */
export function CouponGrantModal(props: CouponGrantModalProps) {
  if (!props.open) return null;
  return <GrantFlow {...props} />;
}

function GrantFlow({ templates, templatesLoading, onClose }: CouponGrantModalProps) {
  const { message } = AntApp.useApp();
  const invalidate = useInvalidate();
  const [form] = Form.useForm();
  const [phase, setPhase] = useState<'form' | 'result'>('form');
  const [submitting, setSubmitting] = useState(false);
  const [output, setOutput] = useState<GrantBatchOutput | null>(null);

  const userIdsRaw = Form.useWatch('userIdsRaw', form);
  const parsedIds = parseUserIds(userIdsRaw ?? '');
  const rawCount = (userIdsRaw ?? '').split(USER_ID_SEPARATOR).filter(Boolean).length;
  const overLimit = parsedIds.length > MAX_BATCH_USERS;

  const templateOptions = templates.map((t) => {
    const left = t.totalCount == null ? null : Math.max(t.totalCount - (t._count?.coupons ?? 0), 0);
    return { value: t.id, label: `${t.name}${left === null ? '' : `（剩余 ${left}）`}` };
  });

  async function handleSubmit() {
    let values: { templateId?: string; userIdsRaw?: string };
    try {
      values = await form.validateFields();
    } catch {
      return; // 表单校验失败：控件下方已提示
    }
    const userIds = parseUserIds(values.userIdsRaw ?? '').slice(0, MAX_BATCH_USERS);
    if (userIds.length === 0) {
      message.warning('请填写至少一个用户 ID');
      return;
    }
    try {
      setSubmitting(true);
      const res = (await getTrpcClient().coupon.grantBatch.mutate({
        templateId: values.templateId,
        userIds,
      })) as GrantBatchOutput;
      setOutput(res);
      setPhase('result');
      if (res.granted > 0) {
        invalidate({ resource: 'coupon.issued', invalidates: ['list'] });
      }
    } catch (err) {
      // 服务端整批拒绝（模板停用/删除等）：留在表单态并提示原因
      console.error('定向发券失败:', err);
      message.error(err instanceof Error ? err.message : '定向发券失败');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      title="定向发券"
      open
      onCancel={onClose}
      width={720}
      footer={
        phase === 'form'
          ? [
              <Button key="cancel" onClick={onClose}>
                取消
              </Button>,
              <Button
                key="submit"
                type="primary"
                loading={submitting}
                onClick={handleSubmit}
                disabled={parsedIds.length === 0}
              >
                发放
              </Button>,
            ]
          : [
              <Button key="close" type="primary" onClick={onClose}>
                关闭
              </Button>,
            ]
      }
    >
      {phase === 'form' ? (
        <Form form={form} layout="vertical">
          <Form.Item
            label="券模板"
            name="templateId"
            rules={[{ required: true, message: '请选择券模板' }]}
          >
            <Select
              placeholder="选择启用中的券模板"
              options={templateOptions}
              loading={templatesLoading}
              showSearch
              optionFilterProp="label"
            />
          </Form.Item>
          <Form.Item
            label="用户 ID 清单"
            name="userIdsRaw"
            rules={[{ required: true, message: '请填写用户 ID' }]}
            extra={
              <div>
                {parsedIds.length > 0 ? (
                  <div>
                    识别 {rawCount} 个 ID，去重后 {parsedIds.length} 个
                  </div>
                ) : (
                  <div>每行一个用户 ID，可用逗号 / 空格分隔，自动去重</div>
                )}
                {overLimit && (
                  <Typography.Text type="warning">
                    超出单次上限 {MAX_BATCH_USERS} 人，提交时将只发放前 {MAX_BATCH_USERS} 个
                  </Typography.Text>
                )}
              </div>
            }
          >
            <Input.TextArea rows={8} placeholder={'每行一个用户 ID\n也可用逗号 / 空格分隔'} />
          </Form.Item>
        </Form>
      ) : (
        output && <GrantResultTable {...output} />
      )}
    </Modal>
  );
}

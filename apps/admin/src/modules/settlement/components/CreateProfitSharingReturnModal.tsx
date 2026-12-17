import { useEffect, useMemo, useState } from 'react';
import { Alert, App, Form, Input, InputNumber, Modal, Select, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import type { ProfitSharingOrderView } from '@meiliclub/shared';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import { queryClient } from '../../../shared/dataProvider/dataProvider';
import type { LooseValue } from '../../../types/api';
import { PROFIT_SHARING_RETURN_STATUS_META } from '../constants';
import { extractErrorMessage, fmtYuan } from '../utils';

interface CreateReturnFormValues {
  profitSharingOrderId?: string;
  receiverAccount?: string;
  amountYuan?: number;
  description?: string;
}

interface CreateProfitSharingReturnModalProps {
  open: boolean;
  /** 从执行记录详情发起时传入；为空则弹窗内选择一条 FINISHED 记录 */
  order?: ProfitSharingOrderView | null;
  /** 引擎未启用时禁止提交（后端会拒绝，前端只做禁用保护） */
  disabled?: boolean;
  onClose: () => void;
  onCreated?: () => void;
}

/** 发起分账回退弹窗（字段严格对齐 CreateProfitSharingReturnSchema） */
export function CreateProfitSharingReturnModal({
  open,
  order,
  disabled,
  onClose,
  onCreated,
}: CreateProfitSharingReturnModalProps) {
  const { message, modal } = App.useApp();
  const trpc = useMemo(() => getTrpcClient() as LooseValue, []);
  const [form] = Form.useForm<CreateReturnFormValues>();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedOrderId = Form.useWatch('profitSharingOrderId', form);
  const receiverAccount = Form.useWatch('receiverAccount', form);

  // 无预设分账单时，拉取可回退（FINISHED）的执行记录供选择
  const ordersQuery = useQuery({
    queryKey: ['settlement', 'profit-sharing', 'orders', 'return-candidates'],
    queryFn: () =>
      trpc.settlement.listProfitSharingOrders.query({
        status: 'FINISHED',
        pageSize: 100,
      }),
    enabled: open && !order,
  });

  const candidateOrders = useMemo(() => {
    if (order) return [order];
    return (ordersQuery.data?.items ?? []) as ProfitSharingOrderView[];
  }, [order, ordersQuery.data]);

  const selectedOrder = candidateOrders.find((o) => o.id === selectedOrderId) ?? null;
  const receivers = Array.isArray(selectedOrder?.receivers) ? selectedOrder!.receivers : [];
  const selectedReceiver = receivers.find((r) => r.account === receiverAccount) ?? null;

  useEffect(() => {
    if (!open) return;
    form.resetFields();
    setError(null);
    if (order) {
      form.setFieldsValue({ profitSharingOrderId: order.id });
    }
  }, [open, order, form]);

  const handleSubmit = async () => {
    let values: CreateReturnFormValues;
    try {
      values = await form.validateFields();
    } catch {
      return;
    }
    const target = candidateOrders.find((o) => o.id === values.profitSharingOrderId);
    if (!target) {
      setError('请选择一条分账完成（FINISHED）的执行记录');
      return;
    }
    const amountFen = Math.round((values.amountYuan ?? 0) * 100);
    if (amountFen <= 0) {
      setError('回退金额必须大于 0');
      return;
    }
    const receiver = (target.receivers ?? []).find((r) => r.account === values.receiverAccount);
    modal.confirm({
      title: '确认发起分账回退',
      content: (
        <div style={{ fontSize: 13 }}>
          <div>订单号：{target.orderNo}</div>
          <div>分账单号：{target.outOrderNo}</div>
          <div>
            接收方：{values.receiverAccount}
            {receiver?.name ? `（${receiver.name}）` : ''}
          </div>
          <div>
            回退金额：<b>{fmtYuan(amountFen)}</b>
          </div>
          <div style={{ marginTop: 8, color: '#d46b08' }}>
            需被回退方已在商户平台开启「同意分账回退」，否则微信侧会返回失败。
          </div>
        </div>
      ),
      okText: '确认发起',
      cancelText: '取消',
      onOk: async () => {
        setSubmitting(true);
        setError(null);
        try {
          const res = await trpc.settlement.createProfitSharingReturn.mutate({
            profitSharingOrderId: target.id,
            receiverAccount: values.receiverAccount,
            amountFen,
            ...(values.description?.trim() ? { description: values.description.trim() } : {}),
            ...(receiver?.beneficiary ? { beneficiary: receiver.beneficiary } : {}),
          });
          const status = res?.status as string | undefined;
          message.success(
            `已发起回退${status ? `，当前状态：${PROFIT_SHARING_RETURN_STATUS_META[status]?.label ?? status}` : ''}`,
          );
          await queryClient.invalidateQueries({ queryKey: ['settlement'] });
          onCreated?.();
          onClose();
        } catch (e) {
          setError(extractErrorMessage(e, '发起分账回退失败'));
        } finally {
          setSubmitting(false);
        }
      },
    });
  };

  return (
    <Modal
      title="发起分账回退"
      open={open}
      onOk={() => void handleSubmit()}
      onCancel={onClose}
      confirmLoading={submitting}
      okText="发起回退"
      cancelText="取消"
      width={560}
      okButtonProps={{ disabled: disabled || !candidateOrders.length }}
      destroyOnClose
    >
      {error && (
        <Alert
          type="error"
          showIcon
          message="发起失败"
          description={error}
          style={{ marginBottom: 16 }}
        />
      )}
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
        message="仅 FINISHED 记录可回退；同一分账单 + 接收方的累计回退金额不能超过已分账金额。"
        description="回退语义：从订单收款方商户回退到分账接收方。旧分账单请先在执行记录页用「手动查单」确认真实终态后再操作。"
      />
      <Form form={form} layout="vertical">
        <Form.Item
          label="分账执行记录"
          name="profitSharingOrderId"
          rules={[{ required: true, message: '请选择分账单' }]}
        >
          <Select
            showSearch
            disabled={!!order}
            placeholder="按订单号 / 分账单号搜索"
            loading={ordersQuery.isLoading}
            optionFilterProp="label"
            onChange={() =>
              form.setFieldsValue({ receiverAccount: undefined, amountYuan: undefined })
            }
            options={candidateOrders.map((o) => ({
              value: o.id,
              label: `${o.orderNo} · ${o.outOrderNo} · ${fmtYuan(o.amountFen)}`,
            }))}
          />
        </Form.Item>
        <Form.Item
          label="接收方"
          name="receiverAccount"
          rules={[{ required: true, message: '请选择接收方' }]}
        >
          <Select
            placeholder={selectedOrder ? '选择该分账单的接收方' : '请先选择分账单'}
            disabled={!selectedOrder}
            options={receivers.map((r) => ({
              value: r.account,
              label: `${r.account}${r.name ? ` · ${r.name}` : ''} · ${fmtYuan(r.amountFen)}`,
            }))}
          />
        </Form.Item>
        {selectedReceiver && (
          <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginTop: -8 }}>
            该接收方本单已分 {fmtYuan(selectedReceiver.amountFen)}
            ，实际可回退余额由后端按累计回退校验。
          </Typography.Paragraph>
        )}
        <Form.Item
          label="回退金额（元）"
          name="amountYuan"
          rules={[
            { required: true, message: '请输入回退金额' },
            {
              validator: async (_, value: number | undefined) => {
                if (value != null && value <= 0) throw new Error('回退金额必须大于 0');
              },
            },
          ]}
        >
          <InputNumber
            style={{ width: '100%' }}
            min={0.01}
            precision={2}
            placeholder="例如 12.50"
          />
        </Form.Item>
        <Form.Item
          label="回退说明（选填，≤80 字）"
          name="description"
          rules={[{ max: 80, message: '回退说明最多 80 字' }]}
        >
          <Input placeholder="例如：售后退款 - 订单部分退款" maxLength={80} />
        </Form.Item>
      </Form>
    </Modal>
  );
}

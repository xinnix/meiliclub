import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  App as AntApp,
  Button,
  Drawer,
  Form,
  Input,
  InputNumber,
  Radio,
  Select,
  Space,
  Typography,
} from 'antd';
import { INVENTORY_ADJUST_REASONS, type InventoryAdjustMode } from '@meiliclub/shared';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import type { LooseValue } from '../../../types/api';
import { inventoryApi } from './inventoryClient';
import { StockValue } from './StockStateTag';
import {
  INVENTORY_ADJUST_MODE_OPTIONS,
  computeAfterStock,
  formatStockText,
} from './stockAdjustLogic';

export interface StockAdjustProduct {
  id: string;
  name: string;
  stock: number | null;
}

export interface StockAdjustDrawerProps {
  open: boolean;
  product: StockAdjustProduct | null;
  onClose: () => void;
  /** 调整成功后回调（外层刷新列表） */
  onSuccess?: (beforeStock: number | null, afterStock: number | null) => void;
}

export function StockAdjustDrawer({ open, product, onClose, onSuccess }: StockAdjustDrawerProps) {
  const { message } = AntApp.useApp();
  const trpc = useMemo(() => getTrpcClient() as LooseValue, []);
  const [mode, setMode] = useState<InventoryAdjustMode>('SET');
  const [quantity, setQuantity] = useState<number | null>(null);
  const [reason, setReason] = useState<string | undefined>(undefined);
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // 打开或切换商品时重置表单
  useEffect(() => {
    if (!open) return;
    setMode('SET');
    setQuantity(null);
    setReason(undefined);
    setNote('');
    setErrorMsg(null);
    setSubmitting(false);
  }, [open, product?.id]);

  const beforeStock = product?.stock ?? null;
  const hasQuantity = quantity != null && !Number.isNaN(quantity);
  const isDeltaOnUnlimited = mode === 'DELTA' && beforeStock == null;
  const afterStock = computeAfterStock(beforeStock, mode, quantity);
  const negativeResult = afterStock != null && afterStock < 0;
  const quantityInvalid =
    mode === 'SET' ? !hasQuantity || (quantity as number) < 0 : !hasQuantity || quantity === 0;
  const canSubmit =
    !!product &&
    !submitting &&
    !quantityInvalid &&
    !isDeltaOnUnlimited &&
    !negativeResult &&
    !!reason;

  const handleSubmit = async () => {
    if (!product || !canSubmit || quantity == null || !reason) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await inventoryApi.adjust(trpc, {
        productId: product.id,
        mode,
        quantity: Number(quantity),
        reason,
        ...(note.trim() ? { note: note.trim() } : {}),
      });
      const finalBefore = res?.beforeStock !== undefined ? res.beforeStock : beforeStock;
      const finalAfter = res?.stock !== undefined ? res.stock : afterStock;
      message.success(
        `库存已调整：${formatStockText(finalBefore)} → ${formatStockText(finalAfter)}`,
      );
      onSuccess?.(finalBefore, finalAfter);
      onClose();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setErrorMsg(msg || '库存调整失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Drawer
      title="调整库存"
      width={460}
      open={open}
      onClose={onClose}
      destroyOnHidden
      extra={
        <Space>
          <Button onClick={onClose}>取消</Button>
          <Button type="primary" loading={submitting} disabled={!canSubmit} onClick={handleSubmit}>
            确认调整
          </Button>
        </Space>
      }
    >
      {product && (
        <Space direction="vertical" size={16} style={{ width: '100%' }}>
          <div>
            <Typography.Text type="secondary">商品</Typography.Text>
            <div style={{ fontWeight: 600, fontSize: 15 }}>{product.name}</div>
          </div>
          <div>
            <Typography.Text type="secondary">当前库存：</Typography.Text>
            <StockValue stock={product.stock} />
          </div>

          <Form layout="vertical">
            <Form.Item label="调整方式" required>
              <Radio.Group
                value={mode}
                onChange={(e) => {
                  setMode(e.target.value as InventoryAdjustMode);
                  setQuantity(null);
                  setErrorMsg(null);
                }}
                options={INVENTORY_ADJUST_MODE_OPTIONS}
              />
            </Form.Item>

            <Form.Item
              label={mode === 'SET' ? '盘点后库存数量' : '增减数量（正数入库，负数出库）'}
              required
              validateStatus={negativeResult || isDeltaOnUnlimited ? 'error' : undefined}
              help={
                isDeltaOnUnlimited
                  ? '未设置库存的商品请先用盘点设置'
                  : negativeResult
                    ? '库存不足，调整后不能为负数'
                    : undefined
              }
            >
              <InputNumber
                style={{ width: '100%' }}
                precision={0}
                step={1}
                min={mode === 'SET' ? 0 : undefined}
                value={quantity}
                placeholder={
                  mode === 'SET' ? '请输入盘点后的库存数量（≥0）' : '例如 10 入库 / -2 出库'
                }
                onChange={(v) => {
                  setQuantity(typeof v === 'number' ? v : null);
                  setErrorMsg(null);
                }}
              />
            </Form.Item>

            <Form.Item label="调整原因" required>
              <Select
                style={{ width: '100%' }}
                placeholder="请选择调整原因"
                value={reason}
                onChange={(v) => {
                  setReason(v);
                  setErrorMsg(null);
                }}
                options={INVENTORY_ADJUST_REASONS.map((r) => ({ value: r, label: r }))}
              />
            </Form.Item>

            <Form.Item label="备注">
              <Input.TextArea
                rows={3}
                maxLength={200}
                showCount
                placeholder="可选，补充说明本次调整"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </Form.Item>
          </Form>

          <div
            style={{
              background: '#F4F0FC',
              borderRadius: 8,
              padding: '10px 14px',
              display: 'flex',
              alignItems: 'center',
              gap: 8,
            }}
          >
            <Typography.Text type="secondary">变动预览：</Typography.Text>
            <Typography.Text strong>{formatStockText(beforeStock)}</Typography.Text>
            <span>→</span>
            {afterStock == null ? (
              <Typography.Text type="secondary">—</Typography.Text>
            ) : (
              <Typography.Text strong style={{ color: afterStock < 0 ? '#ff4d4f' : '#6E4BC4' }}>
                {afterStock < 0 ? `${afterStock}（库存不足）` : afterStock}
              </Typography.Text>
            )}
          </div>

          {errorMsg && <Alert type="error" showIcon message={errorMsg} />}
        </Space>
      )}
    </Drawer>
  );
}

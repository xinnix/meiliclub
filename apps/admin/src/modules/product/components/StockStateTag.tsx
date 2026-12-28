import { Tag, Typography } from 'antd';
import type { ConcreteStockState } from './stockStateLogic';

const STATE_META: Record<ConcreteStockState, { color: string; label: string }> = {
  NORMAL: { color: 'green', label: '正常' },
  LOW: { color: 'orange', label: '低库存' },
  OUT: { color: 'red', label: '售罄' },
  UNLIMITED: { color: 'default', label: '不限' },
};

export function StockStateTag({ state }: { state: ConcreteStockState }) {
  const meta = STATE_META[state] ?? STATE_META.NORMAL;
  return <Tag color={meta.color}>{meta.label}</Tag>;
}

/** 库存数值展示：null → 灰字「不限」，0 → 红字「售罄」，其余显示数字 */
export function StockValue({ stock }: { stock: number | null | undefined }) {
  if (stock == null) return <Typography.Text type="secondary">不限</Typography.Text>;
  if (stock <= 0)
    return (
      <Typography.Text type="danger" strong>
        售罄
      </Typography.Text>
    );
  return <span>{stock}</span>;
}

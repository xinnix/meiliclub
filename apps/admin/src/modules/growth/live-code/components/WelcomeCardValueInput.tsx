import { Select, Space } from 'antd';
import { useList } from '@refinedev/core';
import { WELCOME_CARD_KIND_META, type WelcomeCardConfig } from '@meiliclub/shared';

const KIND_OPTIONS = Object.entries(WELCOME_CARD_KIND_META).map(([value, meta]) => ({
  value,
  label: meta.label,
}));

/**
 * 欢迎语卡型编辑器（antd value/onChange 受控组件，可放 Form.Item 或独立受控 state）：
 * value = WelcomeCardConfig | null；null/清空 = 未配置（沿用现状：有券策略发券卡，否则纯文本）。
 * PRODUCT 态展示在售商品选择（与券模板表单同数据源：product + status=ACTIVE）。
 */
export function WelcomeCardValueInput({
  value,
  onChange,
  unsetPlaceholder,
  disabled,
}: {
  value?: WelcomeCardConfig | null;
  /** Form.Item 放置时由 antd 注入；独立受控使用时显式传入 */
  onChange?: (v: WelcomeCardConfig | null) => void;
  unsetPlaceholder: string;
  disabled?: boolean;
}) {
  const { result: productResult } = useList({
    resource: 'product',
    pagination: { pageSize: 100 },
    filters: [{ field: 'status', operator: 'eq', value: 'ACTIVE' }],
  });
  const productOptions = (productResult?.data ?? []).map((p: { id: string; name: string }) => ({
    label: p.name,
    value: p.id,
  }));

  const kind = value?.kind;
  const emit = (v: WelcomeCardConfig | null) => onChange?.(v);
  const patch = (next: Partial<WelcomeCardConfig>) =>
    emit({ ...(value ?? {}), ...next } as WelcomeCardConfig);

  return (
    <Space direction="vertical" style={{ width: '100%' }} size={8}>
      <Select
        style={{ width: '100%' }}
        value={kind}
        disabled={disabled}
        allowClear
        placeholder={unsetPlaceholder}
        options={KIND_OPTIONS}
        onChange={(v) => (v ? patch({ kind: v as WelcomeCardConfig['kind'] }) : emit(null))}
      />
      {kind === 'PRODUCT' && (
        <Select
          style={{ width: '100%' }}
          showSearch
          optionFilterProp="label"
          placeholder="选择在售商品"
          value={value?.productId}
          options={productOptions}
          onChange={(v) => patch({ productId: v })}
        />
      )}
    </Space>
  );
}

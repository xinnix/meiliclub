import { Select, Space } from 'antd';
import { useList } from '@refinedev/core';
import { WELCOME_CARD_KIND_META, type WelcomeCardConfig } from '@meiliclub/shared';

const KIND_OPTIONS = Object.entries(WELCOME_CARD_KIND_META).map(([value, meta]) => ({
  value,
  label: meta.label,
}));

/**
 * 欢迎语卡型编辑器（antd value/onChange 受控组件，可放 Form.Item 或独立受控 state）：
 * value = WelcomeCardConfig | null；null/清空 = 未配置（活码跟随全局默认 / 全局默认纯文本无卡）。
 * - PRODUCT 态展示在售商品选择（product + status=ACTIVE）
 * - COUPON 态展示启用中的兑换卡模板选择（coupon.template + status=ACTIVE，value=couponTemplateId）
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

  const { result: templateResult } = useList({
    resource: 'coupon.template',
    pagination: { pageSize: 100 },
    filters: [{ field: 'status', operator: 'eq', value: 'ACTIVE' }],
  });
  const templateOptions = (templateResult?.data ?? []).map((t: { id: string; name: string }) => ({
    label: t.name,
    value: t.id,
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
        onChange={(v) => {
          if (!v) return emit(null);
          if (v === value?.kind) return;
          // 切换卡型时只保留 title，避免残留旧卡型的绑定 id
          emit({ kind: v, ...(value?.title ? { title: value.title } : {}) } as WelcomeCardConfig);
        }}
      />
      {kind === 'COUPON' && (
        <Select
          style={{ width: '100%' }}
          showSearch
          optionFilterProp="label"
          placeholder="选择启用中的兑换卡模板"
          value={value?.couponTemplateId}
          options={templateOptions}
          onChange={(v) => patch({ couponTemplateId: v })}
        />
      )}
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

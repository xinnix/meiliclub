import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Select, Space, Typography } from 'antd';
import { useList } from '@refinedev/core';
import { WELCOME_CARD_KIND_META, type WelcomeCardConfig } from '@meiliclub/shared';
import { getTrpcClient } from '../../../../shared/trpc/trpcClient';

const KIND_OPTIONS = Object.entries(WELCOME_CARD_KIND_META).map(([value, meta]) => ({
  value,
  label: meta.label,
}));

/**
 * 欢迎语卡型编辑器（antd value/onChange 受控组件，可放 Form.Item 或独立受控 state）：
 * value = WelcomeCardConfig | null；null/清空 = 未配置（活码跟随全局默认 / 全局默认纯文本无卡）。
 * - WELCOME_GIFT 态展示可选新人礼礼包选择（留空=自动跟随当前启用新人礼）
 * - PRODUCT 态展示在售商品选择（product + status=ACTIVE）
 * - COUPON 态展示启用中的兑换卡（REDEEM）模板选择（旧单券模式，推荐改用新人礼卡片）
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
    filters: [
      { field: 'status', operator: 'eq', value: 'ACTIVE' },
      { field: 'kind', operator: 'eq', value: 'REDEEM' },
    ],
  });
  const templateOptions = (templateResult?.data ?? [])
    .filter((t: { kind?: string }) => !t.kind || t.kind === 'REDEEM')
    .map((t: { id: string; name: string }) => ({
      label: t.name,
      value: t.id,
    }));

  const [packOptions, setPackOptions] = useState<Array<{ label: string; value: string }>>([]);
  useEffect(() => {
    const query = getTrpcClient()?.welcomeGift?.list?.query;
    if (!query) return;
    query({ page: 1, pageSize: 50, status: 'ACTIVE' })
      .then((res: { items?: Array<{ id: string; name: string; title: string }> }) => {
        setPackOptions(
          (res.items ?? []).map((p) => ({
            value: p.id,
            label: `${p.name}（${p.title}）`,
          })),
        );
      })
      .catch(() => {});
  }, []);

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
      {kind === 'WELCOME_GIFT' && (
        <div>
          <Select
            style={{ width: '100%' }}
            allowClear
            showSearch
            optionFilterProp="label"
            placeholder="自动跟随当前启用新人礼（留空推荐）"
            value={value?.welcomeGiftPackId}
            options={packOptions}
            onChange={(v) => patch({ welcomeGiftPackId: v || undefined })}
          />
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            多券组合与领取规则请在 <Link to="/welcome-gifts">营销与内容 → 新人礼</Link> 中维护
          </Typography.Text>
        </div>
      )}
      {kind === 'COUPON' && (
        <div>
          <Select
            style={{ width: '100%' }}
            showSearch
            optionFilterProp="label"
            placeholder="选择启用中的兑换卡（REDEEM）模板"
            value={value?.couponTemplateId}
            options={templateOptions}
            onChange={(v) => patch({ couponTemplateId: v })}
          />
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            旧单券模式（仅限 0 元兑换卡），多券组合推荐改用「新人礼卡片」
          </Typography.Text>
        </div>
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

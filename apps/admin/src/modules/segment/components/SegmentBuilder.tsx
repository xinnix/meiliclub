import { Button, Card, DatePicker, Input, InputNumber, Select, Space, Tag, Typography } from 'antd';
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import {
  SEGMENT_MAX_CONDITIONS,
  SEGMENT_MAX_GROUP_CHILDREN,
  SEGMENT_MAX_GROUP_DEPTH,
  SEGMENT_ORDER_SOURCES,
  type SegmentCondition,
  type SegmentRuleGroup,
  type SegmentRuleNode,
} from '@meiliclub/shared';
import { collectSegmentConditions } from '@meiliclub/shared';
import {
  defaultCondition,
  INTENT_LABEL,
  MERGE_STATUS_LABEL,
  ORDER_SOURCE_LABEL,
} from './conditionFormat';

/** segment.builderOptions 返回的下拉选项 */
export interface SegmentBuilderOptions {
  employees: Array<{ id: string; name: string }>;
  stores: Array<{ id: string; name: string; status: string }>;
  storeStaff: Array<{ id: string; name: string; storeId: string; storeName: string | null }>;
  productCategories: Array<{ id: string; name: string; status: string }>;
  products: Array<{ id: string; name: string; categoryId: string | null; category: string | null }>;
  couponTemplates: Array<{ id: string; name: string; status: string }>;
  memberLevels: Array<{ id: string; name: string }>;
  tags: Array<{ name: string; sources: string[]; customers: number }>;
}

const EMPTY_OPTIONS: SegmentBuilderOptions = {
  employees: [],
  stores: [],
  storeStaff: [],
  productCategories: [],
  products: [],
  couponTemplates: [],
  memberLevels: [],
  tags: [],
};

type CondType = SegmentCondition['type'];

const TYPE_OPTIONS: Array<{ value: CondType; label: string }> = [
  { value: 'tag', label: '客户标签' },
  { value: 'purchase', label: '购买行为' },
  { value: 'paidAmount', label: '全渠道累计消费' },
  { value: 'lastActiveWithin', label: '最近活跃' },
  { value: 'gender', label: '性别' },
  { value: 'pointsBalance', label: '积分余额' },
  { value: 'totalPaidFen', label: '小程序累计消费' },
  { value: 'intentLevel', label: '意向度' },
  { value: 'ownerEmployeeId', label: '归属销售' },
  { value: 'mergeStatus', label: '归并状态' },
  { value: 'keyword', label: '关键词' },
  { value: 'storeBinding', label: '门店/美容师绑定' },
  { value: 'utm', label: 'UTM 来源' },
  { value: 'createdAt', label: '建档时间' },
  { value: 'coupon', label: '持券/核销' },
  { value: 'memberLevel', label: '会员等级' },
];

const COUPON_STATE_OPTIONS = [
  { value: 'HELD', label: '持有过券（任意状态）' },
  { value: 'UNUSED', label: '当前未核销' },
  { value: 'REDEEMED', label: '已核销' },
];

const UTM_FIELD_OPTIONS = [
  { value: 'source', label: '来源 source' },
  { value: 'medium', label: '媒介 medium' },
  { value: 'campaign', label: '活动 campaign' },
  { value: 'content', label: '内容 content' },
];

/** 金额（元）输入 ↔ 分存储 */
function FenInput({
  value,
  onChange,
  placeholder,
}: {
  value: number | undefined;
  onChange: (fen: number | undefined) => void;
  placeholder?: string;
}) {
  return (
    <InputNumber
      min={0}
      step={10}
      precision={2}
      placeholder={placeholder}
      style={{ width: 110 }}
      addonBefore="¥"
      value={value === undefined ? undefined : value / 100}
      onChange={(v) => onChange(v == null ? undefined : Math.round(Number(v) * 100))}
    />
  );
}

function ConditionRow({
  cond,
  options,
  onChange,
  onRemove,
}: {
  cond: SegmentCondition;
  options: SegmentBuilderOptions;
  onChange: (next: SegmentCondition) => void;
  onRemove: () => void;
}) {
  const patch = (p: Record<string, unknown>) => onChange({ ...cond, ...p } as SegmentCondition);

  const body = (() => {
    switch (cond.type) {
      case 'tag':
        return (
          <>
            <Select
              mode="multiple"
              allowClear
              showSearch
              style={{ minWidth: 240 }}
              placeholder="选择或输入标签名"
              value={cond.names}
              options={options.tags.map((t) => ({
                value: t.name,
                label: `${t.name}（${t.customers}人）`,
              }))}
              onChange={(names: string[]) => patch({ names })}
            />
            <Select
              style={{ width: 120 }}
              value={cond.match}
              options={[
                { value: 'any', label: '命中任一' },
                { value: 'all', label: '全部命中' },
              ]}
              onChange={(match: 'any' | 'all') => patch({ match })}
            />
            <Select
              mode="multiple"
              allowClear
              style={{ minWidth: 170 }}
              placeholder="来源（不限）"
              value={cond.sources ?? []}
              options={[
                { value: 'MANUAL', label: '手工 MANUAL' },
                { value: 'CHANNEL', label: '渠道 CHANNEL' },
                { value: 'LIVECODE', label: '直播 LIVECODE' },
                { value: 'BEHAVIOR', label: '行为 BEHAVIOR' },
              ]}
              onChange={(sources: string[]) =>
                patch({ sources: sources.length ? sources : undefined })
              }
            />
          </>
        );
      case 'purchase':
        return (
          <>
            <Select
              style={{ width: 130 }}
              value={cond.exclude ? 'exclude' : 'include'}
              options={[
                { value: 'include', label: '购买过' },
                { value: 'exclude', label: '未购买过' },
              ]}
              onChange={(v: string) => patch({ exclude: v === 'exclude' })}
            />
            <Select
              allowClear
              showSearch
              style={{ width: 150 }}
              placeholder="商品（不限）"
              value={cond.productKeyword}
              options={options.products.map((p) => ({ value: p.name, label: p.name }))}
              onChange={(v?: string) => patch({ productKeyword: v ?? undefined })}
              onClear={() => patch({ productKeyword: undefined })}
            />
            <Select
              allowClear
              showSearch
              style={{ width: 150 }}
              placeholder="品类（不限）"
              value={cond.category}
              options={options.productCategories.map((c) => ({ value: c.name, label: c.name }))}
              onChange={(v?: string) => patch({ category: v ?? undefined })}
            />
            <Space size={4}>
              <span>近</span>
              <InputNumber
                min={1}
                max={365}
                placeholder="不限"
                style={{ width: 76 }}
                value={cond.withinDays}
                onChange={(v) => patch({ withinDays: v == null ? undefined : Number(v) })}
              />
              <span>天</span>
            </Space>
            <Space size={4}>
              <span>{cond.exclude ? '订单数 &lt;' : '订单数'}</span>
              <InputNumber
                min={1}
                max={99}
                style={{ width: 64 }}
                value={cond.minCount}
                onChange={(v) => patch({ minCount: Number(v ?? 1) })}
              />
              {!cond.exclude && (
                <>
                  <span>~</span>
                  <InputNumber
                    min={1}
                    max={99}
                    placeholder="不限"
                    style={{ width: 70 }}
                    value={cond.maxCount}
                    onChange={(v) => patch({ maxCount: v == null ? undefined : Number(v) })}
                  />
                </>
              )}
            </Space>
            <FenInput
              value={cond.minOrderFen}
              placeholder="单笔下限"
              onChange={(minOrderFen) => patch({ minOrderFen })}
            />
            <Select
              mode="multiple"
              allowClear
              style={{ minWidth: 170 }}
              placeholder="订单来源（不限）"
              value={cond.orderSources ?? []}
              options={SEGMENT_ORDER_SOURCES.map((s) => ({
                value: s,
                label: ORDER_SOURCE_LABEL[s] ?? s,
              }))}
              onChange={(orderSources: string[]) =>
                patch({ orderSources: orderSources.length ? orderSources : undefined })
              }
            />
            <Select
              mode="multiple"
              allowClear
              showSearch
              optionFilterProp="label"
              style={{ minWidth: 180 }}
              placeholder="下单门店（不限）"
              value={cond.storeIds ?? []}
              options={options.stores.map((s) => ({ value: s.id, label: s.name }))}
              onChange={(storeIds: string[]) =>
                patch({ storeIds: storeIds.length ? storeIds : undefined })
              }
            />
          </>
        );
      case 'paidAmount':
        return (
          <>
            <FenInput
              value={cond.minFen}
              placeholder="最低"
              onChange={(minFen) => patch({ minFen })}
            />
            <span>~</span>
            <FenInput
              value={cond.maxFen}
              placeholder="最高"
              onChange={(maxFen) => patch({ maxFen })}
            />
          </>
        );
      case 'lastActiveWithin':
        return (
          <>
            <Select
              style={{ width: 130 }}
              value={cond.negate ? 'silent' : 'active'}
              options={[
                { value: 'active', label: '近 N 天活跃' },
                { value: 'silent', label: '沉默超过 N 天' },
              ]}
              onChange={(v: string) => patch({ negate: v === 'silent' })}
            />
            <InputNumber
              min={1}
              max={365}
              style={{ width: 80 }}
              value={cond.days}
              onChange={(v) => patch({ days: Number(v ?? 1) })}
            />
            <span>天</span>
          </>
        );
      case 'gender':
        return (
          <Select
            style={{ width: 110 }}
            value={cond.value}
            options={[
              { value: 'FEMALE', label: '女' },
              { value: 'MALE', label: '男' },
              { value: 'UNKNOWN', label: '未知' },
            ]}
            onChange={(value: string) => patch({ value })}
          />
        );
      case 'pointsBalance':
        return (
          <>
            <InputNumber
              min={0}
              placeholder="最低"
              style={{ width: 100 }}
              value={cond.min}
              onChange={(v) => patch({ min: v == null ? undefined : Number(v) })}
            />
            <span>~</span>
            <InputNumber
              min={0}
              placeholder="最高"
              style={{ width: 100 }}
              value={cond.max}
              onChange={(v) => patch({ max: v == null ? undefined : Number(v) })}
            />
          </>
        );
      case 'totalPaidFen':
        return (
          <>
            <FenInput value={cond.min} placeholder="最低" onChange={(min) => patch({ min })} />
            <span>~</span>
            <FenInput value={cond.max} placeholder="最高" onChange={(max) => patch({ max })} />
          </>
        );
      case 'intentLevel':
        return (
          <Select
            mode="multiple"
            allowClear
            style={{ minWidth: 220 }}
            placeholder="选择意向度"
            value={cond.values}
            options={Object.entries(INTENT_LABEL).map(([value, label]) => ({ value, label }))}
            onChange={(values: string[]) => patch({ values })}
          />
        );
      case 'ownerEmployeeId':
        return (
          <Select
            showSearch
            optionFilterProp="label"
            style={{ width: 170 }}
            placeholder="选择归属销售"
            value={cond.employeeId || undefined}
            options={options.employees.map((e) => ({ value: e.id, label: e.name }))}
            onChange={(employeeId?: string) => patch({ employeeId: employeeId ?? '' })}
          />
        );
      case 'mergeStatus':
        return (
          <Select
            mode="multiple"
            allowClear
            style={{ minWidth: 240 }}
            value={cond.values}
            options={Object.entries(MERGE_STATUS_LABEL).map(([value, label]) => ({
              value,
              label,
            }))}
            onChange={(values: string[]) => patch({ values })}
          />
        );
      case 'keyword':
        return (
          <Input
            style={{ width: 200 }}
            placeholder="昵称/手机号/unionid/openid"
            value={cond.keyword}
            onChange={(e) => patch({ keyword: e.target.value })}
          />
        );
      case 'storeBinding':
        return (
          <>
            <Select
              style={{ width: 120 }}
              value={cond.bound ? 'bound' : 'unbound'}
              options={[
                { value: 'bound', label: '已绑定' },
                { value: 'unbound', label: '未绑定' },
              ]}
              onChange={(v: string) => patch({ bound: v === 'bound' })}
            />
            <Select
              mode="multiple"
              allowClear
              showSearch
              optionFilterProp="label"
              style={{ minWidth: 180 }}
              placeholder="门店（不限）"
              value={cond.storeIds ?? []}
              options={options.stores.map((s) => ({ value: s.id, label: s.name }))}
              onChange={(storeIds: string[]) =>
                patch({ storeIds: storeIds.length ? storeIds : undefined })
              }
            />
            <Select
              mode="multiple"
              allowClear
              showSearch
              optionFilterProp="label"
              style={{ minWidth: 180 }}
              placeholder="美容师（不限）"
              value={cond.staffIds ?? []}
              options={options.storeStaff.map((s) => ({
                value: s.id,
                label: s.storeName ? `${s.name}（${s.storeName}）` : s.name,
              }))}
              onChange={(staffIds: string[]) =>
                patch({ staffIds: staffIds.length ? staffIds : undefined })
              }
            />
          </>
        );
      case 'utm':
        return (
          <>
            <Select
              style={{ width: 150 }}
              value={cond.field}
              options={UTM_FIELD_OPTIONS}
              onChange={(field: string) => patch({ field })}
            />
            <Select
              mode="tags"
              open={false}
              style={{ minWidth: 200 }}
              placeholder="输入值后回车（可多个）"
              value={cond.values}
              onChange={(values: string[]) => patch({ values })}
            />
          </>
        );
      case 'createdAt':
        return (
          <DatePicker.RangePicker
            value={[cond.from ? dayjs(cond.from) : null, cond.to ? dayjs(cond.to) : null]}
            onChange={(range) =>
              patch({
                from: range?.[0] ? range[0].startOf('day').toISOString() : undefined,
                to: range?.[1] ? range[1].endOf('day').toISOString() : undefined,
              })
            }
          />
        );
      case 'coupon':
        return (
          <>
            <Select
              style={{ width: 170 }}
              value={cond.state}
              options={COUPON_STATE_OPTIONS}
              onChange={(state: string) => patch({ state })}
            />
            <Select
              mode="multiple"
              allowClear
              showSearch
              optionFilterProp="label"
              style={{ minWidth: 200 }}
              placeholder="券模板（不限）"
              value={cond.templateIds ?? []}
              options={options.couponTemplates.map((t) => ({
                value: t.id,
                label: t.status === 'ACTIVE' ? t.name : `${t.name}（${t.status}）`,
              }))}
              onChange={(templateIds: string[]) =>
                patch({ templateIds: templateIds.length ? templateIds : undefined })
              }
            />
            <Space size={4}>
              <span>近</span>
              <InputNumber
                min={1}
                max={365}
                placeholder="不限"
                style={{ width: 76 }}
                value={cond.withinDays}
                onChange={(v) => patch({ withinDays: v == null ? undefined : Number(v) })}
              />
              <span>天</span>
            </Space>
          </>
        );
      case 'memberLevel':
        return (
          <Select
            mode="multiple"
            allowClear
            style={{ minWidth: 220 }}
            placeholder="选择会员等级"
            value={cond.levelIds}
            options={options.memberLevels.map((l) => ({ value: l.id, label: l.name }))}
            onChange={(levelIds: string[]) => patch({ levelIds })}
          />
        );
      default:
        return null;
    }
  })();

  return (
    <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', flexWrap: 'wrap' }}>
      <Select
        style={{ width: 150 }}
        value={cond.type}
        options={TYPE_OPTIONS}
        onChange={(t: CondType) => onChange(defaultCondition(t))}
      />
      <Space size={8} wrap style={{ flex: 1 }}>
        {body}
      </Space>
      <Button size="small" type="text" danger icon={<DeleteOutlined />} onClick={onRemove} />
    </div>
  );
}

function GroupEditor({
  group,
  options,
  depth,
  onChange,
  onRemove,
}: {
  group: SegmentRuleGroup;
  options: SegmentBuilderOptions;
  depth: number;
  onChange: (next: SegmentRuleGroup) => void;
  onRemove?: () => void;
}) {
  const totalConditions = collectSegmentConditions({ version: 2, root: group }).length;
  const canAddChild = group.children.length < SEGMENT_MAX_GROUP_CHILDREN;
  const canAddNested = depth < SEGMENT_MAX_GROUP_DEPTH && canAddChild;
  const canAddCondition = canAddChild && totalConditions < SEGMENT_MAX_CONDITIONS;

  const setChild = (index: number, node: SegmentRuleNode) => {
    const children = group.children.slice();
    children[index] = node;
    onChange({ ...group, children });
  };
  const removeChild = (index: number) => {
    onChange({ ...group, children: group.children.filter((_, i) => i !== index) });
  };

  return (
    <Card
      size="small"
      style={{
        background: depth === 1 ? '#fafafa' : '#f0f5ff',
        borderColor: depth === 1 ? undefined : '#adc6ff',
      }}
      bodyStyle={{ padding: 12 }}
      title={
        <Space size={8}>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {depth === 1 ? '匹配方式' : `条件组（第 ${depth} 层）`}
          </Typography.Text>
          <Select
            size="small"
            style={{ width: 150 }}
            value={group.combinator}
            options={[
              { value: 'AND', label: '满足全部（且）' },
              { value: 'OR', label: '满足任一（或）' },
            ]}
            onChange={(combinator: 'AND' | 'OR') => onChange({ ...group, combinator })}
          />
          {onRemove && (
            <Button size="small" type="text" danger icon={<DeleteOutlined />} onClick={onRemove}>
              移除本组
            </Button>
          )}
        </Space>
      }
    >
      {group.children.length === 0 && (
        <Typography.Text type="secondary">尚未添加条件，请点击下方按钮添加。</Typography.Text>
      )}
      <Space direction="vertical" size={8} style={{ width: '100%' }}>
        {group.children.map((child, i) =>
          'combinator' in child ? (
            <GroupEditor
              key={i}
              group={child}
              options={options}
              depth={depth + 1}
              onChange={(next) => setChild(i, next)}
              onRemove={() => removeChild(i)}
            />
          ) : (
            <ConditionRow
              key={i}
              cond={child}
              options={options}
              onChange={(next) => setChild(i, next)}
              onRemove={() => removeChild(i)}
            />
          ),
        )}
      </Space>
      <Space size={8} style={{ marginTop: 10 }}>
        <Button
          size="small"
          icon={<PlusOutlined />}
          disabled={!canAddCondition}
          onClick={() =>
            onChange({ ...group, children: [...group.children, defaultCondition('tag')] })
          }
        >
          添加条件
        </Button>
        <Button
          size="small"
          icon={<PlusOutlined />}
          disabled={!canAddNested}
          onClick={() =>
            onChange({
              ...group,
              children: [
                ...group.children,
                { combinator: group.combinator === 'AND' ? 'OR' : 'AND', children: [] },
              ],
            })
          }
        >
          添加条件组
        </Button>
        <Tag bordered={false} color="default">
          已用 {totalConditions}/{SEGMENT_MAX_CONDITIONS} 条条件
        </Tag>
      </Space>
    </Card>
  );
}

/**
 * 传统条件分群 builder：顶层 AND/OR + 可嵌套条件组（≤3 层、≤30 条）。
 * 受控组件：value 为 V2 SegmentRuleGroup；允许半成品（未填必填项），由外层 zod 校验把关。
 */
export function SegmentBuilder({
  value,
  onChange,
  options,
}: {
  value: SegmentRuleGroup;
  onChange: (next: SegmentRuleGroup) => void;
  options: SegmentBuilderOptions | null | undefined;
}) {
  return (
    <GroupEditor group={value} options={options ?? EMPTY_OPTIONS} depth={1} onChange={onChange} />
  );
}

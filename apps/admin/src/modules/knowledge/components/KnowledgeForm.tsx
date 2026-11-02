import { useEffect, useState } from 'react';
import { Form, Input, Select } from 'antd';
import { StandardForm } from '../../../shared/components/StandardForm';
import type { FieldDefinition } from '../../../shared/components/StandardForm/types';
import type { FormProps } from '../../../shared/components/StandardListPage/types';
import { trpcClient } from '../../../shared/dataProvider/dataProvider';
import type { LooseValue } from '../../../types/api';

const nodeTypeOptions = [
  { value: 'ENTITY', label: '实体（商品知识/成分/禁忌）' },
  { value: 'POLICY', label: '政策（售后/异议处理/SOP）' },
  { value: 'RECO', label: '推荐（交叉推荐/搭配）' },
];

const statusOptions = [
  { value: 'DRAFT', label: '草稿' },
  { value: 'ACTIVE', label: '启用' },
  { value: 'ARCHIVED', label: '停用' },
];

const fields: FieldDefinition[] = [
  {
    key: 'nodeType',
    label: '类型',
    type: 'select',
    required: true,
    options: nodeTypeOptions,
    initialValue: 'ENTITY',
  },
  {
    key: 'title',
    label: '标题',
    type: 'input',
    required: true,
    rules: [{ max: 100, message: '标题最多100个字符' }],
    tooltip: '检索主匹配字段，权重高于内容',
  },
  {
    key: 'content',
    label: '内容',
    type: 'textarea',
    required: true,
    rules: [{ max: 5000, message: '内容最多5000个字符' }],
    tooltip: '知识正文，建议 50-500 字；生成话术时将引用此内容',
  },
  {
    key: 'sourceUrl',
    label: '参考链接（可选）',
    type: 'input',
    rules: [{ type: 'url', message: '须为合法 URL' }],
    tooltip: '知识出处/落地页 URL；AI 解答引用该条目时会以链接卡片发给顾客，增加可信度',
  },
  {
    key: 'metadata',
    label: '元数据（JSON，可选）',
    type: 'custom',
    render: () => (
      <Form.Item name="metadata" label="元数据（JSON，可选）">
        <MetadataInput />
      </Form.Item>
    ),
  },
  {
    key: 'assetIds',
    label: '关联素材（可选）',
    type: 'custom',
    render: () => (
      <Form.Item
        name="assetIds"
        label="关联素材（可选）"
        tooltip="在「素材库」上传图片/视频/文档后在此关联；检索命中该条目时，注入段会附「关联素材」行"
      >
        <AssetSelect />
      </Form.Item>
    ),
  },
  {
    key: 'status',
    label: '状态',
    type: 'select',
    options: statusOptions,
    initialValue: 'DRAFT',
    tooltip: '仅「启用」的条目会进入检索',
  },
  {
    key: 'sort',
    label: '排序',
    type: 'number',
    initialValue: 0,
    tooltip: '越小越靠前',
  },
];

export function KnowledgeForm({ form, isEdit }: FormProps) {
  return <StandardForm form={form} isEdit={isEdit} fields={fields} />;
}

const ASSET_TYPE_LABELS: Record<string, string> = { IMAGE: '图片', VIDEO: '视频', DOC: '文档' };

/**
 * 关联素材选择器：数据源为启用中的 ContentAsset（F10 P1 素材库）
 */
function AssetSelect(props: { value?: string[]; onChange?: (v: string[]) => void }) {
  const [options, setOptions] = useState<{ value: string; label: string }[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    (trpcClient as LooseValue).contentAsset.options
      .query({})
      .then((rows: { id: string; type: string; caption?: string | null; assetUrl: string }[]) => {
        if (cancelled) return;
        setOptions(
          rows.map((a) => ({
            value: a.id,
            label: `${ASSET_TYPE_LABELS[a.type] ?? a.type}｜${a.caption || a.assetUrl}`,
          })),
        );
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <Select
      mode="multiple"
      allowClear
      loading={loading}
      options={options}
      value={props.value}
      onChange={props.onChange}
      placeholder="选择要关联的素材（先到「素材库」上传）"
      style={{ width: '100%' }}
    />
  );
}

/**
 * metadata 输入：编辑回填时服务端返回 object，规范化为 JSON 串显示；
 * 提交回传 string，由服务端 zod（KnowledgeMetadataSchema）解析。
 */
function MetadataInput(props: {
  value?: Record<string, unknown> | string;
  onChange?: (v: string) => void;
}) {
  const display =
    props.value && typeof props.value === 'object'
      ? JSON.stringify(props.value, null, 2)
      : ((props.value as string | undefined) ?? '');
  return (
    <Input.TextArea
      value={display}
      onChange={(e) => props.onChange?.(e.target.value)}
      rows={3}
      placeholder={'{"mainSku":"coffee-bean","recoSkus":["pour-kettle"]}'}
    />
  );
}

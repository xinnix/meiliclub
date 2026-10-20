import { useEffect, useState } from 'react';
import { Form, Select } from 'antd';
import { useList } from '@refinedev/core';
import { CONTENT_TASK_CHANNELS, CONTENT_TASK_CONTENT_TYPES } from '@wesale/shared';
import { StandardForm } from '../../../shared/components/StandardForm';
import type { FieldDefinition, FormProps } from '../../../shared/components/StandardForm';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';

const ASSET_TYPE_LABELS: Record<string, string> = { IMAGE: '图片', VIDEO: '视频', DOC: '文档' };

/**
 * 内容任务创建/编辑表单（StandardForm 声明式 + custom 插槽）
 * - 通道决定能力边界：企微朋友圈可转草稿分发；公域通道只产出物料（P3 导出）且禁用客户记忆
 * - 选用素材：图片素材同时作为转朋友圈草稿的默认配图（≤9 张）
 */
export function ContentTaskForm({ form, isEdit }: FormProps) {
  const { result: productResult } = useList({ resource: 'product', pagination: { pageSize: 100 } });
  const productOptions = (productResult?.data ?? []).map((p: any) => ({
    label: p.name,
    value: p.id,
  }));
  const { result: employeeResult } = useList({
    resource: 'employee',
    pagination: { pageSize: 100 },
  });
  const employeeOptions = (employeeResult?.data ?? []).map((e: any) => ({
    label: e.name,
    value: e.id,
  }));

  const channel = Form.useWatch('channel', form);

  const fields: FieldDefinition[] = [
    {
      key: 'title',
      label: '标题',
      type: 'input',
      required: true,
      placeholder: '内部管理用',
      maxLength: 100,
    },
    {
      key: 'channel',
      label: '发布通道',
      type: 'select',
      required: true,
      options: Object.entries(CONTENT_TASK_CHANNELS).map(([value, meta]) => ({
        label: meta.label,
        value,
      })),
      tooltip:
        '企微朋友圈 = 唯一自动分发通道（转草稿后由运营下发、成员确认发表）；小红书/抖音为公域物料（仅产出，P3 导出，禁止使用客户记忆）',
    },
    {
      key: 'contentType',
      label: '内容类型',
      type: 'select',
      options: Object.entries(CONTENT_TASK_CONTENT_TYPES).map(([value, label]) => ({
        label,
        value,
      })),
      initialValue: 'COPY',
      tooltip: '脚本 = 口播/视频脚本；轮播图的图片合成属 P3，当前先产出逐页文案',
    },
    {
      key: 'brief',
      label: '主题/目的',
      type: 'textarea',
      required: true,
      tooltip: 'AI 生成的依据：这条内容要达成什么、面向谁，写越具体生成越准',
      placeholder: '例：面向敏感肌人群推广新款精华，主打换季修护，语气像朋友分享',
      maxLength: 2000,
    },
    {
      key: 'productId',
      label: '关联商品',
      type: 'select',
      options: productOptions,
      tooltip: '选填；AI 生成文案时参考商品卖点',
      placeholder: '选择商品（选填）',
    },
    {
      key: 'assetIds',
      label: '选用素材（可选）',
      type: 'custom',
      render: () => (
        <Form.Item
          name="assetIds"
          label="选用素材（可选）"
          tooltip="从「素材库」选用；图片素材会作为生成参考与转朋友圈草稿的默认配图"
        >
          <ImageAssetSelect />
        </Form.Item>
      ),
    },
    {
      key: 'assigneeId',
      label: '负责成员',
      type: 'select',
      options: employeeOptions,
      tooltip: '选填；转朋友圈草稿时该成员成为发表人（其在企微客户端确认发表）',
      placeholder: '选择企微成员（选填）',
    },
  ];

  void channel; // 通道选择影响生成与分发行为（服务端按 channel 硬隔离），表单内无需联动渲染
  return <StandardForm form={form} isEdit={isEdit} fields={fields} />;
}

/** 图片素材选择器（数据源：contentAsset.options，仅 IMAGE） */
function ImageAssetSelect(props: { value?: string[]; onChange?: (v: string[]) => void }) {
  const [options, setOptions] = useState<{ value: string; label: string }[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    (getTrpcClient() as any).contentAsset.options
      .query({ type: 'IMAGE' })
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
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <Select
      mode="multiple"
      loading={loading}
      options={options}
      placeholder="先到「素材库」上传图片后在此选用（选填）"
      allowClear
      showSearch
      optionFilterProp="label"
      maxTagCount={3}
      {...props}
    />
  );
}

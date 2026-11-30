import { useEffect, useState } from 'react';
import { Form, Select, Typography } from 'antd';
import { useList } from '@refinedev/core';
import {
  CONTENT_TASK_CHANNELS,
  CONTENT_TASK_CONTENT_TYPES,
  parseContentStyleTextConfig,
  XHS_VISUAL_THEMES,
} from '@meiliclub/shared';
import { StandardForm } from '../../../shared/components/StandardForm';
import type { FieldDefinition, FormProps } from '../../../shared/components/StandardForm';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import { resolveThemeAccent } from '../utils/xhsCardsTemplate';
import type { LooseValue } from '../../../types/api';

const ASSET_TYPE_LABELS: Record<string, string> = { IMAGE: '图片', VIDEO: '视频', DOC: '文档' };

/**
 * 内容任务创建/编辑表单（StandardForm 声明式 + custom 插槽）
 * - 通道决定能力边界：企微朋友圈可转草稿分发；公域通道只产出物料（P3 导出）且禁用客户记忆
 * - 选用素材：图片素材同时作为转朋友圈草稿的默认配图（≤9 张）
 */
export function ContentTaskForm({ form, isEdit }: FormProps) {
  const { result: productResult } = useList({ resource: 'product', pagination: { pageSize: 100 } });
  const productOptions = (productResult?.data ?? []).map((p: LooseValue) => ({
    label: p.name,
    value: p.id,
  }));
  const { result: employeeResult } = useList({
    resource: 'employee',
    pagination: { pageSize: 100 },
  });
  const employeeOptions = (employeeResult?.data ?? []).map((e: LooseValue) => ({
    label: e.name,
    value: e.id,
  }));

  const channel = Form.useWatch('channel', form);
  const contentType = Form.useWatch('contentType', form);

  // 轮播图专属字段：切走 CAROUSEL 时清值（showCondition 只隐藏不清值）
  useEffect(() => {
    if (contentType && contentType !== 'CAROUSEL') {
      form.setFieldValue('styleTemplateId', undefined);
    }
  }, [contentType, form]);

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
      key: 'styleTemplateId',
      label: '风格模板',
      type: 'custom',
      watchDependency: 'contentType',
      showCondition: (v) => v === 'CAROUSEL',
      render: () => (
        <Form.Item
          name="styleTemplateId"
          label="风格模板"
          tooltip="视觉主题 + 文案风格一套选；仅轮播图生成与图片合成生效，重新生成后生效。不选 = 默认基线"
        >
          <StyleTemplateSelect />
        </Form.Item>
      ),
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
    (getTrpcClient() as LooseValue).contentAsset.options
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

interface StyleTemplateOption {
  id: string;
  name: string;
  description?: string | null;
  visualTheme: string;
  previewAssetUrl?: string | null;
  textConfig: unknown;
}

/** 风格模板卡片选择器（数据源：contentStyleTemplate.options；「不选」卡片 = 默认基线，undefined 零回归） */
function StyleTemplateSelect(props: { value?: string; onChange?: (v?: string) => void }) {
  const [options, setOptions] = useState<StyleTemplateOption[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    (getTrpcClient() as LooseValue).contentStyleTemplate.options
      .query()
      .then((rows: StyleTemplateOption[]) => {
        if (cancelled) return;
        setOptions(rows ?? []);
      })
      .catch(() => undefined)
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, []);

  const themeLabel = (visualTheme: string) =>
    XHS_VISUAL_THEMES[visualTheme as keyof typeof XHS_VISUAL_THEMES]?.label ?? visualTheme;

  const cards: { value: string; title: string; subtitle: string }[] = [
    { value: '', title: '不选', subtitle: '默认基线 · 经典蓝' },
    ...options.map((t) => {
      const cfg = parseContentStyleTextConfig(t.textConfig);
      return {
        value: t.id,
        title: t.name,
        subtitle: `${themeLabel(t.visualTheme)} · ${cfg.tone.slice(0, 16)}…`,
      };
    }),
  ];

  return (
    <div
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        gap: 8,
        opacity: loading ? 0.6 : 1,
        pointerEvents: loading ? 'none' : 'auto',
      }}
    >
      {cards.map((c, idx) => {
        const t = idx === 0 ? undefined : options[idx - 1];
        const selected = (props.value ?? '') === c.value;
        return (
          <div
            key={c.value || '__default__'}
            onClick={() => props.onChange?.(c.value === '' ? undefined : c.value)}
            style={{
              display: 'flex',
              flexDirection: 'column',
              width: 150,
              border: `1px solid ${selected ? '#0071E3' : '#d9d9d9'}`,
              borderRadius: 8,
              overflow: 'hidden',
              cursor: 'pointer',
              boxShadow: selected ? '0 0 0 2px rgba(0,113,227,0.15)' : 'none',
            }}
          >
            {t?.previewAssetUrl ? (
              <img
                src={t.previewAssetUrl}
                alt={c.title}
                style={{ width: '100%', height: 84, objectFit: 'cover' }}
              />
            ) : (
              <div
                style={{
                  width: '100%',
                  height: 84,
                  background: `linear-gradient(135deg, ${
                    t ? resolveThemeAccent(t.visualTheme) : '#0071E3'
                  } 0%, ${t ? resolveThemeAccent(t.visualTheme) : '#0071E3'}BB 100%)`,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Typography.Text style={{ color: '#fff', fontSize: 12 }}>
                  {t ? themeLabel(t.visualTheme) : '默认'}
                </Typography.Text>
              </div>
            )}
            <div style={{ padding: '6px 8px' }}>
              <div style={{ fontSize: 13, fontWeight: 600, lineHeight: 1.3 }}>{c.title}</div>
              <Typography.Text
                type="secondary"
                style={{ fontSize: 12 }}
                ellipsis={{ tooltip: c.subtitle }}
              >
                {c.subtitle}
              </Typography.Text>
            </div>
          </div>
        );
      })}
    </div>
  );
}

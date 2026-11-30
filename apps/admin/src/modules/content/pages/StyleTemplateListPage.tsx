import { Image, Tag, Typography } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { XHS_VISUAL_THEMES, parseContentStyleTextConfig } from '@meiliclub/shared';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { StyleTemplateForm } from '../components/StyleTemplateForm';
import { resolveThemeAccent } from '../utils/xhsCardsTemplate';

/** 列表「视觉主题」列取 label（与选择器共用 shared 元数据） */
function themeLabelOf(visualTheme: string): string {
  return XHS_VISUAL_THEMES[visualTheme as keyof typeof XHS_VISUAL_THEMES]?.label ?? visualTheme;
}

/** 兜底色块：无预览图时按主题主色渲染 */
function ThemeSwatch({ visualTheme }: { visualTheme: string }) {
  const accent = resolveThemeAccent(visualTheme);
  return (
    <div
      style={{
        width: 72,
        height: 54,
        borderRadius: 6,
        background: `linear-gradient(135deg, ${accent} 0%, ${accent}CC 100%)`,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Typography.Text style={{ color: '#fff', fontSize: 12 }}>
        {themeLabelOf(visualTheme)}
      </Typography.Text>
    </div>
  );
}

interface StyleTemplateRecord {
  id: string;
  name: string;
  slug?: string | null;
  description?: string | null;
  visualTheme: string;
  textConfig: unknown;
  previewAssetUrl?: string | null;
  status: string;
  isBuiltin?: boolean;
  createdAt: string;
  [key: string]: unknown;
}

const columns: ColumnType<StyleTemplateRecord>[] = [
  {
    title: '预览',
    dataIndex: 'previewAssetUrl',
    key: 'preview',
    width: 120,
    render: (url: string, record: StyleTemplateRecord) =>
      url ? (
        <Image src={url} width={72} height={54} style={{ objectFit: 'cover', borderRadius: 6 }} />
      ) : (
        <ThemeSwatch visualTheme={record.visualTheme} />
      ),
  },
  {
    title: '模板名',
    dataIndex: 'name',
    key: 'name',
    render: (val: string, record: StyleTemplateRecord) => (
      <>
        {val}
        {record.isBuiltin ? (
          <Tag style={{ marginLeft: 8 }} color="blue">
            内置
          </Tag>
        ) : null}
      </>
    ),
  },
  {
    title: '视觉主题',
    dataIndex: 'visualTheme',
    key: 'visualTheme',
    width: 110,
    render: (val: string) => <Tag>{themeLabelOf(val)}</Tag>,
  },
  {
    title: '语气',
    key: 'tone',
    ellipsis: true,
    render: (_: unknown, record: StyleTemplateRecord) => {
      const cfg = parseContentStyleTextConfig(record.textConfig);
      return cfg.tone || <span style={{ color: '#999' }}>-</span>;
    },
  },
  {
    title: '状态',
    dataIndex: 'status',
    key: 'status',
    width: 80,
    render: (val: string) =>
      val === 'ACTIVE' ? <Tag color="green">启用</Tag> : <Tag color="default">停用</Tag>,
  },
  {
    title: '创建时间',
    dataIndex: 'createdAt',
    key: 'createdAt',
    width: 170,
    render: (val: string) => (val ? new Date(val).toLocaleString('zh-CN') : '-'),
  },
];

export function StyleTemplateListPage() {
  return (
    <StandardListPage<StyleTemplateRecord>
      resource="contentStyleTemplate"
      title="风格模板"
      columns={columns}
      formComponent={StyleTemplateForm}
      formWidth={680}
      showDefaultRowActions
      searchFields={[{ field: 'search', placeholder: '搜索模板名/描述' }]}
      filterFields={[
        {
          field: 'status',
          type: 'select',
          placeholder: '状态',
          options: [
            { value: 'ACTIVE', label: '启用' },
            { value: 'ARCHIVED', label: '停用' },
          ],
        },
      ]}
      permissions={{
        create: 'content:create',
        update: 'content:update',
        delete: 'content:delete',
      }}
    />
  );
}

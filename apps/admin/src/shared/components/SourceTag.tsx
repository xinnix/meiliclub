import type { CSSProperties } from 'react';
import { Tag, Tooltip } from 'antd';
import { CloudSyncOutlined, DesktopOutlined } from '@ant-design/icons';

export type SourceTagSource = 'mono' | 'itemcode' | 'local';

export interface SourceTagProps {
  source: SourceTagSource;
  /** 源端主键（如 Store.externalId），附在文案后展示（#id） */
  externalId?: number | string | null;
  tooltip?: string;
  style?: CSSProperties;
}

const LABEL_BY_SOURCE: Record<SourceTagSource, string> = {
  mono: 'Mono 同步',
  itemcode: '一物一码同步',
  local: '本地手工',
};

const COLOR_BY_SOURCE: Record<SourceTagSource, string> = {
  mono: 'purple',
  itemcode: 'geekblue',
  local: 'default',
};

const TOOLTIP_BY_SOURCE: Record<SourceTagSource, string> = {
  mono: '由上游 Mono 主数据同步维护；MONO 模式下后台只读',
  itemcode: '由一物一码中台同步维护；MONO 模式下后台只读',
  local: '本地手工维护，可在管理后台编辑',
};

/** 表格/表单内通用数据来源标签：Mono 同步 / 一物一码同步 / 本地手工 */
export function SourceTag({ source, externalId, tooltip, style }: SourceTagProps) {
  const label = LABEL_BY_SOURCE[source];
  return (
    <Tooltip title={tooltip ?? TOOLTIP_BY_SOURCE[source]}>
      <Tag
        icon={source === 'local' ? <DesktopOutlined /> : <CloudSyncOutlined />}
        color={COLOR_BY_SOURCE[source]}
        style={{ marginInlineEnd: 0, ...style }}
      >
        {label}
        {externalId != null && externalId !== '' ? ` #${externalId}` : ''}
      </Tag>
    </Tooltip>
  );
}

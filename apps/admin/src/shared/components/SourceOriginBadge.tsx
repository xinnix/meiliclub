import type { CSSProperties, ReactNode } from 'react';
import { Tag, Tooltip } from 'antd';
import { CloudSyncOutlined } from '@ant-design/icons';
import { ADMIN_BRAND_COLORS } from '../theme/adminTheme';

export interface SourceOriginBadgeProps {
  /** 数据来源标识：一物一码中台 / Mono 主数据 / 本地手工 */
  source: 'itemcode' | 'mono' | 'local';
  /** 可选：最近同步时间（源端更新时间或本地同步时间） */
  syncedAt?: string | Date | null;
  /** 可选：自定义标签文字，默认「来源：一物一码中台」 */
  label?: string;
  /** 可选：自定义提示文案 */
  tooltip?: ReactNode;
  style?: CSSProperties;
}

const DEFAULT_TOOLTIP_BY_SOURCE: Record<SourceOriginBadgeProps['source'], string> = {
  itemcode: '基础主档由一物一码后台同步，新增、停用、迁属请在一物一码后台维护',
  mono: '主数据由上游 Mono 同步维护，后台只读；请到 Mono 修改，或将主数据托管模式切回 LOCAL',
  local: '本地手工维护，可在管理后台直接编辑',
};

const DEFAULT_LABEL_BY_SOURCE: Record<SourceOriginBadgeProps['source'], string> = {
  itemcode: '来源：一物一码中台',
  mono: '来源：Mono 同步',
  local: '来源：本地手工',
};

function formatSyncedAt(value: string | Date | null | undefined): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

/**
 * 中台数据来源徽标（Phase 2）：
 * 用于一物一码同步视图的页头或卡片顶部，明确标识数据主权与维护入口。
 */
export function SourceOriginBadge({
  source,
  syncedAt,
  label,
  tooltip,
  style,
}: SourceOriginBadgeProps) {
  const formattedSyncedAt = formatSyncedAt(syncedAt);
  const resolvedLabel = label ?? DEFAULT_LABEL_BY_SOURCE[source];
  const resolvedTooltip = tooltip ?? (
    <div>
      <div>{DEFAULT_TOOLTIP_BY_SOURCE[source]}</div>
      {formattedSyncedAt && (
        <div style={{ marginTop: 4, opacity: 0.85, fontSize: 12 }}>
          最近同步：{formattedSyncedAt}
        </div>
      )}
    </div>
  );

  return (
    <Tooltip title={resolvedTooltip}>
      <Tag
        icon={<CloudSyncOutlined />}
        style={{
          marginInlineEnd: 0,
          borderRadius: 999,
          paddingInline: 10,
          backgroundColor: ADMIN_BRAND_COLORS.primaryBg,
          borderColor: 'rgba(110, 75, 196, 0.28)',
          color: ADMIN_BRAND_COLORS.primary,
          fontWeight: 500,
          cursor: 'help',
          ...style,
        }}
      >
        {resolvedLabel}
        {formattedSyncedAt && (
          <span style={{ marginLeft: 6, fontWeight: 400, opacity: 0.78, fontSize: 12 }}>
            · {formattedSyncedAt}
          </span>
        )}
      </Tag>
    </Tooltip>
  );
}

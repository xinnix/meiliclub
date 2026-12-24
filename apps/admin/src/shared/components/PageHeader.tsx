import type { CSSProperties, ReactNode } from 'react';
import { Space, Typography } from 'antd';

export interface PageHeaderProps {
  title: ReactNode;
  subtitle?: ReactNode;
  badge?: ReactNode;
  extra?: ReactNode;
  style?: CSSProperties;
}

/**
 * 管理端统一页头原语：
 * 20px 半粗标题 + 可选徽标/Tag + 副标题 + 右侧操作区，配合浅灰画布使用。
 */
export function PageHeader({ title, subtitle, badge, extra, style }: PageHeaderProps) {
  return (
    <div
      style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: subtitle ? 'flex-start' : 'center',
        flexWrap: 'wrap',
        gap: 12,
        marginBottom: 16,
        ...style,
      }}
    >
      <div style={{ minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <h1
            style={{
              margin: 0,
              fontSize: 20,
              fontWeight: 600,
              lineHeight: '28px',
              color: '#1F1B2E',
            }}
          >
            {title}
          </h1>
          {badge}
        </div>
        {subtitle && (
          <Typography.Text
            type="secondary"
            style={{ display: 'block', marginTop: 4, fontSize: 13, lineHeight: '20px' }}
          >
            {subtitle}
          </Typography.Text>
        )}
      </div>
      {extra && <Space wrap>{extra}</Space>}
    </div>
  );
}

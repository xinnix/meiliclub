import { Typography } from 'antd';
import { CopyOutlined } from '@ant-design/icons';
import { DISPLAY_CALLBACK_TEMPLATES } from '@meiliclub/shared';

/** 需在第三方平台填写的回调 URL（点击复制），按分组过滤展示 */
export const CallbackUrlBox = ({ group, apiOrigin }: { group: string; apiOrigin: string }) => {
  const urls = DISPLAY_CALLBACK_TEMPLATES.filter((t) => t.group === group).map((t) => ({
    ...t,
    url: apiOrigin ? `${apiOrigin.replace(/\/+$/, '')}${t.path}` : '',
  }));
  if (urls.length === 0) return null;

  return (
    <div style={{ marginTop: 8, padding: 12, background: '#fafafa', borderRadius: 6 }}>
      <Typography.Text strong style={{ fontSize: 13 }}>
        需在第三方平台填写的回调 URL（点击复制）
      </Typography.Text>
      <div style={{ marginTop: 8 }}>
        {urls.map((c) => (
          <div key={c.key} style={{ marginBottom: 6 }}>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {c.label}（{c.whereToFill}）：
            </Typography.Text>
            <br />
            {c.url ? (
              <Typography.Text copyable={{ icon: <CopyOutlined /> }} code>
                {c.url}
              </Typography.Text>
            ) : (
              <Typography.Text type="warning" style={{ fontSize: 12 }}>
                请先在「基础与存储」页填写公网 API 地址
              </Typography.Text>
            )}
          </div>
        ))}
      </div>
    </div>
  );
};

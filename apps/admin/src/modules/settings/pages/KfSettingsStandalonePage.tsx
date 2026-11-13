import { Alert } from 'antd';
import { SettingsStateProvider } from '../components/SettingsStateProvider';
import { KfSettingsPage } from './KfSettingsPage';

/**
 * 客服设置独立页（客服与销售 → 客服设置，/kf/settings）。
 *
 * 微信客服整组参数（接入凭据 + 接待策略）从平台参数迁来的业务页；
 * 数据层复用 SettingsStateProvider，groupKeys 裁剪到 kf + base
 * （base 仅取 PUBLIC_API_URL 派生回调 URL 展示；无 base 读权限时同样降级为仅路径展示）。
 */
export const KfSettingsStandalonePage = () => (
  <SettingsStateProvider groupKeys={['kf', 'base']}>
    <div style={{ maxWidth: 860, margin: '0 auto' }}>
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
        message="客服设置保存在数据库中，修改保存后即时生效，无需重启服务。留空表示不修改敏感项。"
      />
      <KfSettingsPage />
    </div>
  </SettingsStateProvider>
);

import { Divider, Space, Typography } from 'antd';
import { isSuperAdminUser } from '@meiliclub/shared';
import { useAuth } from '../../../shared/auth';
import { ItemcodeSyncStatusPage } from '../../itemcode';
import { GroupCards } from '../components/GroupCards';

/**
 * 一物一码对接（/settings/itemcode）：
 * 合并一物一码对接参数（itemcode 域）与同步探测/手动同步控制台（原 /itemcode/sync）。
 */
export const ItemcodeSettingsPage = () => {
  const { user } = useAuth();
  const canSyncStatus =
    isSuperAdminUser(user) || (user?.permissions ?? []).includes('itemcode:read');

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <GroupCards tabKey="itemcode" />
      {canSyncStatus && (
        <>
          <Divider orientation="left" orientationMargin={0} style={{ margin: '4px 0' }}>
            <Typography.Text strong>凭据自检与字典同步控制台</Typography.Text>
          </Divider>
          <ItemcodeSyncStatusPage />
        </>
      )}
    </Space>
  );
};

import { useSearchParams } from 'react-router-dom';
import { Tabs } from 'antd';
import { LiveCodeListPage } from '../LiveCodeListPage';
import { StoreLiveCodeBatchPage } from './StoreLiveCodeBatchPage';

type TabKey = 'store' | 'wecom';

/**
 * 活码页：两 Tab 聚合
 * - 门店活码（默认在前）：批量预检/生成/重试，已绑定门店可查看二维码
 * - 企微活码：手工企微联系我活码 CRUD
 */
export function LiveCodesPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const tab: TabKey = searchParams.get('tab') === 'wecom' ? 'wecom' : 'store';

  return (
    <div style={{ padding: '16px 24px 0' }}>
      <Tabs
        activeKey={tab}
        destroyInactiveTabPane
        onChange={(key) => setSearchParams({ tab: key }, { replace: true })}
        items={[
          { key: 'store', label: '门店活码', children: <StoreLiveCodeBatchPage /> },
          { key: 'wecom', label: '企微活码', children: <LiveCodeListPage /> },
        ]}
      />
    </div>
  );
}

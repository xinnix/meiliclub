import { PageHeader } from '../../../shared/components';
import StoreHealthPanel, { HEALTH_SCOPE_NOTE } from '../components/StoreHealthPanel';

/**
 * 门店健康度独立页（/store-health）：
 * 承接原经营看板内嵌的「门店健康」大面板，支持 URL `?grade=RED|YELLOW|GREEN` 分档筛选。
 */
export function StoreHealthPage() {
  return (
    <div>
      <PageHeader
        title="门店健康度"
        subtitle={`五维经营信号日快照（引流 / 到店 / 业绩 / 团队 / 顾客）；口径：${HEALTH_SCOPE_NOTE}`}
      />
      <StoreHealthPanel />
    </div>
  );
}

export default StoreHealthPage;

import { AuditOutlined, CreditCardOutlined, FileDoneOutlined } from '@ant-design/icons';
import { StandardTabbedPage } from '../../../shared/components';
import { LedgerListPage } from './LedgerListPage';
import { SettlementBatchListPage } from './SettlementBatchListPage';
import { StoreSettlementRecordsTab } from '../../channel/pages/StoreVisitListPage';

/**
 * 记账与对账聚合页（/settlement/ledgers）：
 * 聚合三方记账流水 / 到店券应结凭证 / 批量分账 3 个 Tab。
 */
export function LedgersHubPage() {
  return (
    <StandardTabbedPage
      title="记账与对账"
      subtitle="统一核对品牌/经销商/门店三方记账流水、到店券核销应结凭证与结算批次（批量分账）"
      tabs={[
        {
          key: 'ledgers',
          label: '三方记账流水',
          icon: <CreditCardOutlined />,
          permission: 'settlement:read',
          children: <LedgerListPage />,
        },
        {
          key: 'store-settlements',
          label: '到店券应结凭证',
          icon: <FileDoneOutlined />,
          permission: 'channel:read',
          children: <StoreSettlementRecordsTab />,
        },
        {
          key: 'statements',
          label: '批量分账',
          icon: <AuditOutlined />,
          permission: 'settlement:read',
          children: <SettlementBatchListPage />,
        },
      ]}
    />
  );
}

import { Alert, Button, Space, Typography } from 'antd';
import { useNavigate } from 'react-router-dom';
import { isSuperAdminUser } from '@meiliclub/shared';
import { useAuth } from '../../../shared/auth';
import { GroupCards } from '../components/GroupCards';
import { WepayGroupCard, WepaySpGroupCard } from './payment-group-cards';

/** 支付设置相关的运营入口（按页面本身权限显隐，避免展示跳不过去的入口） */
const PAYMENT_ENTRIES = [
  { path: '/merchants', label: '商户进件', permission: 'merchant:read' },
  { path: '/settlement/rules', label: '分账规则', permission: 'settlement:read' },
  { path: '/settlement/ledgers', label: '记账流水', permission: 'settlement:read' },
  { path: '/settlement/statements', label: '对账单', permission: 'settlement:read' },
  { path: '/settlement/profit-sharing', label: '分账执行', permission: 'settlement:read' },
] as const;

const PaymentTabNotice = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const owned = user?.permissions ?? [];
  const canSee = (permission: string) => isSuperAdminUser(user) || owned.includes(permission);
  const entries = PAYMENT_ENTRIES.filter((e) => canSee(e.permission));

  return (
    <Alert
      type="info"
      showIcon
      style={{ marginBottom: 16 }}
      message="直连（direct）与服务商（partner）二选一，凭据只需配一套"
      description={
        <>
          <div>
            支付接入模式 WX_PAY_MODE 默认
            direct：在「直连商户凭据（direct）」段填写普通商户凭据；切到 partner
            时直接复用下方「微信支付（服务商）」组的 WX_PAY_SP_*
            凭据，无需重复填写直连凭据（WX_PAY_MCH_ID / WX_PAY_API_KEY / 证书）。
          </div>
          <div style={{ marginTop: 4 }}>
            订单收款方模式 WX_PAY_COLLECT_MODE 仅 partner 模式生效（direct 模式按 BRAND 处理）；回调
            URL 由「基础与存储」页的公网 API 地址自动派生。
          </div>
          {entries.length > 0 && (
            <Space wrap size={8} style={{ marginTop: 8 }}>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                相关运营入口：
              </Typography.Text>
              {entries.map((entry) => (
                <Button
                  key={entry.path}
                  size="small"
                  type="link"
                  style={{ padding: 0 }}
                  onClick={() => navigate(entry.path)}
                >
                  {entry.label}
                </Button>
              ))}
            </Space>
          )}
        </>
      }
    />
  );
};

/** 支付设置：微信支付直连 / 服务商凭据与特约商户进件（2026-12-20 自微信生态拆出独立 Tab） */
export const PaymentSettingsPage = () => (
  <GroupCards
    tabKey="payment"
    notices={<PaymentTabNotice />}
    overrides={{
      wepay: WepayGroupCard,
      wepay_sp: WepaySpGroupCard,
    }}
  />
);

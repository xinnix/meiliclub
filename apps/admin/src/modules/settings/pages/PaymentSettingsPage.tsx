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
  { path: '/settlement/ledgers?tab=statements', label: '批量分账', permission: 'settlement:read' },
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
      message="支付设置按模式分三块：模式设置（公共）/ 直连模式参数（direct）/ 服务商模式参数（partner）"
      description={
        <>
          <div>
            「模式设置」段（含回调地址、高级与兼容）为两种模式公共配置；接入模式 WX_PAY_MODE=direct
            时只显示「直连模式参数」，=partner
            时只显示「服务商模式参数」（含「微信支付（服务商）」组的凭据、特约商户进件与进件回调）。切换模式即时显隐，已填写的隐藏字段不会丢失。
          </div>
          <div style={{ marginTop: 4 }}>
            订单收款主体由分账规则（资金进入主体）按商品/类目命中决定，仅 partner 模式生效（direct
            模式恒为品牌户；未命中规则一律品牌收款）；回调 URL 由「基础与存储」页的公网 API
            地址自动派生。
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

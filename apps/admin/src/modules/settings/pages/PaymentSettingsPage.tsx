import { Alert, Button, Space, Tag, Typography } from 'antd';
import { useNavigate } from 'react-router-dom';
import { isSuperAdminUser } from '@meiliclub/shared';
import { useAuth } from '../../../shared/auth';
import { GroupCards } from '../components/GroupCards';
import { useSettings } from '../components/useSettings';
import type { GroupState } from '../types';
import {
  requiredPaymentFieldKeys,
  resolveBrandSharing,
  resolvePaymentMode,
} from '../payment-sections';
import { ProfitSharingPaymentCard, WepayGroupCard, WepaySpGroupCard } from './payment-group-cards';

/** 支付设置相关的运营入口（按页面本身权限显隐，避免展示跳不过去的入口） */
const PAYMENT_ENTRIES = [
  { path: '/merchants', label: '商户进件', permission: 'merchant:read' },
  { path: '/settlement/rules', label: '分账规则', permission: 'settlement:read' },
  { path: '/settlement/ledgers', label: '记账流水', permission: 'settlement:read' },
  { path: '/settlement/ledgers?tab=statements', label: '批量分账', permission: 'settlement:read' },
  { path: '/settlement/profit-sharing', label: '分账执行', permission: 'settlement:read' },
] as const;

const PAYMENT_GROUP_KEYS = ['wepay', 'wepay_sp', 'profit_sharing'] as const;

const effectiveFieldValue = (
  groups: GroupState[],
  edits: Record<string, string>,
  key: string,
): string => {
  if (edits[key] !== undefined) return String(edits[key] ?? '').trim();
  const field = groups.flatMap((g) => g.fields).find((f) => f.key === key);
  if (!field) return '';
  if (field.isSecret) return field.isSet ? 'set' : '';
  return String(field.value ?? field.defaultValue ?? '').trim();
};

const PaymentTabNotice = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { groups, edits } = useSettings();
  const owned = user?.permissions ?? [];
  const canSee = (permission: string) => isSuperAdminUser(user) || owned.includes(permission);
  const entries = PAYMENT_ENTRIES.filter((e) => canSee(e.permission));

  const paymentGroups = groups.filter((g) =>
    (PAYMENT_GROUP_KEYS as readonly string[]).includes(g.key),
  );
  const mode = resolvePaymentMode(paymentGroups, edits);
  const brandSharing = resolveBrandSharing(paymentGroups, edits);
  const subMchId = effectiveFieldValue(paymentGroups, edits, 'WX_PAY_SUB_MCH_ID');

  const modeLabel = mode === 'partner' ? '服务商模式（partner）' : '直连普通商户（direct）';
  const sharingLabel =
    mode !== 'partner'
      ? '未启用（分账仅 partner 模式支持）'
      : brandSharing
        ? '连锁品牌分账（/v3/brand/profitsharing/*）'
        : '普通服务商分账（/v3/profitsharing/*）';

  const allFields = paymentGroups.flatMap((g) => g.fields);
  const pendingRequired = requiredPaymentFieldKeys(mode, brandSharing)
    .filter((key) => !effectiveFieldValue(paymentGroups, edits, key))
    .map((key) => allFields.find((f) => f.key === key)?.label ?? key);

  return (
    <Alert
      type={pendingRequired.length > 0 ? 'warning' : 'info'}
      showIcon
      style={{ marginBottom: 16 }}
      message="配置概览"
      description={
        <>
          <div>
            当前接入模式：<Typography.Text strong>{modeLabel}</Typography.Text>
            {'　'}收款子商户：<Typography.Text strong>{subMchId || '未配置'}</Typography.Text>
            {mode === 'partner' && brandSharing && (
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                （品牌主商户号 brand_mchid）
              </Typography.Text>
            )}
            {'　'}分账模式：<Typography.Text strong>{sharingLabel}</Typography.Text>
          </div>
          <div style={{ marginTop: 4 }}>
            待补必填项：
            {pendingRequired.length > 0 ? (
              <Space size={4} wrap>
                {pendingRequired.map((label) => (
                  <Tag key={label} color="warning" style={{ marginInlineEnd: 0 }}>
                    {label}
                  </Tag>
                ))}
              </Space>
            ) : (
              <Typography.Text type="success">无</Typography.Text>
            )}
          </div>
          <div style={{ marginTop: 8 }}>
            分区说明：A 接入模式与凭据（模式/AppID + 直连或服务商凭据）；B
            分账模式（连锁品牌分账开关 + 分账引擎参数，仅 partner）；C 特约商户进件（仅
            partner，两种分账共用同一进件表单无额外字段）；D
            回调地址与高级。切换模式或分账开关即时显隐，已填写的隐藏字段不会丢失。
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

/** 支付设置：微信支付直连 / 服务商凭据、分账模式与特约商户进件 */
export const PaymentSettingsPage = () => (
  <GroupCards
    tabKey="payment"
    notices={<PaymentTabNotice />}
    overrides={{
      wepay: WepayGroupCard,
      wepay_sp: WepaySpGroupCard,
      profit_sharing: ProfitSharingPaymentCard,
    }}
  />
);

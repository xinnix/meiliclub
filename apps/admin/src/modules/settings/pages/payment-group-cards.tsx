import { SettingGroupCard } from '../components/SettingGroupCard';
import { useSettings } from '../components/useSettings';
import type { GroupState } from '../types';
import {
  applyPaymentFieldCopy,
  resolveBrandSharing,
  resolvePaymentMode,
  visiblePaymentSections,
} from '../payment-sections';

/**
 * 支付设置（微信支付组）：按当前接入模式与连锁品牌分账开关渲染分区：
 * A 接入模式与凭据 / B 分账模式 / D 回调地址与高级。
 * WX_PAY_SUB_MCH_ID 的文案随品牌分账开关在「收款子商户号 / 品牌主商户号」间切换。
 */
export const WepayGroupCard = (group: GroupState) => {
  const { groups, edits } = useSettings();
  const effectiveGroups = groups.length > 0 ? groups : [group];
  const mode = resolvePaymentMode(effectiveGroups, edits);
  const brandSharing = resolveBrandSharing(effectiveGroups, edits);
  return (
    <SettingGroupCard
      group={applyPaymentFieldCopy(group, brandSharing)}
      sections={visiblePaymentSections('wepay', mode, brandSharing)}
    />
  );
};

/** 支付设置（服务商组）：仅 partner 模式显示；直接模式整卡隐藏 */
export const WepaySpGroupCard = (group: GroupState) => {
  const { groups, edits } = useSettings();
  const effectiveGroups = groups.length > 0 ? groups : [group];
  const mode = resolvePaymentMode(effectiveGroups, edits);
  if (mode !== 'partner') return null;
  const brandSharing = resolveBrandSharing(effectiveGroups, edits);
  return (
    <SettingGroupCard
      group={applyPaymentFieldCopy(group, brandSharing)}
      sections={visiblePaymentSections('wepay_sp', mode, brandSharing)}
    />
  );
};

/** 分账引擎参数（profit_sharing 组，已迁入 payment 域）：仅 partner 模式显示 */
export const ProfitSharingPaymentCard = (group: GroupState) => {
  const { groups, edits } = useSettings();
  const effectiveGroups = groups.length > 0 ? groups : [group];
  const mode = resolvePaymentMode(effectiveGroups, edits);
  if (mode !== 'partner') return null;
  const brandSharing = resolveBrandSharing(effectiveGroups, edits);
  return (
    <SettingGroupCard
      group={group}
      sections={visiblePaymentSections('profit_sharing', mode, brandSharing)}
    />
  );
};

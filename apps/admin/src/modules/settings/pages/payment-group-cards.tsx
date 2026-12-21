import { SettingGroupCard } from '../components/SettingGroupCard';
import { useSettings } from '../components/useSettings';
import type { GroupState } from '../types';
import { resolvePaymentMode, visiblePaymentSections } from '../payment-sections';

/** 支付设置（微信支付组）：公共模式设置常显 + 直连/服务商参数按表单当前 WX_PAY_MODE 互斥显示 */
export const WepayGroupCard = (group: GroupState) => {
  const { groups, edits } = useSettings();
  const mode = resolvePaymentMode(groups.length > 0 ? groups : [group], edits);
  return <SettingGroupCard group={group} sections={visiblePaymentSections('wepay', mode)} />;
};

/** 支付设置（服务商组）：全部字段仅 partner 模式需要；direct 模式整卡隐藏（不渲染） */
export const WepaySpGroupCard = (group: GroupState) => {
  const { groups, edits } = useSettings();
  if (resolvePaymentMode(groups, edits) !== 'partner') return null;
  return (
    <SettingGroupCard group={group} sections={visiblePaymentSections('wepay_sp', 'partner')} />
  );
};

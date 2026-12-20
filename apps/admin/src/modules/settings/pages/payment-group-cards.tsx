import { SettingGroupCard } from '../components/SettingGroupCard';
import type { GroupState } from '../types';
import { PAYMENT_GROUP_SECTIONS } from '../payment-sections';

/** 微信支付（system 分组）：模式/直连凭据/回调/兼容四段，同一后端分组一次保存 */
export const WepayGroupCard = (group: GroupState) => (
  <SettingGroupCard group={group} sections={PAYMENT_GROUP_SECTIONS.wepay} />
);

/** 微信支付（服务商 system 分组）：服务商凭据/特约商户进件/回调三段 */
export const WepaySpGroupCard = (group: GroupState) => (
  <SettingGroupCard group={group} sections={PAYMENT_GROUP_SECTIONS['wepay_sp']} />
);

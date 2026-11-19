import { GroupCards } from '../components/GroupCards';
import { KfAccessGroupCard, KfStrategyGroupCard } from './KfSettingsPage';

/** 微信生态：小程序、微信支付、企微主应用、微信客服（接入+接待策略）、企微侧边栏 */
export const WechatSettingsPage = () => (
  <GroupCards
    tabKey="wechat"
    overrides={{
      kf_access: () => <KfAccessGroupCard />,
      kf_strategy: () => <KfStrategyGroupCard />,
    }}
  />
);

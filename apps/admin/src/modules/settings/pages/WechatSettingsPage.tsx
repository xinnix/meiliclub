import { GroupCards } from '../components/GroupCards';
import { KfAccessGroupCard } from './kf-group-cards';

/**
 * 微信与企微（/settings/wechat）：
 * 合并原「微信生态」（channel 域：小程序/企微主应用/侧边栏）与「客服接待」（kf 域：微信客服凭据与策略）。
 */
export const WechatSettingsPage = () => (
  <GroupCards tabKey="wechat" overrides={{ kf_access: () => <KfAccessGroupCard /> }} />
);

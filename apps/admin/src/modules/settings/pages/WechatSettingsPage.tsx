import { GroupCards, WechatTabNotice } from '../components/GroupCards';

/** 微信生态：小程序、微信支付、企微主应用、企微侧边栏的接入凭据 */
export const WechatSettingsPage = () => <GroupCards tabKey="wechat" notice={<WechatTabNotice />} />;

import { AiTabNotice, GroupCards, WechatTabNotice } from '../components/GroupCards';
import { KfAccessGroupCard } from './KfSettingsPage';

/** 系统参数：接入凭据/地址类，一次配好不再改动（部署期配置） */
export const SystemSettingsPage = () => (
  <GroupCards
    kind="system"
    notices={
      <>
        <WechatTabNotice />
        <AiTabNotice />
      </>
    }
    overrides={{ kf_access: () => <KfAccessGroupCard /> }}
  />
);

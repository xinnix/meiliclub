import { SettingGroupCard } from '../components/SettingGroupCard';
import { CallbackUrlBox } from '../components/CallbackUrlBox';
import { useSettings } from '../components/useSettings';

/** 微信客服接入（系统参数）：凭据（Secret 与回调 Token/EncodingAESKey 均支持「继承主应用」显式态）+ 回调 URL 展示 */
export const KfAccessGroupCard = () => {
  const { groups, publicOrigin } = useSettings();
  const group = groups.find((g) => g.key === 'kf_access');
  if (!group) return null;
  return (
    <SettingGroupCard
      group={group}
      extraContent={<CallbackUrlBox group="kf_access" apiOrigin={publicOrigin} />}
    />
  );
};

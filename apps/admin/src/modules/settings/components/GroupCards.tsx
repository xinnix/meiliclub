import { TAB_GROUPS } from '../constants';
import { useSettings } from '../components/SettingsLayout';
import { SettingGroupCard } from '../components/SettingGroupCard';

/** 按子页渲染其所属分组卡片（普通子页通用：base / wechat / ai / business） */
export const GroupCards = ({ tabKey }: { tabKey: string }) => {
  const { groups } = useSettings();
  return (
    <>
      {(TAB_GROUPS[tabKey] ?? []).map((key) => {
        const group = groups.find((g) => g.key === key);
        return group ? <SettingGroupCard key={key} group={group} /> : null;
      })}
    </>
  );
};

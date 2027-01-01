import { GroupCards } from '../components/GroupCards';

/**
 * 主数据托管模式（/settings/masterdata）：
 * 总开关 MASTER_DATA_SOURCE（LOCAL / MONO）+ 分域覆盖；masterdata 配置域独立授权（默认仅超管可见）。
 */
export const MasterdataSettingsPage = () => (
  <GroupCards
    tabKey="masterdata"
    notices={
      <div style={{ marginBottom: 4 }}>
        主数据托管模式默认 LOCAL（本地手工维护，对现有环境零影响）；切换为 MONO 后对应域由上游 Mono
        同步、后台只读，保存后即时生效。分域选「继承总模式」跟随总开关，选 LOCAL/MONO 单独覆盖。
      </div>
    }
  />
);

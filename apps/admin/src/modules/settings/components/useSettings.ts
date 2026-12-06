import { createContext, useContext } from 'react';
import type { Edits, GroupState } from '../types';

export interface SettingsContextValue {
  groups: GroupState[];
  edits: Edits;
  /** 首次加载/重载进行中 */
  loading: boolean;
  /** 正在保存的分组 key（用于按钮 loading） */
  savingGroup: string | null;
  setEdit: (key: string, value: string) => void;
  saveGroup: (groupKey: string) => Promise<void>;
  /** 清除已存配置值（恢复 SETTING_KEY_FALLBACKS 软回退继承），成功后重载该组视图 */
  clearSetting: (groupKey: string, key: string) => Promise<void>;
  reload: () => Promise<void>;
  /** base 分组的 PUBLIC_API_URL（拼接回调 URL 展示用） */
  publicOrigin: string;
}

export const SettingsContext = createContext<SettingsContextValue | null>(null);

export const useSettings = () => {
  const ctx = useContext(SettingsContext);
  if (!ctx) throw new Error('useSettings 必须在 SettingsStateProvider 内使用');
  return ctx;
};

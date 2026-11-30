import type { PreferenceQuestionKey } from '@meiliclub/shared';
import { MULTI_PREFERENCE_KEYS } from '@meiliclub/shared';

/** 四题池 key → 管理端展示徽标（题型与小程序引导页一一对应，映射写死） */
export const PREFERENCE_KEY_META: Record<PreferenceQuestionKey, { badge: string; color: string }> =
  {
    favorites: { badge: '偏好·多选', color: 'magenta' },
    taboo: { badge: '禁忌·多选', color: 'red' },
    budgetYuan: { badge: '预算·单选', color: 'gold' },
    cycleDays: { badge: '周期·单选', color: 'cyan' },
  };

/** 多选题 key（选项词库）；其余为单选档位题（shared MULTI_PREFERENCE_KEYS 的类型收窄版判断） */
export function isMultiPreferenceKey(key: PreferenceQuestionKey): boolean {
  return (MULTI_PREFERENCE_KEYS as readonly string[]).includes(key);
}

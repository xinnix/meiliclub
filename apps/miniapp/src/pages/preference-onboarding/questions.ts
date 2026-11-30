/**
 * 偏好引导问答题目（引导页与档案页编辑共用）。
 * 写入 UserServiceProfile.preferences（shared UserServicePreferencesSchema）。
 *
 * 题集动态化：出厂默认题集与 @meiliclub/shared 的 DEFAULT_PREFERENCE_QUESTIONS 保持同步
 * （运行时值 import）；管理端可在平台参数（MINIAPP_PREFERENCE_QUESTIONS）配置，
 * C 端经 GET /service-desk/preference-questions 拉取（仅启用题、保序），失败回落 DEFAULT_QUESTIONS。
 */
import type {
  PreferenceQuestionDef,
  PreferenceQuestionKey,
  PreferenceTier,
} from '@meiliclub/shared'
import { DEFAULT_PREFERENCE_QUESTIONS, MULTI_PREFERENCE_KEYS } from '@meiliclub/shared'

export type { PreferenceQuestionDef, PreferenceQuestionKey, PreferenceTier }

/** 出厂默认题集（派生自 @meiliclub/shared DEFAULT_PREFERENCE_QUESTIONS，深拷贝防外部误改） */
export const DEFAULT_QUESTIONS: PreferenceQuestionDef[] =
  DEFAULT_PREFERENCE_QUESTIONS.questions.map((q) => ({
    ...q,
    options: q.options ? [...q.options] : undefined,
    tiers: q.tiers ? [...q.tiers] : undefined,
  }))

/** 多选题（选项词库：favorites/taboo）判断；其余为单选档位题 */
export function isMultiQuestion(key: string): boolean {
  return (MULTI_PREFERENCE_KEYS as readonly string[]).includes(key)
}

/** 偏好摘要（档案卡展示用）；空数组/空值返回 null（调用方跳过该行） */
export function summarizePreferenceValue(key: string, value: unknown): string | null {
  if (isMultiQuestion(key)) {
    const arr = value as string[] | undefined
    return arr?.length ? arr.join('、') : null
  }
  if (key === 'budgetYuan') return value != null ? `${value} 元内` : null
  if (key === 'cycleDays') return value != null ? `约 ${value} 天` : null
  return null
}

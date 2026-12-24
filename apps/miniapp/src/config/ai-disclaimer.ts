/**
 * 小程序端 AI 生成内容显著标识经文（微信审核「AI 生成内容标识不清晰」整改）。
 * - 每个文案均含「人工智能（AI）生成」与「仅供参考」；配合 AiContentNotice 徽章「AI生成」。
 * - 服务端 assistant/skin 接口未下发 aiGenerated/disclaimer 字段，统一用本文件常量；
 *   若未来接口下发字段，消费方优先服务端文案、回落本常量。
 * - 口径对齐 @meiliclub/shared 的 AI_CONTENT_DISCLAIMER（补充「请注意甄别」显著提示）。
 */

/** 显著标识徽章文案（字面含「AI生成」） */
export const AI_CONTENT_BADGE = 'AI生成'

/** 问小芬（AI 助手）对话页 / 底部抽屉常驻标识 */
export const AI_ASSISTANT_DISCLAIMER = '本服务由人工智能（AI）生成内容，仅供参考，请注意甄别'

/** AI 测肤入口页 / 拍照评估过程标识 */
export const AI_SKIN_DISCLAIMER = '本服务由人工智能（AI）生成测肤结果，仅供参考，请注意甄别'

/** AI 测肤报告页顶部标识 */
export const AI_SKIN_REPORT_DISCLAIMER = '本报告由人工智能（AI）生成，仅供参考，请注意甄别'

/** AI 测肤报告推荐区标识 */
export const AI_SKIN_RECOMMEND_DISCLAIMER = '以下推荐由人工智能（AI）生成，仅供参考，请注意甄别'

/** 测肤记录列表标识（记录摘要来自 AI 报告） */
export const AI_SKIN_RECORD_DISCLAIMER = '测肤报告由人工智能（AI）生成，仅供参考，请注意甄别'

/** 顾问服务动态标识（正文可能来自 AI 生成的跟进话术） */
export const AI_ADVISOR_REMINDER_DISCLAIMER = '该内容可能由人工智能（AI）生成，仅供参考，请注意甄别'

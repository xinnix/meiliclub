/**
 * AI 标识文案单测：微信审核要求文案字面含「AI生成」或「人工智能生成」及「仅供参考」含义，
 * 徽章字面含「AI生成」。新增 AI 内容面时在此登记文案。
 */
import { describe, expect, it } from 'vitest'
import {
  AI_ADVISOR_REMINDER_DISCLAIMER,
  AI_ASSISTANT_DISCLAIMER,
  AI_CONTENT_BADGE,
  AI_SKIN_DISCLAIMER,
  AI_SKIN_RECOMMEND_DISCLAIMER,
  AI_SKIN_RECORD_DISCLAIMER,
  AI_SKIN_REPORT_DISCLAIMER,
} from './ai-disclaimer'

const DISCLAIMERS = {
  AI_ASSISTANT_DISCLAIMER,
  AI_SKIN_DISCLAIMER,
  AI_SKIN_REPORT_DISCLAIMER,
  AI_SKIN_RECOMMEND_DISCLAIMER,
  AI_SKIN_RECORD_DISCLAIMER,
  AI_ADVISOR_REMINDER_DISCLAIMER,
}

describe('ai 生成内容标识文案', () => {
  it('徽章字面包含「AI生成」', () => {
    expect(AI_CONTENT_BADGE).toContain('AI生成')
  })

  it.each(Object.entries(DISCLAIMERS))('%s 含 AI 生成声明与「仅供参考」', (_key, text) => {
    expect(text).toMatch(/人工智能（AI）生成|AI生成|人工智能生成/)
    expect(text).toContain('仅供参考')
  })
})

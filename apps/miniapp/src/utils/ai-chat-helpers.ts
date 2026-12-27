/**
 * 小芬对话纯辅助工具（零 DOM / 平台耦合，可在 store、组件与 Vitest 单测中直接复用）：
 * 轻量 Markdown 解析、会话标题、历史会话时间分组、悬浮球隐藏路由判断。
 */

/** 根据首条用户消息生成会话标题（最多 18 字） */
export function buildSessionTitle(firstUserMessage: string, maxLength = 18): string {
  const cleaned = String(firstUserMessage || '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!cleaned) return '新对话'
  return cleaned.length > maxLength ? `${cleaned.slice(0, maxLength)}…` : cleaned
}

/** 历史会话按「今天 / 近 7 天 / 更早」分组 */
export interface SessionGroup<T extends { updatedAt: number }> {
  label: '今天' | '近 7 天' | '更早'
  items: T[]
}

export function groupSessionsByTime<T extends { updatedAt: number }>(
  sessions: T[],
  now = Date.now(),
): SessionGroup<T>[] {
  const d = new Date(now)
  const startOfToday = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const startOf7Days = startOfToday - 6 * 24 * 60 * 60 * 1000

  const today: T[] = []
  const recent: T[] = []
  const earlier: T[] = []

  const sorted = [...sessions].sort((a, b) => b.updatedAt - a.updatedAt)
  for (const s of sorted) {
    if (s.updatedAt >= startOfToday) today.push(s)
    else if (s.updatedAt >= startOf7Days) recent.push(s)
    else earlier.push(s)
  }

  const groups: SessionGroup<T>[] = []
  if (today.length) groups.push({ label: '今天', items: today })
  if (recent.length) groups.push({ label: '近 7 天', items: recent })
  if (earlier.length) groups.push({ label: '更早', items: earlier })
  return groups
}

/** 会话接口未下发 quickQuestions 时的兜底推荐问（用户端默认问题） */
export const DEFAULT_ASSISTANT_QUICK_QUESTIONS = [
  '换季脸紧绷，先补哪个？',
  '安瓶面膜多久敷一次？',
  '我的订单到哪了？',
]

/**
 * 空态欢迎页推荐提问：优先使用会话接口下发的 quickQuestions，
 * 去空去重后不足 count 条时用兜底问题补齐（不硬编码与后端不一致的假问题）。
 */
export function fillWelcomeSuggestions(
  primary: string[] | null | undefined,
  fallback: string[] = DEFAULT_ASSISTANT_QUICK_QUESTIONS,
  count = 3,
): string[] {
  const result: string[] = []
  const append = (item: string) => {
    const text = String(item || '').trim()
    if (!text || result.includes(text) || result.length >= count) return
    result.push(text)
  }
  for (const item of primary || []) append(item)
  for (const item of fallback || []) append(item)
  return result
}

/** 空态欢迎副标题：复用服务端 welcome，剥离与固定标题重复的「你好，我是小芬」前缀 */
export function resolveWelcomeGreeting(
  welcome?: string | null,
  fallback = '商品、订单、积分的事，问我就行',
): string {
  const cleaned = String(welcome || '')
    .replace(/^你好[，,、\s]*我是小芬[～~!！。，,、\s]*/, '')
    .trim()
  return cleaned || fallback
}

/** 悬浮球首次轻引导展示标记（本地存储 key） */
export const AI_FAB_HINT_STORAGE_KEY = 'assistantFabHintShown'

/**
 * 悬浮球首次轻引导：本地存储未标记过时返回 true 并写入已展示标记；已展示过返回 false。
 * read/write 由调用方注入，便于单测与平台存储降级。
 */
export function consumeAiFabHint(
  read: (key: string) => unknown,
  write: (key: string, value: unknown) => void,
  key = AI_FAB_HINT_STORAGE_KEY,
): boolean {
  let shown = false
  try {
    const raw = read(key)
    shown = raw === true || raw === 1 || raw === '1' || raw === 'true'
  } catch {
    shown = false
  }
  if (shown) return false
  try {
    write(key, true)
  } catch {
    // 存储不可用时静默降级：本次展示不阻断
  }
  return true
}

/** 统一路由路径形态（去 query / 前导斜杠对齐为 `/xxx`） */
export function normalizeRoutePath(path?: string | null): string {
  if (!path) return ''
  const clean = String(path).split('?')[0].trim()
  if (!clean) return ''
  return clean.startsWith('/') ? clean : `/${clean}`
}

/** 自动隐藏悬浮球的页面（独立对话页 / 登录页） */
const HIDDEN_FAB_ROUTE_PREFIXES = ['/pages/assistant', '/pages/login']

export function isAiFabHiddenRoute(path?: string | null): boolean {
  const normalized = normalizeRoutePath(path)
  if (!normalized) return false
  return HIDDEN_FAB_ROUTE_PREFIXES.some(
    (prefix) => normalized === prefix || normalized.startsWith(`${prefix}/`),
  )
}

// ============================================
// 轻量 Markdown 解析器（加粗、行内代码、无序/有序列表、标题、分段换行）
// 输出纯数据结构，小程序渲染不卡顿不闪烁
// ============================================

export interface MdInlineSpan {
  type: 'text' | 'bold' | 'code'
  text: string
}

export interface MdBlock {
  type: 'heading' | 'paragraph' | 'ul' | 'ol'
  marker?: string
  spans: MdInlineSpan[]
}

/** 解析行内 **bold** 与 `code` */
export function parseInlineMarkdown(line: string): MdInlineSpan[] {
  const spans: MdInlineSpan[] = []
  const re = /\*\*([^*]+)\*\*|`([^`]+)`/g
  let lastIndex = 0

  for (let match = re.exec(line); match !== null; match = re.exec(line)) {
    if (match.index > lastIndex) {
      spans.push({ type: 'text', text: line.slice(lastIndex, match.index) })
    }
    if (match[1] !== undefined) {
      spans.push({ type: 'bold', text: match[1] })
    } else if (match[2] !== undefined) {
      spans.push({ type: 'code', text: match[2] })
    }
    lastIndex = re.lastIndex
  }

  if (lastIndex < line.length) {
    spans.push({ type: 'text', text: line.slice(lastIndex) })
  }
  if (!spans.length) {
    spans.push({ type: 'text', text: '' })
  }
  return spans
}

/** 将文本按行解析为轻量 Markdown 块列表 */
export function parseLightMarkdown(raw: string): MdBlock[] {
  if (!raw) return []
  const lines = String(raw).replace(/\r\n/g, '\n').split('\n')
  const blocks: MdBlock[] = []

  for (const rawLine of lines) {
    const trimmed = rawLine.trim()
    if (!trimmed) continue

    const headingMatch = trimmed.match(/^#{1,3}[ \t]+(\S.*)$/)
    if (headingMatch) {
      blocks.push({ type: 'heading', spans: parseInlineMarkdown(headingMatch[1]) })
      continue
    }

    const ulMatch = trimmed.match(/^[-*•][ \t]+(\S.*)$/)
    if (ulMatch) {
      blocks.push({ type: 'ul', marker: '•', spans: parseInlineMarkdown(ulMatch[1]) })
      continue
    }

    const olMatch = trimmed.match(/^(\d+[.)、])[ \t]*(\S.*)$/)
    if (olMatch) {
      blocks.push({ type: 'ol', marker: olMatch[1], spans: parseInlineMarkdown(olMatch[2]) })
      continue
    }

    blocks.push({ type: 'paragraph', spans: parseInlineMarkdown(trimmed) })
  }

  return blocks
}

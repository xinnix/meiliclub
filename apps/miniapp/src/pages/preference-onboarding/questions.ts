/**
 * 偏好引导问答题目配置（引导页与档案页编辑共用）。
 * 写入 UserServiceProfile.preferences（shared UserServicePreferencesSchema）。
 */
export interface MultiQuestion {
  key: 'favorites' | 'taboo'
  title: string
  subtitle: string
  options: string[]
  max: number
}

export interface SingleOption {
  label: string
  value: number | null
}

export interface SingleQuestion {
  key: 'budgetYuan' | 'cycleDays'
  title: string
  subtitle: string
  options: SingleOption[]
}

export const MULTI_QUESTIONS: MultiQuestion[] = [
  {
    key: 'favorites',
    title: '您偏好什么？',
    subtitle: '可多选，Remo 会优先为您留意相关的好物（最多 10 项）',
    options: ['补水保湿', '抗初老', '美白淡斑', '舒缓修护', '控油祛痘', '香氛'],
    max: 10,
  },
  {
    key: 'taboo',
    title: '有什么需要避开的？',
    subtitle: '如成分禁忌、过敏原等，Remo 会严格为您把关（最多 10 项）',
    options: ['酒精', '香精', '激素', '色素', '羊毛脂', '暂无'],
    max: 10,
  },
]

export const SINGLE_QUESTIONS: SingleQuestion[] = [
  {
    key: 'budgetYuan',
    title: '单次预算大概多少？',
    subtitle: '只影响推荐档位，不会限制您的选择',
    options: [
      { label: '100 元内', value: 100 },
      { label: '100-300 元', value: 300 },
      { label: '300-600 元', value: 600 },
      { label: '600 元以上', value: 1200 },
      { label: '不想说', value: null },
    ],
  },
  {
    key: 'cycleDays',
    title: '一套产品大概用多久？',
    subtitle: '用于到期前提醒您（可在「服务动态」收到空瓶提醒）',
    options: [
      { label: '约半个月', value: 15 },
      { label: '约 1 个月', value: 30 },
      { label: '约 2 个月', value: 60 },
      { label: '约 3 个月', value: 90 },
      { label: '不确定', value: null },
    ],
  },
]

/** 偏好摘要（档案卡展示用） */
export function summarizePreference(key: string, value: unknown): string | null {
  if (key === 'favorites' || key === 'taboo') {
    const arr = value as string[] | undefined
    return arr?.length ? arr.join('、') : null
  }
  if (key === 'budgetYuan') return value != null ? `${value} 元内` : null
  if (key === 'cycleDays') return value != null ? `约 ${value} 天` : null
  return null
}

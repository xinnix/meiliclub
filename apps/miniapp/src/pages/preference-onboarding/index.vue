<script setup lang="ts">
import type { PreferenceQuestionDef } from './questions'
import type { UserServicePreferences } from '@/api/serviceDesk'
import { onLoad } from '@dcloudio/uni-app'
import { computed, ref } from 'vue'
import { serviceDeskApi } from '@/api/serviceDesk'
import { DEFAULT_QUESTIONS, isMultiQuestion, summarizePreferenceValue } from './questions'

definePage({
  style: {
    backgroundColor: '#F6F5F8',
  },
})

const isEdit = ref(false)
const loading = ref(false)

/** 服务端题集（仅启用题、保序）；拉取失败回落出厂默认 */
const questions = ref<PreferenceQuestionDef[]>([])
/** 编辑态：getProfile 返回的旧偏好快照（禁用题历史值在提交时保留） */
const savedPreferences = ref<UserServicePreferences | null>(null)

// 多选题选中集合；单选题选中值（undefined = 未选，null = 「不想说」显式占位）
const multiSelected = ref<Record<string, string[]>>({})
const singleSelected = ref<Record<string, number | null>>({})
const customText = ref<Record<string, string>>({})
// 回填兼容：历史自定义词/旧档位值不在当前题集里 → 追加临时选项（正常可点选）
const extraOptions = ref<Record<string, string[]>>({})
const extraTiers = ref<Record<string, PreferenceQuestionDef['tiers']>>({})

const multiQuestions = computed(() =>
  questions.value
    .filter((q) => isMultiQuestion(q.key))
    .map((q) => ({ ...q, options: [...(q.options ?? []), ...(extraOptions.value[q.key] ?? [])] })),
)
const singleQuestions = computed(() =>
  questions.value
    .filter((q) => !isMultiQuestion(q.key))
    .map((q) => ({ ...q, tiers: [...(q.tiers ?? []), ...(extraTiers.value[q.key] ?? [])] })),
)

const canSubmit = computed(
  () =>
    multiQuestions.value.some((q) => (multiSelected.value[q.key]?.length ?? 0) > 0) ||
    singleQuestions.value.some((q) => singleSelected.value[q.key] != null),
)

onLoad((options: { edit?: string } = {} as any) => {
  isEdit.value = options?.edit === '1'
  const jobs: Array<Promise<unknown>> = [
    serviceDeskApi
      .getPreferenceQuestions()
      .then((res) => {
        // 后端经 PreferenceQuestionDefSchema 校验后只下发四个已知 key，view→def 收窄安全
        questions.value = res.data.questions.map(
          (q) => ({ ...q, enabled: true }) as PreferenceQuestionDef,
        )
      })
      .catch(() => {
        questions.value = DEFAULT_QUESTIONS.map((q) => ({ ...q }))
      }),
  ]
  // 编辑态回填已有偏好（题目与 profile 并行拉，都到位后再做兼容回填）
  if (isEdit.value) {
    jobs.push(
      serviceDeskApi
        .getProfile()
        .then((res) => {
          savedPreferences.value = res.data.preferences
        })
        .catch(() => undefined),
    )
  }
  Promise.all(jobs).then(() => {
    if (isEdit.value && savedPreferences.value) applyBackfill(savedPreferences.value)
  })
})

/** 编辑态回填兼容：历史自定义词追加为临时选项；旧档位值追加为临时档并默认选中 */
function applyBackfill(p: UserServicePreferences) {
  const raw = p as Record<string, unknown>
  const nextMulti: Record<string, string[]> = {}
  const nextSingle: Record<string, number | null> = {}
  const nextCustom: Record<string, string> = {}
  const nextExtraOptions: Record<string, string[]> = {}
  const nextExtraTiers: Record<string, NonNullable<PreferenceQuestionDef['tiers']>> = {}
  for (const q of questions.value) {
    const v = raw[q.key]
    if (isMultiQuestion(q.key)) {
      const list = Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
      nextMulti[q.key] = [...list]
      nextExtraOptions[q.key] = q.options ? list.filter((x) => !q.options!.includes(x)) : [...list]
      nextCustom[q.key] = ''
    } else if (typeof v === 'number' || v === null) {
      nextSingle[q.key] = v
      const tiers = q.tiers ?? []
      if (typeof v === 'number' && !tiers.some((t) => t.value === v)) {
        nextExtraTiers[q.key] = [{ label: summarizePreferenceValue(q.key, v) ?? `${v}`, value: v }]
      }
    } else {
      nextSingle[q.key] = null
    }
  }
  multiSelected.value = nextMulti
  singleSelected.value = nextSingle
  customText.value = nextCustom
  extraOptions.value = nextExtraOptions
  extraTiers.value = nextExtraTiers
}

function toggleMulti(q: PreferenceQuestionDef, option: string) {
  const list = multiSelected.value[q.key] ?? []
  const idx = list.indexOf(option)
  if (idx >= 0) {
    list.splice(idx, 1)
  } else if (list.length < (q.maxSelect ?? 10)) {
    list.push(option)
  }
  multiSelected.value = { ...multiSelected.value, [q.key]: list }
}

function buildPreferences(): UserServicePreferences {
  const prefs: Record<string, unknown> = {}
  // 编辑态：管理员已禁用题的历史值原样保留（不悄悄清掉）
  const enabledKeys = new Set<string>(questions.value.map((q) => q.key))
  for (const [k, v] of Object.entries(savedPreferences.value ?? {})) {
    if (!enabledKeys.has(k) && v != null) prefs[k] = v
  }
  for (const q of questions.value) {
    if (isMultiQuestion(q.key)) {
      const preset = multiSelected.value[q.key] ?? []
      const extra = customText.value[q.key]?.trim()
      const merged = [...preset]
      if (extra && !merged.includes(extra)) merged.push(extra)
      if (merged.length) prefs[q.key] = merged
    } else {
      const v = singleSelected.value[q.key]
      if (v != null) prefs[q.key] = v
    }
  }
  return prefs as UserServicePreferences
}

async function onSubmit() {
  if (loading.value) return
  loading.value = true
  try {
    await serviceDeskApi.updatePreferences(buildPreferences())
    uni.showToast({ title: isEdit.value ? '已更新' : 'meiliclub 记住啦', icon: 'success' })
    setTimeout(leavePage, 800)
  } catch (e: any) {
    uni.showToast({ title: e.message || '保存失败', icon: 'none' })
  } finally {
    loading.value = false
  }
}

/**
 * 离开本页：优先原路返回；页面栈被 reLaunch 清空时（登录后首跑进入）兜底进首页。
 * 显式判断栈深而非依赖 navigateBack 的 fail 回调——H5 端栈=1 时 navigateBack 走 success 且无动作，fail 不会触发
 */
function leavePage() {
  if (getCurrentPages().length > 1) {
    uni.navigateBack()
  } else {
    uni.reLaunch({ url: '/pages/index' })
  }
}

/** 跳过：零负担离开（服务端 onboardedAt 不落，本地 dismiss 标记由首页/登录页写） */
function onSkip() {
  if (!isEdit.value) {
    uni.setStorageSync('pref_onboard_dismissed', true)
  }
  leavePage()
}
</script>

<template>
  <view class="onboard-page">
    <!-- 全宽吸顶品牌头：移出 32rpx 内容容器，避免导航胶囊避让和状态栏偏移被页面内边距叠加 -->
    <AppNavBar>
      <template #right>
        <text class="skip-btn" @tap="onSkip">跳过</text>
      </template>
    </AppNavBar>

    <view class="onboard-body">
      <view class="hero">
        <text class="hero-title">{{ isEdit ? '更新你的偏好' : '让 meiliclub 更懂你' }}</text>
        <text class="hero-sub"
          >这些偏好只用于为你服务；你可随时在「服务档案」中查看、修改或清空</text
        >
      </view>

      <view v-for="q in multiQuestions" :key="q.key" class="q-card">
        <text class="q-title">{{ q.title }}</text>
        <text class="q-sub">{{ q.subtitle }}</text>
        <view class="option-wrap">
          <view
            v-for="opt in q.options"
            :key="opt"
            class="option-chip"
            :class="{ active: (multiSelected[q.key] ?? []).includes(opt) }"
            @tap="toggleMulti(q, opt)"
          >
            <text>{{ opt }}</text>
          </view>
        </view>
        <input
          v-model="customText[q.key]"
          class="custom-input"
          placeholder="其他（手动输入）"
          placeholder-class="custom-placeholder"
          :maxlength="30"
        />
      </view>

      <view v-for="q in singleQuestions" :key="q.key" class="q-card">
        <text class="q-title">{{ q.title }}</text>
        <text class="q-sub">{{ q.subtitle }}</text>
        <view class="option-wrap">
          <view
            v-for="opt in q.tiers"
            :key="opt.label"
            class="option-chip"
            :class="{ active: singleSelected[q.key] === opt.value }"
            @tap="singleSelected[q.key] = opt.value"
          >
            <text>{{ opt.label }}</text>
          </view>
        </view>
      </view>

      <button class="submit-btn" :disabled="loading || !canSubmit" @tap="onSubmit">
        {{ isEdit ? '保存修改' : '完成，让 meiliclub 记住' }}
      </button>
      <text class="privacy-note">偏好仅用于为你提供个性化服务，不会用于群发或打扰</text>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.onboard-page {
  min-height: 100vh;
  background: $mc-bg;
}
.onboard-body {
  /* 底部留白避开常驻问小芬 dock（同 profile 页口径） */
  padding: 20rpx 32rpx calc(env(safe-area-inset-bottom) + 240rpx);
  box-sizing: border-box;
}
.skip-btn {
  display: flex;
  align-items: center;
  min-height: 64rpx;
  padding: 0 24rpx;
  font-size: 28rpx;
  color: $mc-mute;
}
.hero {
  margin-bottom: 32rpx;
}
.hero-title {
  display: block;
  font-size: 36rpx;
  font-weight: 600;
  line-height: 1.3;
  color: $mc-ink;
}
.hero-sub {
  display: block;
  margin-top: 12rpx;
  font-size: 26rpx;
  color: $mc-ink-2;
  line-height: 1.6;
}
.q-card {
  background: $mc-paper;
  border: 1rpx solid $mc-lilac;
  border-radius: 24rpx;
  padding: 32rpx;
  margin-bottom: 24rpx;
}
.q-title {
  display: block;
  font-size: 32rpx;
  font-weight: 600;
  color: $mc-ink;
}
.q-sub {
  display: block;
  margin-top: 8rpx;
  font-size: 24rpx;
  color: $mc-mute;
  line-height: 1.5;
}
.option-wrap {
  display: flex;
  flex-wrap: wrap;
  gap: 16rpx;
  margin-top: 24rpx;
}
.option-chip {
  padding: 14rpx 28rpx;
  border-radius: 999rpx;
  border: 1rpx solid $mc-rule;
  background: $mc-surface-soft;
  font-size: 26rpx;
  color: $mc-ink-2;
  transition: all 0.15s;
}
.option-chip.active {
  background: $mc-purple;
  border-color: $mc-purple;
  color: $mc-paper;
}
.custom-input {
  margin-top: 20rpx;
  background: $mc-surface-soft;
  border: 1rpx solid $mc-lilac;
  border-radius: 16rpx;
  padding: 16rpx 24rpx;
  font-size: 26rpx;
  color: $mc-ink;
}
.custom-placeholder {
  color: $mc-mute-light;
}
.submit-btn {
  margin-top: 40rpx;
  background: $mc-cta;
  color: $mc-paper;
  font-size: 32rpx;
  border-radius: 999rpx;
  padding: 24rpx 0;
  border: none;
}
.submit-btn[disabled] {
  background: $mc-mute-light;
  color: $mc-paper;
}
.privacy-note {
  display: block;
  text-align: center;
  margin-top: 20rpx;
  font-size: 24rpx;
  color: $mc-ink-2;
}
</style>

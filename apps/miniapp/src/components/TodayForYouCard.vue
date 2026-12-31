<script setup lang="ts">
import type { MyCoupon } from '@/api/mall'
import type { ServiceReminder } from '@/api/serviceDesk'
import type { SkinReportView } from '@/api/skin'
import type { HomeTipsItem } from '@/api/tips'
import { computed, onMounted, ref } from 'vue'
import { mallApi } from '@/api/mall'
import { serviceDeskApi } from '@/api/serviceDesk'
import { skinApi } from '@/api/skin'
import { tipsApi } from '@/api/tips'
import UiIcon from '@/components/UiIcon.vue'
import { MC_COLORS } from '@/config/theme'

/**
 * 小芬 · 今日为你卡（原首页 today-card 整块迁移）：
 * 小芬标识行 + 今日一句（tips 池 / 品牌兜底，换一换）+ 服务提醒（券临期/复测/服务动态）+ 资产 chips。
 * 数据自家加载，父页面 onShow / 下拉刷新调 refresh()。
 */
const props = withDefaults(
  defineProps<{
    /** 父页面会通过 ref.refresh(prefetched) 驱动刷新时设为 true，避免 onMounted 提前发起重复请求 */
    deferMountFetch?: boolean
  }>(),
  { deferMountFetch: false },
)

/** 当前用户 id（今日 tips 游标 storage key 用；未登录 anon） */
const userId = ref('')

/** 可用券计数（chips 用；同一次 myCoupons 派生，口径同 store/bound.vue） */
const issuedStoreCouponCount = ref(0)
const redeemCouponCount = ref(0)
/** 券完整列表（服务提醒·临期派生，同一次 myCoupons 复用） */
const myCoupons = ref<MyCoupon[]>([])
/** 最新测肤报告（服务提醒·复测数据源） */
const latestReport = ref<SkinReportView | null>(null)
/** 服务动态提醒（场景派生：物流/复购/顾问，最新 3 条，occurredAt 倒序） */
const serviceFeedReminders = ref<ServiceReminder[]>([])
/** 护肤 tips 池（今日一句 ③）：接口失败/空池为空 → 回落品牌句，永不空屏 */
const tipsItems = ref<HomeTipsItem[]>([])
const tipsIndex = ref(0)

/** 兜底品牌句变体：优雅不营销，按日期轮换保持稳定 */
const BRAND_LINES = ['今天，从善待自己开始', '好状态，是一天一天养出来的', '记得自己，才帮得上自己']

/** 今日一句当前态裁决：tips（池非空）> 品牌句兜底（换一换仅 tips 态渲染） */
const todayLineKind = computed<'tips' | 'brand'>(() => {
  if (tipsItems.value.length > 0) return 'tips'
  return 'brand'
})

/** tips 态 = 裁决为 tips（池非空） */
const showTipsLine = computed(() => todayLineKind.value === 'tips')

/** 本地日期串（本地时区，跨天即换 storage key） */
function todayStr(): string {
  const d = new Date()
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${mm}-${dd}`
}

/** djb2 字符串 hash（今日 tips 起始句：userId+日期 决定，同一天稳定） */
function hashString(input: string): number {
  let h = 5381
  for (let i = 0; i < input.length; i++) {
    h = (Math.imul(h, 33) + input.charCodeAt(i)) >>> 0
  }
  return h >>> 0
}

/** 「换一换」游标 storage key：含 userId 与日期，跨天自然失效（旧 key 不清理也无妨） */
function todayTipStorageKey(): string {
  return `todayTip:${userId.value || 'anon'}:${todayStr()}`
}

/** 今日一句文案：tips 态取本地游标句，否则品牌兜底句 */
const todayLine = computed(() => {
  if (todayLineKind.value === 'tips') {
    return tipsItems.value[tipsIndex.value]?.content ?? ''
  }
  return BRAND_LINES[new Date().getDate() % BRAND_LINES.length]
})

/** 起始句索引：storage 有当日游标用之（换一换推进过），否则 userId+日期 hash 稳定选句 */
function resolveInitialTipIndex(items: HomeTipsItem[]): number {
  if (items.length === 0) return 0
  const stored = uni.getStorageSync(todayTipStorageKey())
  if (
    typeof stored === 'number' &&
    Number.isInteger(stored) &&
    stored >= 0 &&
    stored < items.length
  ) {
    return stored
  }
  return hashString(`${userId.value || 'anon'}:${todayStr()}`) % items.length
}

/** 拉 tips 池：失败/空池置空数组（todayLine 回落品牌句且无按钮） */
async function loadTips() {
  try {
    const res = await tipsApi.get()
    const items = res.data?.items ?? []
    tipsItems.value = items
    tipsIndex.value = resolveInitialTipIndex(items)
  } catch {
    tipsItems.value = []
    tipsIndex.value = 0
  }
}

/** 换一换：只推进本地索引（不打接口），池尽循环；游标落 storage 当日有效 */
function shuffleTip() {
  const len = tipsItems.value.length
  if (len < 2) return
  tipsIndex.value = (tipsIndex.value + 1) % len
  uni.setStorageSync(todayTipStorageKey(), tipsIndex.value)
}

/** 快捷 chips（资产快捷入口）：全部为空（或对应数据加载失败）整组隐藏 */
const hasChips = computed(() => issuedStoreCouponCount.value > 0 || redeemCouponCount.value > 0)

// ─── 服务提醒（时效警示，弱于衬线主句）─────────────────────────
/** 券临期窗口（天）：expireAt 距今 ≤7 天提醒 */
const COUPON_EXPIRE_SOON_DAYS = 7
/** 皮肤代谢周期（天）：距上次测肤 ≥28 天建议复测 */
const SKIN_RENEWAL_DAYS = 28

/** 月.日（不带年份）：服务提醒日期格式 */
function formatDateMd(dateStr: string): string {
  const d = new Date(dateStr)
  return `${d.getMonth() + 1}.${d.getDate()}`
}

/** 券临期提醒：ISSUED 且 7 天内过期（到店券+兑换卡），1 张分口径、多张合并取最近过期日 */
const couponExpireReminder = computed(() => {
  const deadline = Date.now() + COUPON_EXPIRE_SOON_DAYS * 24 * 60 * 60 * 1000
  const soon = myCoupons.value
    .filter(
      (c) => c.status === 'ISSUED' && !!c.expireAt && new Date(c.expireAt).getTime() <= deadline,
    )
    .sort((a, b) => new Date(a.expireAt).getTime() - new Date(b.expireAt).getTime())
  if (soon.length === 0) return ''
  const nearest = formatDateMd(soon[0].expireAt)
  if (soon.length === 1) {
    return soon[0].kind === 'STORE_VISIT'
      ? `1 张到店券 ${nearest} 前过期`
      : `1 张兑换卡 ${nearest} 前过期`
  }
  return `${soon.length} 张券 ${nearest} 前过期`
})

/** 复测提醒：距最新报告 ≥28 天（皮肤代谢周期） */
const reskinReminder = computed(() => {
  const reportedAt = latestReport.value?.reportedAt
  if (!reportedAt) return ''
  const days = Math.floor((Date.now() - new Date(reportedAt).getTime()) / (24 * 60 * 60 * 1000))
  if (days < SKIN_RENEWAL_DAYS) return ''
  return `距上次测肤 ${days} 天，建议复测`
})

/** 服务提醒行（最多 5 行：券临期/复测在前，服务动态场景条目在后，后端已倒序）；空数组整区不渲染 */
const serviceReminders = computed(() => {
  const items: { key: string; text: string; go: () => void }[] = []
  if (couponExpireReminder.value) {
    items.push({ key: 'coupon-expire', text: couponExpireReminder.value, go: goToCoupons })
  }
  if (reskinReminder.value) {
    items.push({ key: 'reskin', text: reskinReminder.value, go: goToSkinRecords })
  }
  for (const r of serviceFeedReminders.value) {
    items.push({ key: `feed-${r.id}`, text: r.title, go: () => openReminder(r) })
  }
  return items
})

/** 券包：到店券 + 兑换卡两分区 */
function goToCoupons() {
  uni.navigateTo({ url: '/pages/coupons/index' })
}

/** 测肤记录：非 tab 页但仍沿用 storage 标记（页面 onShow 消费 skinTab=record） */
function goToSkinRecords() {
  uni.setStorageSync('skinTab', 'record')
  uni.navigateTo({ url: '/pages/skin/index' })
}

/**
 * 点服务动态条目：未读先标（fire-and-forget，service-feed 页同款惯例）；卡内无已读态，本地 readAt 不改。
 * 有 linkPath 跳对应页；无 linkPath 落服务动态页看全文
 */
function openReminder(r: ServiceReminder) {
  if (!r.readAt) {
    serviceDeskApi.markRemindersRead({ ids: [r.id] }).catch(() => undefined)
  }
  if (r.linkPath) {
    uni.navigateTo({
      url: r.linkPath,
      fail: () => uni.showToast({ title: '链接暂不可用', icon: 'none' }),
    })
  } else {
    uni.navigateTo({ url: '/pages/service-feed/index' })
  }
}

/** 未登录：清空会员态（只留品牌句，无换一换按钮） */
function resetSnapshot() {
  userId.value = ''
  issuedStoreCouponCount.value = 0
  redeemCouponCount.value = 0
  myCoupons.value = []
  latestReport.value = null
  serviceFeedReminders.value = []
  tipsItems.value = []
  tipsIndex.value = 0
}

/** 券列表落盘：派生待用券/兑换卡计数与临期提醒 */
function applyCoupons(list: MyCoupon[]) {
  myCoupons.value = list
  issuedStoreCouponCount.value = list.filter(
    (c) => c.kind === 'STORE_VISIT' && c.status === 'ISSUED',
  ).length
  redeemCouponCount.value = list.filter((c) => c.kind === 'REDEEM' && c.status === 'ISSUED').length
}

/** 券快照：STORE_VISIT+ISSUED 待用数与可用兑换卡数（chips）+ 完整列表（服务提醒·临期派生） */
async function loadCoupons() {
  try {
    const res = await mallApi.myCoupons({ showLoading: false })
    applyCoupons(res.data || [])
  } catch {
    applyCoupons([])
  }
}

/** 测肤快照：最新一条（列表按报告时间倒序；复测提醒数据源） */
async function loadReports() {
  try {
    const res = await skinApi.listReports({ showLoading: false })
    latestReport.value = (res.data || [])[0] ?? null
  } catch {
    latestReport.value = null
  }
}

/** 服务动态提醒：最新 3 条（occurredAt 倒序由后端保证）；失败静默置空（同会员快照降级惯例） */
async function loadServiceReminders() {
  try {
    const res = await serviceDeskApi.listReminders(1, 3)
    serviceFeedReminders.value = res.data?.rows ?? []
  } catch {
    serviceFeedReminders.value = []
  }
}

/** 父页面已预拉数据时透传，避免与父页重复请求 myCoupons / listReports */
export interface TodayForYouPrefetch {
  coupons?: MyCoupon[] | null
  latestReport?: SkinReportView | null
}

let hasRequested = false

/** 父页面 onShow / 下拉刷新调用：登录态并行拉取，每块独立降级；未登录重置 */
async function refresh(prefetched?: TodayForYouPrefetch) {
  hasRequested = true
  const token = uni.getStorageSync('token')
  if (!token) {
    resetSnapshot()
    return
  }
  const stored = uni.getStorageSync('userInfo')
  userId.value = stored?.id || ''

  const tasks: Promise<void>[] = [loadTips(), loadServiceReminders()]
  if (prefetched && Array.isArray(prefetched.coupons)) {
    applyCoupons(prefetched.coupons)
  } else {
    tasks.push(loadCoupons())
  }
  if (prefetched && 'latestReport' in prefetched) {
    latestReport.value = prefetched.latestReport ?? null
  } else {
    tasks.push(loadReports())
  }
  await Promise.all(tasks)
}

onMounted(() => {
  // 父页面 onShow 可能早于子组件 ref 就绪：独立使用时兜底首次挂载拉取；
  // 若父页面显式声明 deferMountFetch，则由父页面拉完共享数据后统一调用 refresh(prefetched)
  if (!props.deferMountFetch && !hasRequested) void refresh()
})

defineExpose({ refresh })
</script>

<template>
  <view class="today-card">
    <!-- 小芬标识行：spark 视觉锤（同问小芬 dock），今日一句是数据模板不加 AI 徽章；
         右端仅 tips 态挂「换一换」（品牌句态无按钮） -->
    <view class="today-head">
      <view class="today-head-spark">
        <UiIcon name="spark" :size="28" :color="MC_COLORS.paper" />
      </view>
      <text class="today-head-title">小芬 · 今日为你</text>
      <view v-if="showTipsLine" class="tip-refresh" @tap="shuffleTip">
        <UiIcon name="refresh" :size="22" :color="MC_COLORS.mute" />
        <text class="tip-refresh-text">换一换</text>
      </view>
    </view>

    <!-- 今日一句：key 绑句子内容，切句轻淡入（重挂载播放 animation） -->
    <view class="today-line-row">
      <text :key="todayLine" class="today-line">{{ todayLine }}</text>
    </view>

    <!-- 服务提醒：券临期/测肤复测，小字弱化不抢衬线主句；都未命中整区不渲染 -->
    <view v-if="serviceReminders.length > 0" class="service-reminders">
      <view
        v-for="reminder in serviceReminders"
        :key="reminder.key"
        class="service-reminder"
        @tap="reminder.go"
      >
        <view class="service-reminder-dot" />
        <text class="service-reminder-text">{{ reminder.text }}</text>
        <text class="service-reminder-arrow">›</text>
      </view>
    </view>

    <!-- 快捷 chips（资产快捷入口）：空/加载失败整组隐藏 -->
    <view v-if="hasChips" class="chips-row">
      <view v-if="issuedStoreCouponCount > 0" class="chip" @tap="goToCoupons">
        <text class="chip-text">待用券 {{ issuedStoreCouponCount }}</text>
      </view>
      <view v-if="redeemCouponCount > 0" class="chip" @tap="goToCoupons">
        <text class="chip-text">兑换卡</text>
      </view>
    </view>
  </view>
</template>

<style lang="scss" scoped>
/* 今日为你主卡：对齐全页 32rpx 轻奢卡（极淡雾紫顶→纯白 + 细描边 + 轻环境光） */
.today-card {
  background: linear-gradient(180deg, $mc-lilac-tint 0%, $mc-paper 52%);
  border-radius: 32rpx;
  border: 1rpx solid rgba(210, 194, 232, 0.55);
  box-shadow: 0 8rpx 28rpx rgba(42, 42, 46, 0.04);
  padding: 28rpx;
}

/* 小芬标识行：品牌紫渐变圆底 + 白色 spark（对齐悬浮球 / 对话头像） */
.today-head {
  display: flex;
  align-items: center;
  gap: 14rpx;
}

.today-head-spark {
  width: 44rpx;
  height: 44rpx;
  border-radius: 50%;
  background: linear-gradient(135deg, $mc-purple-light, $mc-purple);
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
}

.today-head-title {
  font-size: 26rpx;
  font-weight: 500;
  color: $mc-ink;
  letter-spacing: 1rpx;
}

/* 今日一句行：单列全宽容器（「换一换」已上移标识行右端，正文独占卡内全宽） */
.today-line-row {
  margin-top: 20rpx;
}

/* 今日一句：全卡唯一衬线主角（对齐员工端早报档 27rpx/400 不加粗，长句两行截断；切句轻淡入） */
.today-line {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 27rpx;
  font-weight: 400;
  line-height: 1.6;
  color: #2a2a2e;
  letter-spacing: 1rpx;
  animation: tip-fade-in 0.25s ease;
}

@keyframes tip-fade-in {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}

/* 换一换：仅 tips 态渲染，吸标识行右端；灰紫弱化不抢主句注意力。
   负右 margin 抵消按钮 padding，让外缘与卡 padding(28rpx) 对齐（点击区仍舒适） */
.tip-refresh {
  display: flex;
  align-items: center;
  gap: 6rpx;
  flex: none;
  margin-left: auto;
  margin-right: -12rpx;
  padding: 8rpx 12rpx;
  transition: opacity 0.2s ease;

  &:active {
    opacity: 0.6;
  }
}

.tip-refresh-text {
  font-size: 24rpx;
  color: $mc-ink-2;
}

/* 服务提醒：券临期/复测小字行，灰阶弱化明显低于衬线主句（禁大字/高亮/加粗） */
.service-reminders {
  margin-top: 14rpx;
  display: flex;
  flex-direction: column;
  gap: 10rpx;
}

.service-reminder {
  display: flex;
  align-items: center;
  gap: 10rpx;
  transition: opacity 0.2s ease;

  &:active {
    opacity: 0.6;
  }
}

.service-reminder-dot {
  width: 8rpx;
  height: 8rpx;
  border-radius: 50%;
  background: $mc-lime;
  flex: none;
}

.service-reminder-text {
  flex: 1;
  min-width: 0;
  font-size: 24rpx;
  color: $mc-ink-2;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  line-height: 1.4;
}

.service-reminder-arrow {
  font-size: 24rpx;
  color: $mc-mute;
  flex: none;
}

/* 快捷 chips：可选项，空/加载失败整组隐藏；字号/间距与主卡节奏统一微调 */
.chips-row {
  margin-top: 18rpx;
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
}

.chip {
  background: rgba(110, 71, 176, 0.08);
  border: 1rpx solid rgba(210, 194, 232, 0.6);
  border-radius: 999rpx;
  padding: 8rpx 22rpx;
  transition: opacity 0.2s ease;

  &:active {
    opacity: 0.7;
  }
}

.chip-text {
  font-size: 22rpx;
  font-weight: 500;
  color: $mc-purple;
}
</style>

<script setup lang="ts">
import type { ArticleListItem } from '@/api/article'
import type { MallProduct, MallRecommendProduct, MyCoupon } from '@/api/mall'
import type { ServiceReminder } from '@/api/serviceDesk'
import type { SkinReportView } from '@/api/skin'
import type { HomeTipsItem } from '@/api/tips'
import type { ClaimQueueItem } from '@/utils/coupon-claim'
import { onPullDownRefresh, onShow } from '@dcloudio/uni-app'
import { computed, onMounted, ref } from 'vue'
import { articleApi } from '@/api/article'
import { channelApi } from '@/api/channel'
import { couponApi } from '@/api/coupon'
import { parseCodeFromUrl } from '@/api/itemcode'
import { formatPrice, mallApi, productApi } from '@/api/mall'
import { serviceDeskApi } from '@/api/serviceDesk'
import { skinApi } from '@/api/skin'
import { tipsApi } from '@/api/tips'
import { isClaimPopupDismissedToday, mergeClaimQueue } from '@/utils/coupon-claim'

definePage({
  type: 'home',
  layout: 'default',
  style: {
    enablePullDownRefresh: true,
    backgroundColor: '#F6F5F8',
  },
})

const statusBarHeight = ref(0)
const isLoggedIn = ref(false)
/** 区块加载失败标记：失败显示可重试错误行，而不是让区块凭空消失 */
const articlesError = ref(false)
const productsError = ref(false)
const articles = ref<ArticleListItem[]>([])
const recommendProducts = ref<MallRecommendProduct[]>([])
const userInfo = ref<{ id?: string; nickname?: string; avatar?: string; username?: string }>({})

// ─── 今日为你卡 ───────────────────────────────────────────────
const greeting = ref('')
/** 已绑美容师（独立卡渲染条件）；binding 失败/未绑为 null → 整块隐藏 */
const boundStaff = ref<{ name: string; title: string | null; avatar: string | null } | null>(null)
/** 绑定门店名（美容师卡副行） */
const boundStoreName = ref('')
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
/** 领券弹窗展示队列（券发放反馈 C2+D2）：onShow 拉 grants+points-notices 合并，非空挂载弹窗逐张展示 */
const pendingClaimQueue = ref<ClaimQueueItem[]>([])
/** 券到账订阅消息模板 id（grants.pending 顶层下发；null=未配置不调订阅授权） */
const subscribeTmplId = ref<string | null>(null)

const pinnedArticle = computed(() => articles.value[0])
const listArticles = computed(() => articles.value.slice(1))
/** 昵称优先；微信静默注册的 wx_ 前缀 username 不直接展示；超 8 字截断 */
const displayName = computed(() => {
  const n = userInfo.value.nickname?.trim()
  if (n) return n.length > 8 ? `${n.slice(0, 8)}…` : n
  const u = userInfo.value.username
  if (u && !u.startsWith('wx_')) return u.length > 8 ? `${u.slice(0, 8)}…` : u
  return '美丽俱乐部会员'
})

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
  const uid = userInfo.value.id || 'anon'
  return `todayTip:${uid}:${todayStr()}`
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
  return hashString(`${userInfo.value.id || 'anon'}:${todayStr()}`) % items.length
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

onMounted(() => {
  const systemInfo = uni.getSystemInfoSync()
  statusBarHeight.value = systemInfo.statusBarHeight || 0
})

/** 按时段问候；onShow 重算（computed 不追踪时间，跨时段不刷新） */
function computeGreeting(): string {
  const h = new Date().getHours()
  if (h < 12) return '早上好'
  if (h < 18) return '下午好'
  return '晚上好'
}

/** 姓名首字圆块兜底（同 store/bound.vue avatarLetter 惯例） */
function avatarLetter(name: string): string {
  return name.trim().slice(0, 1) || '美'
}

onShow(() => {
  const token = uni.getStorageSync('token')
  isLoggedIn.value = !!token
  greeting.value = computeGreeting()

  if (token) {
    const stored = uni.getStorageSync('userInfo')
    if (stored) userInfo.value = stored
    loadMemberSnapshot()
    void loadPendingClaims()
  } else {
    resetMemberSnapshot()
    pendingClaimQueue.value = []
  }

  loadArticles()
  loadRecommendProducts()
})

onPullDownRefresh(async () => {
  const tasks: Promise<void>[] = [loadArticles(), loadRecommendProducts()]
  if (isLoggedIn.value) {
    tasks.push(loadBinding(), loadCoupons(), loadReports(), loadTips(), loadServiceReminders())
  }
  await Promise.all(tasks)
  uni.stopPullDownRefresh()
})

/** 未登录：清空会员态（今日卡只剩问候 + 品牌句，美容师卡不渲染，无换一换按钮） */
function resetMemberSnapshot() {
  userInfo.value = {}
  boundStaff.value = null
  boundStoreName.value = ''
  issuedStoreCouponCount.value = 0
  redeemCouponCount.value = 0
  myCoupons.value = []
  latestReport.value = null
  serviceFeedReminders.value = []
  tipsItems.value = []
  tipsIndex.value = 0
}

/** 登录态并行拉会员快照；每块独立 try/catch，单块失败只降级自己 */
function loadMemberSnapshot() {
  void loadBinding()
  void loadCoupons()
  void loadReports()
  void loadTips()
  void loadServiceReminders()
}

/** 渠道绑定：仅用于已绑美容师卡；失败/未绑静默整块隐藏（401 属预期） */
async function loadBinding() {
  try {
    const res = await channelApi.getBinding()
    const binding = res.data?.binding
    const staff = binding?.storeStaff
    boundStaff.value = staff
      ? { name: staff.name, title: staff.title ?? null, avatar: staff.avatar?.trim() || null }
      : null
    boundStoreName.value = binding?.store?.name || ''
  } catch {
    boundStaff.value = null
    boundStoreName.value = ''
  }
}

/** 券快照：STORE_VISIT+ISSUED 待用数与可用兑换卡数（chips）+ 完整列表（服务提醒·临期派生） */
async function loadCoupons() {
  try {
    const res = await mallApi.myCoupons()
    const list = res.data || []
    myCoupons.value = list
    issuedStoreCouponCount.value = list.filter(
      (c) => c.kind === 'STORE_VISIT' && c.status === 'ISSUED',
    ).length
    redeemCouponCount.value = list.filter(
      (c) => c.kind === 'REDEEM' && c.status === 'ISSUED',
    ).length
  } catch {
    myCoupons.value = []
    issuedStoreCouponCount.value = 0
    redeemCouponCount.value = 0
  }
}

/**
 * 待领队列：频控（当天被「先不领」/关闭弹窗过不再自动弹）→ 并行拉 grants+points-notices 合并；
 * 单源失败只降级自己（弹窗是增值体验）
 */
async function loadPendingClaims() {
  if (pendingClaimQueue.value.length > 0) return // 本轮弹窗进行中，onShow 重入不重复拉
  if (isClaimPopupDismissedToday()) return
  const [grantsRes, noticesRes] = await Promise.all([
    couponApi.pendingGrants().catch(() => null),
    couponApi.pendingPointsNotices().catch(() => null),
  ])
  if (grantsRes) subscribeTmplId.value = grantsRes.data?.subscribeTmplId ?? null
  pendingClaimQueue.value = mergeClaimQueue(
    grantsRes?.data?.grants ?? [],
    noticesRes?.data?.notices ?? [],
  )
}

/** 弹窗领取成功：券计数 chips 与服务提醒立即刷新 */
function onGrantClaimed() {
  void loadCoupons()
}

/** 测肤快照：最新一条（列表按报告时间倒序；复测提醒数据源） */
async function loadReports() {
  try {
    const res = await skinApi.listReports()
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

async function loadArticles() {
  try {
    const res = await articleApi.list(20)
    articles.value = res.data || []
    articlesError.value = false
  } catch (error) {
    console.error('加载资讯失败:', error)
    articles.value = []
    articlesError.value = true
  }
}

async function loadRecommendProducts() {
  try {
    const res = await productApi.listRecommendations()
    recommendProducts.value = res.data || []
    productsError.value = false
  } catch (error) {
    console.error('加载推荐商品失败:', error)
    recommendProducts.value = []
    productsError.value = true
  }
}

function formatDate(dateStr?: string) {
  if (!dateStr) return ''
  return dateStr.slice(0, 10).replace(/-/g, '.')
}

/** 她的门店：已绑美容师卡 */
function goToMyStore() {
  uni.navigateTo({ url: '/pages/store/bound' })
}

/** 券包：到店券 + 兑换卡两分区 */
function goToCoupons() {
  uni.navigateTo({ url: '/pages/coupons/index' })
}

/** 测肤记录：switchTab 不能带 query，用 storage 标记（同 profile 页惯例） */
function goToSkinRecords() {
  uni.setStorageSync('skinTab', 'record')
  uni.switchTab({ url: '/pages/skin/index' })
}

function goToArticle(article: ArticleListItem) {
  uni.navigateTo({ url: `/pages/article/detail?id=${article.id}` })
}

function goToProduct(product: MallProduct) {
  uni.navigateTo({ url: `/pages/product/detail?slug=${product.slug}` })
}

function goToMall() {
  uni.switchTab({ url: '/pages/mall/index' })
}

/** 应用内扫码入口：uni.scanCode 拿到码链接原文 → 交 /pages/scan 走品牌路由旅程（匿名可扫，登录门槛在领取一步） */
function startScan() {
  uni.scanCode({
    success: (res) => {
      const raw = res.result ?? ''
      const code = parseCodeFromUrl(raw)
      if (!code) {
        uni.showToast({ title: '未识别到产品码', icon: 'none' })
        return
      }
      uni.navigateTo({ url: `/pages/scan/index?q=${encodeURIComponent(raw)}` })
    },
    // 用户取消扫码不打扰
    fail: () => {},
  })
}
</script>

<template>
  <view class="page-root">
    <!-- 品牌带（页面首行，随页滚动不 sticky）：字标区 + 问候与黑 pill CTA 同行，statusBarHeight 让出状态栏 -->
    <view class="brand-band" :style="{ paddingTop: `${statusBarHeight}px` }">
      <view class="brand-band-main">
        <text class="brand-wordmark">LUOLIH-FEN</text>
        <text class="brand-sub">美丽俱乐部 · 你的会员服务中心</text>
      </view>
      <view class="brand-greet-row">
        <text class="brand-greet">{{
          isLoggedIn ? `${greeting}，${displayName}` : '你好，新朋友'
        }}</text>
        <view class="brand-cta" @tap="startScan">
          <text class="brand-cta-text">扫码领积分</text>
        </view>
      </view>
    </view>

    <!-- 今日为你主卡：小芬标识 + 今日一句 + 快捷 chips（会员资产明细归「我的」） -->
    <view class="px-4 pt-3">
      <view class="today-card">
        <!-- 小芬标识行：spark 视觉锤（同问小芬 dock），今日一句是数据模板不加 AI 徽章；
             右端仅 tips 态挂「换一换」（品牌句态无按钮） -->
        <view class="today-head">
          <view class="today-head-spark">
            <UiIcon name="spark" :size="28" color="#2A2A2E" />
          </view>
          <text class="today-head-title">小芬 · 今日为你</text>
          <view v-if="showTipsLine" class="tip-refresh" @tap="shuffleTip">
            <UiIcon name="refresh" :size="22" color="#8A8494" />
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
    </view>

    <!-- 专属美容师卡：仅已绑门店美容师时展示，否则整块隐藏（白卡，同原 advisor 材质） -->
    <view v-if="isLoggedIn && boundStaff" class="px-4 pt-3">
      <view class="staff-card" @tap="goToMyStore">
        <image
          v-if="boundStaff.avatar"
          class="staff-avatar"
          :src="boundStaff.avatar"
          mode="aspectFill"
        />
        <view v-else class="staff-avatar staff-avatar-fallback">
          <text class="staff-avatar-letter">{{ avatarLetter(boundStaff.name) }}</text>
        </view>
        <view class="staff-meta">
          <view class="staff-name-row">
            <text class="staff-name">{{ boundStaff.name }}</text>
            <text v-if="boundStaff.title" class="staff-title">{{ boundStaff.title }}</text>
          </view>
          <text v-if="boundStoreName" class="staff-sub">{{ boundStoreName }}</text>
        </view>
        <text class="staff-link">她的门店 ›</text>
      </view>
    </view>

    <!-- 今日好物：处方化推荐 -->
    <view v-if="productsError" class="section-error" @tap="loadRecommendProducts">
      <text class="section-error-text">今日推荐加载失败</text>
      <text class="section-error-retry">点击重试 ›</text>
    </view>
    <view v-else-if="recommendProducts.length > 0" class="px-4 pt-5">
      <view class="section-header flex items-center justify-between">
        <text class="section-title">今日好物</text>
        <view class="flex items-center gap-1" @tap="goToMall">
          <text class="more-text">全部好物</text>
          <text class="more-arrow">›</text>
        </view>
      </view>
      <scroll-view class="mt-3 whitespace-nowrap" scroll-x :show-scrollbar="false">
        <view class="inline-flex gap-3">
          <view
            v-for="product in recommendProducts"
            :key="product.id"
            class="recommend-card inline-block overflow-hidden rounded-xl"
            @tap="goToProduct(product)"
          >
            <view class="recommend-cover-wrap">
              <image
                class="recommend-cover w-full"
                :src="product.coverImage || '/static/logo-mark.png'"
                mode="aspectFill"
              />
            </view>
            <view class="p-2.5">
              <text class="recommend-name block">{{ product.name }}</text>
              <!-- 理由优先:选品信号命中展示理由(◦ 前缀玫瑰色),缺失回落商品卖点 -->
              <text
                v-if="product.reason?.text || product.shortDescription"
                class="recommend-reason block"
                :class="{ 'recommend-reason--why': !!product.reason?.text }"
              >
                {{ product.reason?.text ? `◦ ${product.reason.text}` : product.shortDescription }}
              </text>
              <view class="recommend-price-row">
                <text class="recommend-price">¥{{ formatPrice(product.priceFen) }}</text>
                <text
                  v-if="product.originalPriceFen && product.originalPriceFen > product.priceFen"
                  class="recommend-price-original"
                >
                  ¥{{ formatPrice(product.originalPriceFen) }}
                </text>
              </view>
            </view>
          </view>
        </view>
      </scroll-view>
    </view>

    <!-- 视频号直播卡：今日好物之后、精选内容之前；直播中/预告两态，未配置 sph id、接口不可用（100008 等）时整体不渲染 -->
    <ChannelsLiveCard />

    <!-- 精选内容：失败显示可重试错误行，不让区块凭空消失 -->
    <view v-if="articlesError" class="section-error section-error-last" @tap="loadArticles">
      <text class="section-error-text">精选内容加载失败</text>
      <text class="section-error-retry">点击重试 ›</text>
    </view>
    <view v-else-if="articles.length > 0" class="home-bottom-pad px-4 pt-5">
      <view class="section-header">
        <text class="section-title">精选内容</text>
      </view>

      <!-- 置顶大卡 -->
      <view
        v-if="pinnedArticle"
        class="article-hero mt-3 overflow-hidden rounded-xl"
        @tap="goToArticle(pinnedArticle)"
      >
        <image
          class="hero-cover w-full"
          :src="pinnedArticle.coverImage || '/static/logo-mark.png'"
          mode="aspectFill"
        />
        <view class="p-4">
          <view class="flex items-center gap-2">
            <view v-if="pinnedArticle.category" class="category-tag">
              <text class="category-tag-text">{{ pinnedArticle.category }}</text>
            </view>
            <text v-if="pinnedArticle.isPinned" class="pin-badge">置顶</text>
          </view>
          <text class="hero-title mt-2 block">{{ pinnedArticle.title }}</text>
          <text v-if="pinnedArticle.summary" class="hero-summary mt-1 block">
            {{ pinnedArticle.summary }}
          </text>
          <text class="hero-meta mt-2 block">{{ formatDate(pinnedArticle.publishedAt) }}</text>
        </view>
      </view>

      <!-- 文章行卡列表 -->
      <view class="mt-3 flex flex-col gap-3">
        <view
          v-for="article in listArticles"
          :key="article.id"
          class="article-row flex gap-3 overflow-hidden rounded-xl p-3"
          @tap="goToArticle(article)"
        >
          <image
            class="row-cover h-160rpx w-160rpx flex-shrink-0 rounded-lg"
            :src="article.coverImage || '/static/logo-mark.png'"
            mode="aspectFill"
          />
          <view class="min-w-0 flex flex-1 flex-col justify-between">
            <text class="row-title">{{ article.title }}</text>
            <view class="flex flex-col gap-1">
              <text v-if="article.summary" class="row-summary">{{ article.summary }}</text>
              <view class="flex items-center gap-2">
                <text v-if="article.category" class="row-meta">{{ article.category }}</text>
                <text class="row-meta">{{ formatDate(article.publishedAt) }}</text>
                <text v-if="article.viewCount" class="row-meta">{{ article.viewCount }} 阅读</text>
              </view>
            </view>
          </view>
        </view>
      </view>
    </view>

    <!-- 领券弹窗（券发放反馈 C2+D2）：券+积分合并队列非空挂载，逐张展示；先不领/✕ 记当天频控 -->
    <CouponClaimModal
      v-if="pendingClaimQueue.length > 0"
      :queue="pendingClaimQueue"
      :subscribe-tmpl-id="subscribeTmplId"
      @claimed="onGrantClaimed"
      @close="pendingClaimQueue = []"
    />
  </view>
</template>

<style lang="scss" scoped>
.page-root {
  min-height: 100vh;
  background-color: #f6f5f8;
}

/* 底部留白避开常驻问小芬 dock（130rpx 悬浮 + ~92rpx 高） */
.home-bottom-pad {
  padding-bottom: calc(env(safe-area-inset-bottom) + 240rpx);
}

/* 品牌带：字标区 + 问候/黑 pill CTA 同行（首行随页滚动） */
.brand-band {
  display: flex;
  flex-direction: column;
  margin: 20rpx 32rpx 0;
}

.brand-band-main {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

/* 字标（LUOLIH-FEN）：样式单源 uni.scss mixin（与全站公共品牌头同源） */
.brand-wordmark {
  @include mc-brand-wordmark;
}

/* 问候与 CTA 同行：问候占满按钮左侧剩余宽（ellipsis 仅超长兜底），按钮固定不缩 */
.brand-greet-row {
  display: flex;
  align-items: center;
  gap: 24rpx;
  margin: 26rpx 0 16rpx;
}

/* 问候（Songti 衬线 400 不加粗；34rpx 保证最坏态「晚上好，」+8 字名+… 在按钮左侧单行放下） */
.brand-greet {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  font-family: 'Songti SC', 'STSong', 'Noto Serif SC', 'Source Han Serif SC', serif;
  font-size: 34rpx;
  font-weight: 400;
  line-height: 1.3;
  letter-spacing: 1rpx;
  color: #2a2a2e;
  white-space: nowrap;
  text-overflow: ellipsis;
}

/* 副标（紧跟字标下）：样式单源 uni.scss mixin（与全站公共品牌头同源） */
.brand-sub {
  @include mc-brand-sub;
}

.brand-cta {
  flex-shrink: 0;
  background: #1c1c22;
  border-radius: 999rpx;
  padding: 20rpx 32rpx;
  transition: transform 0.2s ease;

  &:active {
    transform: scale(0.97);
  }
}

.brand-cta-text {
  font-size: 24rpx;
  font-weight: 600;
  color: #ffffff;
  letter-spacing: 2rpx;
}

/* 今日为你主卡：对齐员工端 lf-card--lilac（淡紫→白渐变 + 圆角 44rpx + 发丝线 + 轻投影） */
.today-card {
  background: linear-gradient(180deg, #f7f2fb 0%, #ffffff 100%);
  border-radius: 44rpx;
  border: 1rpx solid #d2c2e8;
  box-shadow: 0 20rpx 56rpx rgba(42, 42, 46, 0.05);
  padding: 30rpx 28rpx;
}

/* 小芬标识行：lime 圆底 + 深色 spark（问小芬视觉锤，对齐员工端；结构仿 mono today.vue brief__head） */
.today-head {
  display: flex;
  align-items: center;
  gap: 14rpx;
}

.today-head-spark {
  width: 44rpx;
  height: 44rpx;
  border-radius: 50%;
  background: #e8edc8;
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
}

.today-head-title {
  font-size: 26rpx;
  font-weight: 500;
  color: #2a2a2e;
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
  font-size: 20rpx;
  color: #8a8494;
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
  background: #8a8a92;
  flex: none;
}

.service-reminder-text {
  flex: 1;
  min-width: 0;
  font-size: 22rpx;
  color: #8a8a92;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.service-reminder-arrow {
  font-size: 22rpx;
  color: #8a8a92;
  flex: none;
}

/* 专属美容师卡：白卡 + 发丝线（沿用原 advisor 材质），仅已绑美容师时展示 */
.staff-card {
  display: flex;
  align-items: center;
  gap: 22rpx;
  background: rgba(255, 255, 255, 0.92);
  border: 1rpx solid rgba(210, 194, 232, 0.4);
  border-radius: 40rpx;
  padding: 28rpx;
  transition: opacity 0.2s ease;

  &:active {
    opacity: 0.85;
  }
}

.staff-avatar {
  width: 84rpx;
  height: 84rpx;
  border-radius: 50%;
  background: #efe8f7;
  border: 2rpx solid rgba(210, 194, 232, 0.8);
  flex-shrink: 0;
}

.staff-avatar-fallback {
  display: flex;
  align-items: center;
  justify-content: center;
}

.staff-avatar-letter {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 34rpx;
  font-weight: 700;
  color: #6e47b0;
}

.staff-meta {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6rpx;
  overflow: hidden;
}

.staff-name-row {
  display: flex;
  align-items: center;
  gap: 12rpx;
  overflow: hidden;
}

.staff-name {
  font-size: 30rpx;
  font-weight: 600;
  color: #2a2a2e;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.staff-title {
  font-size: 20rpx;
  color: #6e47b0;
  background: #efe8f7;
  border-radius: 999rpx;
  padding: 2rpx 12rpx;
  flex-shrink: 0;
}

.staff-sub {
  font-size: 22rpx;
  color: #8a8a92;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.staff-link {
  font-size: 22rpx;
  font-weight: 600;
  color: #6e47b0;
  flex-shrink: 0;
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
  color: #6e47b0;
}

/* 区块标题：衬线（演示 serif 标题语言） */
.section-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.section-title {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 32rpx;
  font-weight: 700;
  color: #2a2a2e;
  letter-spacing: 1rpx;
}

.more-text {
  font-size: 24rpx;
  color: #8a8a92;
}

.more-arrow {
  font-size: 28rpx;
  color: #8a8a92;
}

/* 精选内容 */
.article-hero {
  background: #ffffff;
  border: 1rpx solid rgba(210, 194, 232, 0.4);
  box-shadow: 0 10rpx 28rpx rgba(79, 61, 120, 0.05);

  transition: opacity 0.2s ease;

  &:active {
    opacity: 0.85;
  }
}

.hero-cover {
  height: 340rpx;
}

.hero-title {
  font-size: 32rpx;
  font-weight: 700;
  color: #2a2a2e;
  line-height: 1.4;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
}

.hero-summary {
  font-size: 24rpx;
  color: #8a8a92;
  line-height: 1.5;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
}

.hero-meta {
  font-size: 22rpx;
  color: #5c5c64;
}

.category-tag {
  background: #efe8f7;
  border-radius: 8rpx;
  padding: 4rpx 12rpx;
}

.category-tag-text {
  font-size: 20rpx;
  color: #6e47b0;
  font-weight: 600;
}

.pin-badge {
  font-size: 20rpx;
  color: #6e47b0;
  font-weight: 700;
}

/* 文章行卡 */
.article-row {
  background: #ffffff;
  border: 1rpx solid rgba(210, 194, 232, 0.4);

  transition: opacity 0.2s ease;

  &:active {
    opacity: 0.85;
  }
}

.row-cover {
  background: rgba(110, 71, 176, 0.08);
}

.row-title {
  font-size: 28rpx;
  font-weight: 700;
  color: #2a2a2e;
  line-height: 1.4;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
}

.row-summary {
  font-size: 22rpx;
  color: #8a8a92;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 1;
  overflow: hidden;
}

.row-meta {
  font-size: 22rpx;
  color: #5c5c64;
}

/* 为你推荐 */
.recommend-card {
  width: 240rpx;
  background: #ffffff;
  border: 1rpx solid rgba(210, 194, 232, 0.4);
  white-space: normal;

  transition: opacity 0.2s ease;

  &:active {
    opacity: 0.85;
  }
}

.recommend-cover-wrap {
  position: relative;
}

.recommend-cover {
  height: 240rpx;
}

/* 推荐理由行:reason 缺失回落 short_description,最多两行截断 */
.recommend-reason {
  margin-top: 4rpx;
  font-size: 20rpx;
  color: #8a8a92;
  line-height: 1.4;
  display: -webkit-box;
  overflow: hidden;
  text-overflow: ellipsis;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}

/* 理由命中变体:品牌紫细字 + ◦ 前缀(理由优先替换,缺失回落灰色卖点行) */
.recommend-reason--why {
  color: #6e47b0;
}

.recommend-price-row {
  margin-top: 6rpx;
  display: flex;
  align-items: baseline;
  gap: 8rpx;
}

.recommend-price {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 30rpx;
  font-weight: 700;
  color: #2a2a2e;
}

.recommend-price-original {
  font-size: 20rpx;
  color: #b6b2bc;
  text-decoration: line-through;
}

.recommend-name {
  font-size: 24rpx;
  font-weight: 600;
  color: #2a2a2e;
  line-height: 1.4;
  height: 68rpx;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
}

/* 区块加载失败错误行：白卡 + 发丝线，整行可点重试 */
.section-error {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8rpx;
  margin: 40rpx 32rpx 0;
  padding: 24rpx;
  background: #ffffff;
  border: 1rpx solid rgba(210, 194, 232, 0.4);
  border-radius: 24rpx;

  transition: opacity 0.2s ease;

  &:active {
    opacity: 0.6;
  }
}

.section-error-last {
  margin-bottom: 32rpx;
}

.section-error-text {
  font-size: 24rpx;
  color: #5c5c64;
}

.section-error-retry {
  font-size: 24rpx;
  font-weight: 600;
  color: #6e47b0;
}
</style>

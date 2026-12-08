<script setup lang="ts">
import type { DeskChip, ServiceSummary } from '@/api/serviceDesk'
import { computed, ref } from 'vue'
import { REMINDER_TYPE_TEXT } from '@/api/serviceDesk'
import { openAssistantSheet } from '@/composables/useAssistantSheet'

const props = defineProps<{
  isLoggedIn: boolean
  summary: ServiceSummary | null
  loading?: boolean
}>()

const emit = defineEmits<{
  (e: 'openFeed'): void
}>()

/**
 * 问一问条（收起态）+ 小芬提示区（展开态）：
 * 首页静默形态是「问小芬：今天该做什么？」问一问条（员工端今天页 dock 同模式），
 * 点开后展开小芬的提示——问候 + 建议 chips + 服务提醒 + 人工服务融合在此。
 * 展开是当次会话行为，不持久化：下次进首页回到问一问条。
 */
const expanded = ref(false)

function toggleExpanded() {
  expanded.value = !expanded.value
}

/** 问一问条 tap：登录用户展开提示区；未登录先引导登录（其余首页入口同口径） */
function onAskTap() {
  if (!props.isLoggedIn) {
    uni.navigateTo({ url: '/pages/login' })
    return
  }
  expanded.value = true
}

/** 头部副题：数量/空态/加载中三种口径（与「小芬」同行展示） */
const headSub = computed(() => {
  const n = props.summary?.reminders?.length ?? 0
  if (n > 0) return `今天有 ${n} 个服务提醒`
  if (props.loading && !props.summary) return '正在查看…'
  return '今天暂无提醒'
})

/** 开屏问候（服务端拼装真实快照；null/loading 首帧不渲染不闪） */
const greetingText = computed(() => props.summary?.greeting?.text ?? '')

/** 建议 chips（服务端按提醒类型动态映射 + 兜底补位） */
const chips = computed<DeskChip[]>(() => props.summary?.chips ?? [])

/** tabBar 页路径（switchTab 与 navigateTo 分流） */
const TAB_PATHS = new Set([
  '/pages/index',
  '/pages/mall/index',
  '/pages/order/list',
  '/pages/profile/index',
])

function runChipAction(action: DeskChip['action']) {
  if (action.type === 'chat') {
    // 带初始问题拉起底部对话抽屉（不再跳独立对话页）
    openAssistantSheet({ q: action.q })
  } else if (TAB_PATHS.has(action.url)) {
    uni.switchTab({ url: action.url })
  } else {
    uni.navigateTo({ url: action.url })
  }
}

/** 人工服务入口（原会员卡双格集成于此：AI 主入口之下的人工兜底） */
function goToStaff() {
  uni.navigateTo({ url: '/pages/staff/index' })
}

function goToCustomerService() {
  uni.navigateTo({ url: '/pages/service/index' })
}

/** 主入口：深入交流拉起底部对话抽屉（会话带历史回放，可继续深聊） */
function goAssistant() {
  openAssistantSheet()
}
</script>

<template>
  <view>
    <!-- 收起态：问一问条（lime 四芒星 + 「问小芬」占位 + 黑 pill 问一问），tap 展开 -->
    <view v-if="!expanded" class="ask-bar" @tap="onAskTap">
      <view class="ask-spark">
        <text class="ask-spark-glyph">✦</text>
      </view>
      <text class="ask-hint">问小芬：今天该做什么？</text>
      <view class="ask-cta">
        <text class="ask-cta-text">问一问</text>
      </view>
    </view>

    <!-- 展开态：小芬提示区（问候 → 建议 chips → 服务提醒 → AI 深聊入口 → 人工服务） -->
    <view v-else class="desk-card">
      <!-- 头部：小芬 lime 四芒星 + 副题 + 收起开关（点击头部收回问一问条） -->
      <view class="desk-head" @tap="toggleExpanded">
        <view class="xf-avatar">
          <text class="xf-spark-glyph">✦</text>
        </view>
        <view class="head-line">
          <text class="head-title">小芬</text>
          <text class="head-sub">{{ headSub }}</text>
        </view>
        <view class="head-spacer" />
        <!-- 88rpx 透明热区包 44rpx 视觉圆，命中区达平台最小触控标准 -->
        <view class="collapse-hit" @tap.stop="toggleExpanded">
          <view class="collapse-toggle">
            <view class="toggle-arrow" />
          </view>
        </view>
      </view>

      <view v-if="greetingText" class="greeting-block">
        <text class="greeting-text">{{ greetingText }}</text>
      </view>

      <!-- 建议 chips：提醒驱动的可点击建议（chat 带初始问题进对话页 / path 直达） -->
      <scroll-view v-if="chips.length" class="chip-row" scroll-x :show-scrollbar="false">
        <view v-for="chip in chips" :key="chip.id" class="chip" @tap="runChipAction(chip.action)">
          <text class="chip-text">{{ chip.label }}</text>
        </view>
      </scroll-view>

      <view
        v-for="item in summary?.reminders?.slice(0, 3) ?? []"
        :key="item.id"
        class="reminder-row"
        :class="{ unread: !item.readAt }"
        @tap="emit('openFeed')"
      >
        <view v-if="!item.readAt" class="dot" />
        <view class="reminder-main">
          <view class="reminder-title-row">
            <text class="reminder-tag">{{ REMINDER_TYPE_TEXT[item.type] }}</text>
            <text class="reminder-title">{{ item.title }}</text>
          </view>
          <text class="reminder-body">{{ item.body }}</text>
        </view>
      </view>

      <!-- 次要入口：全量服务动态（时间线页） -->
      <view v-if="(summary?.reminders?.length ?? 0) > 0" class="feed-link" @tap="emit('openFeed')">
        <text>全部服务动态</text>
        <text class="feed-arrow">›</text>
      </view>

      <!-- 主入口：深入交流进入对话页（浅分割线与提醒区隔开） -->
      <view class="ask-sec">
        <view class="ask-btn" @tap="goAssistant">
          <text>还有问题？问问小芬</text>
          <text class="ask-arrow">→</text>
        </view>
      </view>

      <!-- 人工服务（原会员卡双格集成）：AI 之下的人工兜底，一对一顾问 / 转人工咨询 -->
      <view class="human-sec">
        <view class="human-item" @tap="goToStaff">
          <view class="human-icon">
            <text class="human-icon-text">顾问</text>
          </view>
          <view class="human-text">
            <text class="human-title">专属顾问</text>
            <text class="human-sub">一对一 · 懂你所需</text>
          </view>
        </view>
        <view class="human-divider" />
        <view class="human-item" @tap="goToCustomerService">
          <view class="human-icon">
            <text class="human-icon-text">咨询</text>
          </view>
          <view class="human-text">
            <text class="human-title">在线咨询</text>
            <text class="human-sub">有问必答 · 随时待命</text>
          </view>
        </view>
      </view>
    </view>
  </view>
</template>

<style scoped>
/* 问一问条：白底胶囊直接落在页面底色上（员工端今天页 dock 同模式） */
.ask-bar {
  display: flex;
  align-items: center;
  margin: 24rpx 32rpx 0;
  padding: 16rpx 16rpx 16rpx 20rpx;
  background: #ffffff;
  border: 1rpx solid rgba(210, 194, 232, 0.4);
  border-radius: 999rpx;
  box-shadow: 0 6rpx 20rpx rgba(79, 61, 120, 0.06);
  transition: opacity 0.2s ease;
}
.ask-bar:active {
  opacity: 0.85;
}
/* 四芒星：lime 圆底 + 橄榄色星（小芬视觉锤，与对话页 AI 头像同族） */
.ask-spark {
  width: 60rpx;
  height: 60rpx;
  border-radius: 50%;
  background: #eef2d3;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.ask-spark-glyph {
  font-size: 30rpx;
  color: #55611c;
  line-height: 1;
}
.ask-hint {
  flex: 1;
  min-width: 0;
  margin-left: 20rpx;
  font-size: 26rpx;
  color: #9b9ba3;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/* 问一问：黑 pill CTA（员工端 dock 同款） */
.ask-cta {
  flex-shrink: 0;
  margin-left: 16rpx;
  padding: 16rpx 30rpx;
  background: #1c1c22;
  border-radius: 999rpx;
  transition: transform 0.2s ease;
}
.ask-bar:active .ask-cta {
  transform: scale(0.97);
}
.ask-cta-text {
  font-size: 24rpx;
  font-weight: 600;
  color: #ffffff;
  letter-spacing: 1rpx;
}
/* 展开态：小芬提示区卡：浅紫 lilac 底（AI/服务语义底色） */
.desk-card {
  margin: 24rpx 32rpx 0;
  background: linear-gradient(180deg, #f4f0f9, #efe8f7);
  border: 1rpx solid rgba(210, 194, 232, 0.6);
  border-radius: 40rpx;
  padding: 32rpx;
  color: #2a2a2e;
}
.desk-head {
  display: flex;
  align-items: center;
  transition: opacity 0.2s ease;
}
.desk-head:active {
  opacity: 0.85;
}
/* 小芬头像：lime 圆底 + 四芒星（替换原紫轨道球，对齐问一问条视觉） */
.xf-avatar {
  width: 72rpx;
  height: 72rpx;
  border-radius: 50%;
  background: #eef2d3;
  box-shadow: 0 4rpx 14rpx rgba(122, 138, 40, 0.18);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  margin-right: 20rpx;
}
.xf-spark-glyph {
  font-size: 34rpx;
  color: #55611c;
  line-height: 1;
}
/* 标题与副题分两行（长标题不与副题抢宽）：标题加粗衬线、副题灰字 */
.head-line {
  display: flex;
  flex-direction: column;
  gap: 2rpx;
  min-width: 0;
}
.head-title {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 30rpx;
  font-weight: 700;
  color: #2a2a2e;
  letter-spacing: 1rpx;
}
.head-sub {
  font-size: 22rpx;
  color: #8a8a92;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.head-spacer {
  flex: 1;
}
.collapse-hit {
  width: 88rpx;
  height: 88rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  margin: -22rpx -20rpx -22rpx 0;
}
.collapse-toggle {
  width: 44rpx;
  height: 44rpx;
  border-radius: 50%;
  background: rgba(42, 42, 46, 0.06);
  display: flex;
  align-items: center;
  transition: background 0.2s ease;
  justify-content: center;
}
.collapse-hit:active .collapse-toggle {
  background: rgba(42, 42, 46, 0.12);
}
/* 展开态箭头朝上（点击收回问一问条） */
.toggle-arrow {
  width: 14rpx;
  height: 14rpx;
  border-left: 3rpx solid rgba(42, 42, 46, 0.6);
  border-top: 3rpx solid rgba(42, 42, 46, 0.6);
  transform: rotate(45deg);
  margin-top: 4rpx;
}
/* 开屏问候：白底圆角块衬线文案（serif 问候为主角，玻璃卡上叠白卡） */
.greeting-block {
  margin-top: 24rpx;
  padding: 20rpx 24rpx;
  border-radius: 20rpx;
  background: rgba(255, 255, 255, 0.85);
  border: 1rpx solid rgba(210, 194, 232, 0.45);
}
.greeting-text {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 28rpx;
  font-weight: 600;
  color: #2a2a2e;
  line-height: 1.7;
}
/* 建议 chips：横向滚动胶囊（白底 + 紫描边），tap 反馈 */
.chip-row {
  margin-top: 20rpx;
  white-space: nowrap;
}
.chip {
  display: inline-flex;
  align-items: center;
  padding: 12rpx 24rpx;
  border-radius: 999rpx;
  border: 2rpx solid rgba(210, 194, 232, 0.9);
  background: #ffffff;
  margin-right: 14rpx;
}
.chip:active {
  background: #efe8f7;
}
.chip-text {
  font-size: 24rpx;
  color: #2a2a2e;
}
.reminder-row {
  display: flex;
  align-items: flex-start;
  margin-top: 24rpx;
}
.dot {
  width: 12rpx;
  height: 12rpx;
  border-radius: 50%;
  background: #b7c85a;
  margin-top: 12rpx;
  margin-right: 14rpx;
  flex-shrink: 0;
}
.reminder-main {
  min-width: 0;
  flex: 1;
}
.reminder-title-row {
  display: flex;
  align-items: flex-start;
}
.reminder-tag {
  flex-shrink: 0;
  margin-right: 10rpx;
  padding: 2rpx 10rpx;
  border-radius: 6rpx;
  background: rgba(110, 71, 176, 0.1);
  font-size: 18rpx;
  font-weight: 600;
  color: #6e47b0;
  line-height: 1.6;
}
.reminder-title {
  flex: 1;
  min-width: 0;
  font-size: 28rpx;
  font-weight: 500;
  color: #2a2a2e;
  line-height: 1.5;
  display: -webkit-box;
  overflow: hidden;
  text-overflow: ellipsis;
  -webkit-line-clamp: 1;
  -webkit-box-orient: vertical;
}
.reminder-body {
  display: -webkit-box;
  margin-top: 4rpx;
  font-size: 24rpx;
  color: #5c5c64;
  line-height: 1.5;
  overflow: hidden;
  text-overflow: ellipsis;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}
/* 次要入口：全量服务动态小字行（右对齐带箭头） */
.feed-link {
  margin-top: 20rpx;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  font-size: 22rpx;
  color: #8a8a92;
}
.feed-link:active {
  opacity: 0.7;
}
.feed-arrow {
  margin-left: 4rpx;
  font-size: 26rpx;
}
/* 主入口：还有问题问小芬（紫字行 + 右箭头，进对话独立页深聊） */
.ask-sec {
  margin-top: 8rpx;
  padding-top: 8rpx;
}
.ask-btn {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10rpx;
  padding: 20rpx 4rpx 8rpx;
  color: #6e47b0;
  font-size: 26rpx;
  font-weight: 500;
}
.ask-btn:active {
  opacity: 0.8;
}
.ask-arrow {
  font-size: 28rpx;
}
/* 人工服务双入口（原会员卡双格集成，样式收敛）：主按钮之下的次级行 */
.human-sec {
  margin-top: 20rpx;
  padding-top: 20rpx;
  border-top: 2rpx solid rgba(42, 42, 46, 0.06);
  display: flex;
  align-items: stretch;
}
.human-item {
  flex: 1;
  display: flex;
  align-items: center;
  gap: 16rpx;
  padding: 4rpx 8rpx;
  transition: opacity 0.2s ease;
}
.human-item:active {
  opacity: 0.85;
}
.human-divider {
  width: 2rpx;
  background: rgba(42, 42, 46, 0.08);
  margin: 4rpx 12rpx;
}
.human-icon {
  width: 60rpx;
  height: 60rpx;
  border-radius: 16rpx;
  background: rgba(110, 71, 176, 0.1);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.human-icon-text {
  font-size: 20rpx;
  font-weight: 700;
  color: #6e47b0;
}
.human-text {
  display: flex;
  flex-direction: column;
  gap: 2rpx;
  overflow: hidden;
}
.human-title {
  font-size: 26rpx;
  font-weight: 700;
  color: #2a2a2e;
}
.human-sub {
  font-size: 20rpx;
  color: #5c5c64;
}
</style>

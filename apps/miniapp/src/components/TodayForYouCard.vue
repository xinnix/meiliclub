<script setup lang="ts">
import type { ServiceSummary } from '@/api/serviceDesk'
import { ref } from 'vue'

defineProps<{
  isLoggedIn: boolean
  summary: ServiceSummary | null
  loading?: boolean
}>()

const emit = defineEmits<{
  (e: 'login'): void
  (e: 'openFeed'): void
}>()

/** 收起状态持久化：用户明确关掉的卡片，下次进首页不再展开（getStorageSync 同步，setup 直读避免小程序端首帧闪展开态） */
const COLLAPSE_KEY = 'today_card_collapsed'
const collapsed = ref(uni.getStorageSync(COLLAPSE_KEY) === '1')

function toggleCollapsed() {
  collapsed.value = !collapsed.value
  uni.setStorageSync(COLLAPSE_KEY, collapsed.value ? '1' : '0')
}
</script>

<template>
  <view class="tody-card" :class="{ collapsed }">
    <!-- 头部：标题 + 未读徽标 + 收起开关（toggle 不冒泡；收起态整行点击=展开，展开态登录点击=进服务动态） -->
    <view
      class="today-head"
      :class="{ tappable: isLoggedIn }"
      @tap="isLoggedIn && (collapsed ? toggleCollapsed() : emit('openFeed'))"
    >
      <text class="today-title">今日为你</text>
      <view v-if="(summary?.unreadCount ?? 0) > 0" class="unread-badge">
        <text class="unread-num">{{
          summary!.unreadCount > 99 ? '99+' : summary!.unreadCount
        }}</text>
      </view>
      <view class="head-spacer" />
      <view v-if="isLoggedIn && !collapsed" class="menu-arrow" />
      <!-- 88rpx 透明热区包 44rpx 视觉圆，命中区达平台最小触控标准 -->
      <view class="collapse-hit" @tap.stop="toggleCollapsed">
        <view class="collapse-toggle" :class="{ down: collapsed }">
          <view class="toggle-arrow" />
        </view>
      </view>
    </view>

    <!-- 未登录：登录引导态 -->
    <template v-if="!isLoggedIn">
      <template v-if="!collapsed">
        <text class="today-empty">登录后，Remo 会在这里为你跟进订单物流、使用周期和专属服务</text>
        <view class="login-cta" @tap="emit('login')">
          <text>登录解锁专属服务</text>
        </view>
      </template>
    </template>

    <!-- 登录态：动态摘要 + 红点 -->
    <template v-else>
      <template v-if="!collapsed">
        <template v-if="(summary?.reminders?.length ?? 0) > 0">
          <view
            v-for="item in summary!.reminders.slice(0, 3)"
            :key="item.id"
            class="reminder-row"
            :class="{ unread: !item.readAt }"
            @tap="emit('openFeed')"
          >
            <view v-if="!item.readAt" class="dot" />
            <view class="reminder-main">
              <text class="reminder-title">{{ item.title }}</text>
              <text class="reminder-body">{{ item.body }}</text>
            </view>
          </view>
        </template>
        <text v-else-if="!loading" class="today-empty">
          Remo 会在这里提醒你物流进展和使用小贴士，有需要随时召唤我
        </text>
      </template>
    </template>
  </view>
</template>

<style scoped>
.tody-card {
  margin: 24rpx 32rpx 0;
  background: linear-gradient(135deg, #8e4553 0%, #a35a67 100%);
  border-radius: 28rpx;
  padding: 32rpx;
  color: #fff;
}
.tody-card.collapsed {
  padding: 24rpx 32rpx;
}
.today-head {
  display: flex;
  align-items: center;
}
.today-head.tappable:active {
  opacity: 0.85;
}
.today-title {
  font-size: 32rpx;
  font-weight: 600;
  color: #fff;
}
.unread-badge {
  margin-left: 12rpx;
  min-width: 32rpx;
  height: 32rpx;
  padding: 0 8rpx;
  border-radius: 999rpx;
  background: #f7e6b8;
  display: flex;
  align-items: center;
  justify-content: center;
}
.unread-num {
  font-size: 20rpx;
  color: #6b4a2b;
  font-weight: 600;
}
.head-spacer {
  flex: 1;
}
.menu-arrow {
  width: 14rpx;
  height: 14rpx;
  border-top: 3rpx solid rgba(255, 255, 255, 0.7);
  border-right: 3rpx solid rgba(255, 255, 255, 0.7);
  transform: rotate(45deg);
  margin-right: 20rpx;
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
  background: rgba(255, 255, 255, 0.18);
  display: flex;
  align-items: center;
  justify-content: center;
}
.collapse-hit:active .collapse-toggle {
  background: rgba(255, 255, 255, 0.3);
}
/* 展开态箭头朝上（点击收起），收起态翻转朝下（点击展开） */
.toggle-arrow {
  width: 14rpx;
  height: 14rpx;
  border-left: 3rpx solid rgba(255, 255, 255, 0.85);
  border-top: 3rpx solid rgba(255, 255, 255, 0.85);
  transform: rotate(45deg);
  margin-top: 4rpx;
  transition: transform 0.2s ease;
}
.collapse-toggle.down .toggle-arrow {
  transform: rotate(225deg);
  margin-top: 0;
  margin-bottom: 4rpx;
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
  background: #f7e6b8;
  margin-top: 12rpx;
  margin-right: 14rpx;
  flex-shrink: 0;
}
.reminder-main {
  min-width: 0;
  flex: 1;
}
.reminder-title {
  display: block;
  font-size: 28rpx;
  font-weight: 500;
  color: #fff;
}
.reminder-body {
  display: -webkit-box;
  margin-top: 4rpx;
  font-size: 24rpx;
  color: rgba(255, 255, 255, 0.82);
  line-height: 1.5;
  overflow: hidden;
  text-overflow: ellipsis;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}
.today-empty {
  display: block;
  margin-top: 16rpx;
  font-size: 24rpx;
  color: rgba(255, 255, 255, 0.82);
  line-height: 1.6;
}
.login-cta {
  margin-top: 24rpx;
  align-self: flex-start;
  display: inline-flex;
  padding: 14rpx 36rpx;
  border-radius: 999rpx;
  background: rgba(255, 255, 255, 0.92);
}
.login-cta text {
  font-size: 26rpx;
  color: #8e4553;
  font-weight: 500;
}
</style>

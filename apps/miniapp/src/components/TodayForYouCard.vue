<script setup lang="ts">
import type { ServiceSummary } from '@/api/serviceDesk'

defineProps<{
  isLoggedIn: boolean
  summary: ServiceSummary | null
  loading?: boolean
}>()

const emit = defineEmits<{
  (e: 'login'): void
  (e: 'openFeed'): void
}>()
</script>

<template>
  <view class="tody-card">
    <!-- 未登录：登录引导态 -->
    <template v-if="!isLoggedIn">
      <view class="today-head">
        <text class="today-title">今日为你</text>
      </view>
      <text class="today-empty">登录后，Remo 会在这里为你跟进订单物流、使用周期和专属服务</text>
      <view class="login-cta" @tap="emit('login')">
        <text>登录解锁专属服务</text>
      </view>
    </template>

    <!-- 登录态：动态摘要 + 红点 -->
    <template v-else>
      <view class="today-head" @tap="emit('openFeed')">
        <text class="today-title">今日为你</text>
        <view v-if="(summary?.unreadCount ?? 0) > 0" class="unread-badge">
          <text class="unread-num">{{
            summary!.unreadCount > 99 ? '99+' : summary!.unreadCount
          }}</text>
        </view>
        <view class="head-spacer" />
        <view class="menu-arrow" />
      </view>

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
  </view>
</template>

<style scoped>
.tody-card {
  margin: 24rpx 16rpx 0;
  background: linear-gradient(135deg, #8e4553 0%, #a35a67 100%);
  border-radius: 28rpx;
  padding: 32rpx;
  color: #fff;
}
.today-head {
  display: flex;
  align-items: center;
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

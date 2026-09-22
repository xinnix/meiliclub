<script setup lang="ts">
import { onShow } from '@dcloudio/uni-app'
import { ref } from 'vue'
import { customerServiceApi } from '@/api/customerService'
import { useCustomerService } from '@/composables/useCustomerService'

definePage({
  style: {
    navigationBarBackgroundColor: '#F5FAFF',
    navigationBarTextStyle: 'black',
    navigationBarTitleText: '在线咨询',
    backgroundColor: '#F5FAFF',
  },
})

const DEFAULT_WELCOME = '您好，有什么可以帮您？'

// 常见问题（静态文案，运营级调整在后端「系统设置」中改欢迎语）
const FAQS = [
  {
    q: '客服服务时间是什么时候？',
    a: 'AI 助手 24 小时在线，人工服务时间为每天 9:00 - 21:00。',
  },
  {
    q: '如何联系专属销售顾问？',
    a: '在「销售顾问」页点击顾问卡片，长按识别二维码添加企业微信即可。',
  },
  {
    q: '下单后多久发货？',
    a: '支付完成后 48 小时内发货，发货后可在「我的订单」查看物流。',
  },
  {
    q: '如何查询我的订单？',
    a: '在「我的 - 我的订单」中可查看全部订单与当前状态。',
  },
]

const welcome = ref(DEFAULT_WELCOME)
const submitting = ref(false)
const { open } = useCustomerService()

onShow(async () => {
  try {
    const res = await customerServiceApi.getEntry()
    if (res.data?.welcome) {
      welcome.value = res.data.welcome
    }
  } catch {
    // 拉取失败用默认欢迎语，不阻塞页面
  }
})

async function startChat() {
  if (submitting.value) return
  submitting.value = true
  try {
    await open()
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <view class="page-root">
    <!-- 欢迎区 -->
    <view class="hero-card">
      <image class="hero-logo" src="/static/logo.png" mode="aspectFit" />
      <text class="hero-welcome">{{ welcome }}</text>
      <text class="hero-sub">智能助手在线接待，复杂问题自动转接专属顾问</text>
    </view>

    <!-- 常见问题 -->
    <view class="section-card">
      <text class="section-title">常见问题</text>
      <view v-for="(faq, index) in FAQS" :key="index" class="faq-item">
        <text class="faq-q">{{ faq.q }}</text>
        <text class="faq-a">{{ faq.a }}</text>
      </view>
    </view>

    <!-- 开始咨询 -->
    <view class="chat-btn" @tap="startChat">
      <text class="chat-btn-text">开始咨询</text>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.page-root {
  min-height: 100vh;
  background-color: #f5faff;
  padding: 20rpx 32rpx 60rpx;
  box-sizing: border-box;
}

.hero-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 16rpx;
  background: #ffffff;
  border-radius: 24rpx;
  padding: 56rpx 40rpx;
  margin-bottom: 24rpx;
  border: 2rpx solid rgba(189, 200, 209, 0.2);
}

.hero-logo {
  width: 160rpx;
  height: 64rpx;
}

.hero-welcome {
  font-size: 34rpx;
  font-weight: 700;
  color: #171c20;
}

.hero-sub {
  font-size: 24rpx;
  color: #6e7881;
}

.section-card {
  background: #ffffff;
  border-radius: 24rpx;
  padding: 32rpx;
  margin-bottom: 32rpx;
  border: 2rpx solid rgba(189, 200, 209, 0.2);
}

.section-title {
  font-size: 30rpx;
  font-weight: 700;
  color: #171c20;
}

.faq-item {
  display: flex;
  flex-direction: column;
  gap: 8rpx;
  padding: 24rpx 0;
  border-bottom: 2rpx solid rgba(189, 200, 209, 0.1);

  &:last-child {
    border-bottom: none;
  }
}

.faq-q {
  font-size: 28rpx;
  font-weight: 500;
  color: #171c20;
}

.faq-a {
  font-size: 26rpx;
  color: #6e7881;
  line-height: 1.5;
}

.chat-btn {
  height: 96rpx;
  background: #00aeef;
  border-radius: 48rpx;
  display: flex;
  align-items: center;
  justify-content: center;

  &:active {
    opacity: 0.8;
  }
}

.chat-btn-text {
  font-size: 30rpx;
  font-weight: 700;
  color: #ffffff;
}
</style>

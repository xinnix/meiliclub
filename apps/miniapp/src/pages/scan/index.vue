<script setup lang="ts">
/**
 * 扫码入口页（A-P1，定制方案 §7.4 适配器）。
 * 微信「扫普通链接二维码」规则落到本页：启动参数 q = URLEncode 的完整码链接，
 * 解出 /verify/ 后的密文码段 → 品牌路由（后端判本品牌/他品牌）→ 验真领取页。
 * 冷启动未登录不阻塞：验真匿名可看，登录门槛在领取一步（E13）。
 */
import { onLoad } from '@dcloudio/uni-app'
import { ref } from 'vue'
import { itemcodeApi, parseCodeFromLaunchOptions } from '@/api/itemcode'

definePage({
  style: {
    navigationStyle: 'custom',
    backgroundColor: '#F6F5F8',
  },
})

type Phase = 'routing' | 'otherBrand' | 'error'
const phase = ref<Phase>('routing')
const errorMsg = ref('')
const otherBrandName = ref('')
const otherBrandId = ref<number | null>(null)

async function routeToVerify(code: string) {
  // 码段先落本地，领取一步要用；验真页冷启动恢复也读它
  uni.setStorageSync('scan_pending_code', code)
  phase.value = 'routing'
  try {
    const res = await itemcodeApi.route(code)
    if (res.data.action === 'self') {
      uni.redirectTo({ url: `/pages/scan/verify?code=${encodeURIComponent(code)}` })
    } else {
      otherBrandName.value = res.data.brandName
      otherBrandId.value = res.data.brandId
      phase.value = 'otherBrand'
    }
  } catch (error: any) {
    errorMsg.value = error?.message || '网络异常，请稍后重试'
    phase.value = 'error'
  }
}

onLoad((options) => {
  const code = parseCodeFromLaunchOptions(options as Record<string, string> | undefined)
  if (!code) {
    errorMsg.value = '未识别到产品码，请扫描产品包装上的二维码'
    phase.value = 'error'
    return
  }
  void routeToVerify(code)
})

function retry() {
  const code = uni.getStorageSync('scan_pending_code') as string | ''
  if (code) {
    void routeToVerify(code)
  } else {
    phase.value = 'routing'
    // 无码可重试，回首页
    setTimeout(() => uni.switchTab({ url: '/pages/index' }), 600)
  }
}
</script>

<template>
  <view class="page-root">
    <view class="scan-hero">
      <text class="scan-icon">🔍</text>
      <text class="scan-title">正在识别产品码…</text>
    </view>

    <view v-if="phase === 'otherBrand'" class="hint-card">
      <text class="hint-title">该码属于「{{ otherBrandName }}」品牌</text>
      <text class="hint-text"
        >请在对应品牌的小程序中打开验真，本小程序暂不支持该品牌的积分领取。</text
      >
    </view>

    <view v-if="phase === 'error'" class="hint-card">
      <text class="hint-title">无法处理</text>
      <text class="hint-text">{{ errorMsg }}</text>
      <view class="primary-btn" @tap="retry">
        <text class="primary-btn-text">重试</text>
      </view>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.page-root {
  min-height: 100vh;
  background: $mc-bg;
  padding: 120rpx 40rpx;
}

.scan-hero {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 24rpx;
  padding: 80rpx 0;
}

.scan-icon {
  font-size: 96rpx;
}

.scan-title {
  font-size: 32rpx;
  color: $mc-ink-2;
}

.hint-card {
  margin-top: 60rpx;
  background: $mc-paper;
  border-radius: 24rpx;
  padding: 48rpx 40rpx;
  display: flex;
  flex-direction: column;
  gap: 20rpx;
}

.hint-title {
  font-size: 34rpx;
  font-weight: 600;
  color: $mc-ink;
}

.hint-text {
  font-size: 28rpx;
  color: $mc-mute;
  line-height: 1.6;
}

.primary-btn {
  margin-top: 24rpx;
  height: 88rpx;
  border-radius: 44rpx;
  background: $mc-cta;
  display: flex;
  align-items: center;
  justify-content: center;
}

.primary-btn-text {
  color: $mc-paper;
  font-size: 30rpx;
  font-weight: 600;
}
</style>

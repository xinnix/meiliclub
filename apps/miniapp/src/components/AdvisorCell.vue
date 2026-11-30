<script setup lang="ts">
import type { AdvisorDelivery } from '@meiliclub/shared'
import { advisorApi } from '@/api/advisor'

/**
 * 专属顾问加好友单元（advisor-assignment-plan §2.4 投递双模）
 *
 * - PLUGIN：「联系我」小程序插件（`<cell plugid={config_id}>`）——点击直接拉起加好友半屏。
 *   仅微信小程序环境可用（企微宿主/H5 官方不支持），后端已按 `x-client-host` 决定 mode，
 *   这里再加一层 `#ifdef MP-WEIXIN` 兜底，非微信端该分支不参与编译。
 * - QR：二维码兜底（长按识别添加），归因可靠，永不可删。
 *
 * 插件回调错误码（仅审计，不作归属依据）：
 *   -3002 配置信息失败 / -3004 授权失败 / -3005 消息发送失败 / -3006 已是好友 / -3008 无客服人员。
 * -3006 与 -3008 均降级到二维码，不白屏。
 */
const props = defineProps<{
  delivery: AdvisorDelivery | null
  employeeId?: string
}>()

const emit = defineEmits<{
  (e: 'fallback'): void
}>()

/** 插件失败后强制走二维码（本次会话内） */
const pluginFailed = ref(false)

const usePlugin = computed(
  () => props.delivery?.mode === 'PLUGIN' && !!props.delivery.configId && !pluginFailed.value,
)

function previewQr() {
  const url = props.delivery?.qrUrl
  if (!url) {
    uni.showToast({ title: '顾问二维码生成中，请稍后重试', icon: 'none' })
    return
  }
  uni.previewImage({ urls: [url] })
}

function onStartMessage() {
  // 拉起半屏，无需额外动作
}

function onCompleteMessage(event: any) {
  const detail = event?.detail ?? {}
  const errcode = Number(detail.errcode ?? 0)
  void reportSilently(errcode, detail.notifytype)
  if (errcode !== 0) {
    // 插件失败分支全部降级二维码兜底（-3006 已是好友时仍给码便于对方确认）
    pluginFailed.value = true
    emit('fallback')
  }
}

async function reportSilently(errcode: number, notifytype?: number) {
  if (!props.employeeId) return
  try {
    await advisorApi.reportPluginResult({
      errcode,
      employeeId: props.employeeId,
      ...(notifytype !== undefined ? { notifytype } : {}),
    })
  } catch {
    // 弱信号审计，失败静默
  }
}
</script>

<template>
  <view class="advisor-cell">
    <!-- #ifdef MP-WEIXIN -->
    <view v-if="usePlugin" class="plugin-wrap">
      <contact-plugin-cell
        :plugid="delivery!.configId"
        @startmessage="onStartMessage"
        @completemessage="onCompleteMessage"
      />
    </view>
    <!-- #endif -->

    <!-- 二维码兜底：插件门控关 / 非微信环境 / 插件失败 均走这里 -->
    <view class="qr-btn" :class="{ 'qr-btn--inline': usePlugin }" @tap="previewQr">
      <text class="qr-btn-text">{{
        usePlugin ? '识别二维码添加' : delivery?.buttonText || '添加专属顾问'
      }}</text>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.advisor-cell {
  display: flex;
  flex-direction: column;
  gap: 20rpx;
}

.plugin-wrap {
  display: flex;
  justify-content: center;
}

.qr-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 88rpx;
  border-radius: 999rpx;
  background: #c4737e;

  &:active {
    opacity: 0.8;
  }
}

/* 插件渲染时二维码退为次要入口（描边款），避免与插件按钮抢层级 */
.qr-btn--inline {
  background: transparent;
  border: 2rpx solid rgba(196, 115, 126, 0.5);
}

.qr-btn-text {
  font-size: 28rpx;
  font-weight: 700;
  color: #ffffff;
}

.qr-btn--inline .qr-btn-text {
  color: #c4737e;
  font-weight: 600;
}
</style>

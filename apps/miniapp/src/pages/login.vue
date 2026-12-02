<script setup lang="ts">
import { onLoad, onUnload } from '@dcloudio/uni-app'
import { computed, onMounted, ref } from 'vue'
import { authApi } from '@/api/auth'
import { serviceDeskApi } from '@/api/serviceDesk'
import { clearLoginCancelled, markLoginCancelled } from '@/utils/login-guard'
import { tryBindPending } from '@/utils/referral'

definePage({
  style: {
    navigationStyle: 'custom',
    backgroundColor: '#FBF7F4',
  },
})

const statusBarHeight = ref(0)
const loading = ref(false)
const agreed = ref(false)
// 第一步完成后进入第二步
const step = ref(1)
// 登录后要跳转的目标页面
const redirectUrl = ref('')
// 强门槛场景（带 redirect，如扫码领取）跳过按钮文案需说明后果
const skipText = computed(() =>
  redirectUrl.value ? '暂不绑定（领取积分需绑定手机号）' : '暂不绑定，先去看看',
)

onLoad((options: any) => {
  // 接收跳转参数
  if (options && options.redirect) {
    redirectUrl.value = decodeURIComponent(options.redirect)
  }
  // 已登录仅需绑定手机号（如扫码领取门槛）：直达第二步，不再重复微信登录
  if (options && options.bindPhone === '1' && uni.getStorageSync('token')) {
    step.value = 2
  }
})

onMounted(() => {
  const systemInfo = uni.getSystemInfoSync()
  statusBarHeight.value = systemInfo.statusBarHeight || 0
})

// 第二步手填手机号（小程序未认证、微信授权不可用时的过渡路径）
const manualPhone = ref('')

// 第一步：微信登录（获取 openid，建立用户）
async function onLoginTap() {
  if (loading.value) return // 防双击重复登录（第二次 code 已失效必报错）
  if (!agreed.value) {
    uni.showToast({ title: '请先同意用户协议和隐私政策', icon: 'none' })
    return
  }

  loading.value = true
  try {
    const codeRes = await uni.login({ provider: 'weixin' })
    const code = codeRes.code
    if (!code) throw new Error('获取登录凭证失败')

    const res = await authApi.wechatLogin(code)

    uni.setStorageSync('token', res.data.accessToken)
    uni.setStorageSync('refreshToken', res.data.refreshToken)
    uni.setStorageSync('userInfo', res.data.user)
    clearLoginCancelled()

    // 用户已有手机号则跳过第二步，否则进入第二步获取手机号
    if (res.data.user.phone) {
      navigateAfterLogin()
    } else {
      step.value = 2
    }
  } catch (error: any) {
    uni.showToast({ title: error.message || '登录失败', icon: 'none' })
  } finally {
    loading.value = false
  }
}

// 第二步：获取手机号
async function handleGetPhoneNumber(event: any) {
  if (event.detail.errMsg !== 'getPhoneNumber:ok') {
    // 拒绝授权或环境不支持（未认证小程序拉不起实名授权）：提示改用手填，留在第二步
    uni.showToast({ title: '未获取到微信授权，可手动输入手机号', icon: 'none' })
    return
  }

  loading.value = true
  try {
    // 授权 code 换手机号，后端写入 User.phone（下次登录即跳过绑定环节）
    const res = await authApi.bindPhone(event.detail.code)
    uni.setStorageSync('userInfo', {
      ...uni.getStorageSync('userInfo'),
      phone: res.data?.phoneNumber,
    })
  } catch (error) {
    console.error('手机号授权失败', error)
    // 延后于「登录成功」toast 弹出，避免被覆盖；未绑上时下次登录仍会进入绑定环节
    setTimeout(() => {
      uni.showToast({ title: '手机号绑定失败', icon: 'none' })
    }, 1500)
  } finally {
    loading.value = false
    navigateAfterLogin()
  }
}

// 手填手机号绑定：格式校验 → 后端写入（不触发 OneID 归并）→ 更新本地资料进入
async function submitManualPhone() {
  if (loading.value) return
  const phone = manualPhone.value.trim()
  if (!/^1[3-9]\d{9}$/.test(phone)) {
    uni.showToast({ title: '请输入正确的手机号', icon: 'none' })
    return
  }
  loading.value = true
  try {
    await authApi.bindManualPhone(phone)
    uni.setStorageSync('userInfo', {
      ...uni.getStorageSync('userInfo'),
      phone,
    })
    navigateAfterLogin()
  } catch (error: any) {
    uni.showToast({ title: error?.message || '绑定失败，请稍后重试', icon: 'none' })
  } finally {
    loading.value = false
  }
}

/**
 * 跳过手机号绑定：领取等强门槛场景（带 redirect）明确告知「不绑定不可领取」并返回原页，
 * 不弹「登录成功」误导（否则用户回到领取页仍被拦，形成反复要求登录的循环）；
 * 普通登录流程维持原行为直接进入。
 */
function skipBinding() {
  if (redirectUrl.value) {
    uni.showToast({ title: '领取积分需绑定手机号', icon: 'none' })
    setTimeout(() => {
      if (getCurrentPages().length > 1) {
        uni.navigateBack({ delta: 1 })
      } else {
        uni.reLaunch({ url: redirectUrl.value })
      }
    }, 800)
    return
  }
  navigateAfterLogin()
}

// 跳过手机号，直接进入
function skipPhoneNumber() {
  skipBinding()
}

async function navigateAfterLogin() {
  uni.showToast({ title: '登录成功', icon: 'success' })
  // 推荐归因：分享卡片带来的推荐码静默绑定（best-effort，不阻塞跳转）
  void tryBindPending()

  if (redirectUrl.value) {
    setTimeout(() => {
      // 扫码冷启动直进验真页时栈仅剩登录页，无法 back → 重定向目标页兜底
      if (getCurrentPages().length > 1) {
        uni.navigateBack({ delta: 1 })
      } else {
        uni.reLaunch({ url: redirectUrl.value })
      }
    }, 1000)
    return
  }

  // 偏好引导：未完成且未跳过过 → 先去引导页（可跳过，入口永存「偏好与授权」）
  try {
    const [profileRes, dismissed] = await Promise.all([
      serviceDeskApi.getProfile().catch(() => null),
      Promise.resolve(uni.getStorageSync('pref_onboard_dismissed')),
    ])
    if (profileRes && !profileRes.data.onboardedAt && !dismissed) {
      setTimeout(() => {
        uni.reLaunch({ url: '/pages/preference-onboarding/index' })
      }, 1000)
      return
    }
  } catch {
    // 引导判断失败不阻断登录
  }

  setTimeout(() => {
    uni.reLaunch({ url: '/pages/index' })
  }, 1000)
}

/**
 * 返回/取消：第一步（未完成登录）直接退出登录页，不弹「登录成功」——
 * App 启动静默登录写入的 token 不算走完登录流程；
 * 第二步（已完成微信登录）视为跳过绑定（同「暂不绑定」语义：强门槛场景提示并返回）
 */
function exitLogin() {
  if (step.value === 2) {
    skipBinding()
    return
  }
  uni.navigateBack({
    fail: () => uni.reLaunch({ url: '/pages/index' }),
  })
}

// 审核合规：无论用户以何种方式离开登录页（返回按钮/手势/胶囊），
// 只要未完成登录就记录取消标记，其他页面的 onShow 守卫据此不再反复跳转登录页
onUnload(() => {
  if (!uni.getStorageSync('token')) {
    markLoginCancelled()
  }
})

// 跳转到用户协议页面
function navigateToUserAgreement() {
  uni.navigateTo({ url: '/pages/agreement/user-agreement' })
}

// 跳转到隐私政策页面
function navigateToPrivacyPolicy() {
  uni.navigateTo({ url: '/pages/agreement/privacy-policy' })
}
</script>

<template>
  <view class="login-container">
    <!-- 返回/取消按钮：显著有效的退出登录流程入口 -->
    <view class="nav-back" :style="{ top: `${statusBarHeight + 8}px` }" @tap="exitLogin">
      <view class="nav-back-arrow" />
    </view>

    <!-- 背景品牌图案 -->
    <view
      class="brand-pattern pointer-events-none fixed left-0 top-0 z--1 h-full w-full"
      :style="{
        backgroundImage: 'url(../static/bg.png)',
        backgroundRepeat: 'repeat',
        backgroundSize: '400rpx',
        backgroundPosition: 'center',
        opacity: 0.03,
      }"
    />

    <!-- Logo -->
    <view class="login-content">
      <!-- 第一步：微信登录 -->
      <template v-if="step === 1">
        <view class="login-header">
          <image class="logo-image" src="/static/logo.png" mode="aspectFit" />
          <text class="title text-on-surface font-semibold"> 欢迎回来 </text>
          <text class="subtitle text-on-surface-variant"> 登录开启精彩体验 </text>
        </view>

        <view class="wechat-login-btn" :class="{ disabled: loading }" @tap="onLoginTap">
          <view class="btn-content">
            <text class="btn-icon iconfont icon-weixin" />
            <text class="btn-text"> 微信一键登录 </text>
          </view>
        </view>

        <!-- 暂不登录：显著可取消，不强制登录 -->
        <view class="skip-btn" @tap="exitLogin">
          <text class="skip-text"> 暂不登录，先去逛逛 </text>
        </view>

        <view class="agreement" @tap.stop="agreed = !agreed">
          <view class="checkbox" :class="{ checked: agreed }">
            <text v-if="agreed" class="check-icon">✓</text>
          </view>
          <view class="agreement-text">
            <text class="tip"> 我已阅读并同意 </text>
            <text class="link" @tap.stop="navigateToUserAgreement"> 《用户协议》 </text>
            <text class="tip"> 和 </text>
            <text class="link" @tap.stop="navigateToPrivacyPolicy"> 《隐私政策》 </text>
          </view>
        </view>
      </template>

      <!-- 第二步：获取手机号 -->
      <template v-if="step === 2">
        <view class="login-header">
          <view class="phone-icon-wrap">
            <text class="phone-icon"> 📱 </text>
          </view>
          <text class="title text-on-surface font-semibold"> 绑定手机号 </text>
          <text class="subtitle text-on-surface-variant"> 绑定手机号以获得更好的服务体验 </text>
        </view>

        <button
          class="wechat-login-btn phone-btn"
          open-type="getPhoneNumber"
          :loading="loading"
          @getphonenumber="handleGetPhoneNumber"
        >
          <view class="btn-content">
            <text class="btn-text"> 微信授权手机号 </text>
          </view>
        </button>

        <!-- 手填手机号：小程序未认证时微信授权不可用的过渡路径 -->
        <view class="manual-phone">
          <input
            v-model="manualPhone"
            class="phone-input"
            type="number"
            :maxlength="11"
            placeholder="或手动输入手机号"
            placeholder-class="phone-input-placeholder"
          />
          <view class="manual-btn" :class="{ disabled: loading }" @tap="submitManualPhone">
            <text class="manual-btn-text">绑定手机号</text>
          </view>
        </view>

        <view class="skip-btn" @tap="skipPhoneNumber">
          <text class="skip-text"> {{ skipText }} </text>
        </view>
      </template>
    </view>
  </view>
</template>

<style lang="scss" scoped>
/* 登录容器 */
.login-container {
  min-height: 100vh;
  background: #fbf7f4;
  position: relative;
  display: flex;
  flex-direction: column;
}

/* 返回/取消按钮 */
.nav-back {
  position: fixed;
  left: 24rpx;
  z-index: 10;
  width: 72rpx;
  height: 72rpx;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.92);
  border: 2rpx solid rgba(43, 34, 38, 0.08);
  box-shadow: 0 4rpx 16rpx rgba(23, 28, 32, 0.06);
  display: flex;
  align-items: center;
  justify-content: center;

  &:active {
    opacity: 0.6;
  }
}

.nav-back-arrow {
  width: 20rpx;
  height: 20rpx;
  border-left: 5rpx solid #2b2226;
  border-bottom: 5rpx solid #2b2226;
  transform: rotate(45deg);
  margin-left: 8rpx;
}

/* 品牌图案背景 */
.brand-pattern {
  position: fixed;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  z-index: -1;
  pointer-events: none;
}

/* Logo 图片 */
.logo-image {
  width: 280rpx;
  height: 112rpx;
  margin: 0 auto 40rpx;
  display: block;
}

/* 主内容区域 */
.login-content {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 40rpx 60rpx;
}

/* 登录头部 */
.login-header {
  text-align: center;
  margin-bottom: 80rpx;
}

/* 标题 */
.title {
  font-size: 36rpx;
  font-weight: 600;
  line-height: 1.3;
  margin-bottom: 16rpx;
  display: block;
}

.subtitle {
  font-size: 28rpx;
  font-weight: 400;
  display: block;
}

/* 微信登录按钮 */
.wechat-login-btn {
  width: 100%;
  height: 96rpx;
  background: #c4737e;
  border-radius: 48rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 8rpx 32rpx rgba(196, 115, 126, 0.25);
  border: none;
  margin-bottom: 24rpx;
  transition: all 0.3s ease;

  &:active {
    transform: scale(0.98);
  }
}

.btn-content {
  display: flex;
  align-items: center;
  gap: 12rpx;
}

.btn-icon {
  font-size: 64rpx;
  color: #ffffff;
}

.btn-text {
  font-size: 32rpx;
  font-weight: 700;
  color: #ffffff;
}

/* 协议勾选：放最底部，与按钮组保持距离 */
.agreement {
  display: flex;
  align-items: flex-start;
  gap: 12rpx;
  margin-top: 40rpx;
}

.checkbox {
  width: 36rpx;
  height: 36rpx;
  min-width: 36rpx;
  border-radius: 8rpx;
  border: 2rpx solid rgba(43, 34, 38, 0.14);
  display: flex;
  align-items: center;
  justify-content: center;
  margin-top: 2rpx;
  transition: all 0.2s ease;

  &.checked {
    background: #c4737e;
    border-color: #c4737e;
  }
}

.check-icon {
  font-size: 22rpx;
  color: #ffffff;
  font-weight: 700;
}

.agreement-text {
  display: flex;
  flex-wrap: wrap;
  gap: 0;
  line-height: 40rpx;
}

/* 手机号图标 */
.phone-icon-wrap {
  width: 120rpx;
  height: 120rpx;
  background: rgba(255, 255, 255, 0.9);
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  margin: 0 auto 40rpx;
  box-shadow: 0 8rpx 32rpx rgba(23, 28, 32, 0.04);
  border: 2rpx solid rgba(43, 34, 38, 0.08);
}

.phone-icon {
  font-size: 96rpx;
}

.phone-btn {
  background: #c4737e;
  color: #ffffff;
  border: none;
  margin-bottom: 32rpx;

  &::after {
    border: none;
  }
}

/* 手填手机号（未认证过渡路径）：输入框 + 绑定按钮，弱化于微信授权主按钮 */
.manual-phone {
  width: 100%;
  margin-bottom: 40rpx;
  display: flex;
  flex-direction: column;
  gap: 20rpx;
}

.phone-input {
  width: 100%;
  height: 88rpx;
  box-sizing: border-box;
  padding: 0 32rpx;
  border-radius: 44rpx;
  background: #ffffff;
  border: 2rpx solid rgba(43, 34, 38, 0.12);
  font-size: 30rpx;
  color: #2b2226;
}

.phone-input-placeholder {
  color: rgba(154, 143, 146, 0.6);
}

.manual-btn {
  width: 100%;
  height: 88rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 44rpx;
  background: #ffffff;
  border: 2rpx solid rgba(196, 115, 126, 0.45);

  &.disabled {
    opacity: 0.6;
  }
  &:active {
    opacity: 0.7;
  }
}

.manual-btn-text {
  font-size: 30rpx;
  font-weight: 600;
  color: #8e4553;
}

/* 跳过按钮：显著可取消的次级入口（白底描边胶囊，与主登录按钮形成主次配对） */
.skip-btn {
  width: 100%;
  height: 88rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 44rpx;
  background: #ffffff;
  border: 2rpx solid rgba(196, 115, 126, 0.45);
  box-shadow: 0 4rpx 16rpx rgba(23, 28, 32, 0.04);

  &:active {
    opacity: 0.7;
  }
}

.skip-text {
  font-size: 28rpx;
  color: #8e4553;
  font-weight: 600;
}

.tip {
  font-size: 24rpx;
  color: rgba(154, 143, 146, 0.6);
  font-weight: 400;
}

.link {
  font-size: 24rpx;
  color: #c4737e;
  font-weight: 600;
}
</style>

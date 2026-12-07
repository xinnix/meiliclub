<script setup lang="ts">
import type {
  AssistantContext,
  AssistantReference,
  AssistantSuggestedAction,
} from '@/api/assistant'
import { onLoad } from '@dcloudio/uni-app'
import { nextTick, ref } from 'vue'
import { assistantApi } from '@/api/assistant'
import { formatPrice } from '@/api/mall'
import { useCustomerService } from '@/composables/useCustomerService'

definePage({
  style: {
    navigationStyle: 'custom',
    backgroundColor: '#F6F5F8',
  },
})

interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
  actions?: AssistantSuggestedAction[]
  references?: AssistantReference[]
}

const contextSlug = ref<string>('')
const context = ref<AssistantContext | null>(null)
const sessionId = ref('')
const messages = ref<ChatMessage[]>([])
const input = ref('')
const typing = ref(false)
const scrollInto = ref('')
const quickQuestions = ref<string[]>([])
/** 演示建议问题兜底（会话接口未下发 quickQuestions 时，对齐 1204 演示 s-assistant 的 qrow） */
const FALLBACK_QUICK = ['换季脸紧绷，先补哪个？', '安瓶面膜多久敷一次？', '我的订单到哪了？']
const { open: openHumanService } = useCustomerService()

let seq = 0
function scrollToBottom() {
  scrollInto.value = ''
  nextTick(() => {
    scrollInto.value = `msg-${seq}`
  })
}

function pushMessage(msg: ChatMessage) {
  seq += 1
  messages.value.push({ ...msg, content: msg.content })
  scrollToBottom()
}

onLoad(async (options: any) => {
  contextSlug.value = options?.slug ?? ''
  // 开屏 chips 带初始问题进入：session 建立后自动发送一次（query 由 navigateTo 自动解码）
  const autoQ = options?.q ? String(options.q) : ''
  seq = 0
  try {
    const res = await assistantApi.config(contextSlug.value || undefined)
    if (!res.data?.enabled) throw new Error('disabled')
    pushMessage({ role: 'assistant', content: res.data.welcome })
  } catch {
    uni.showToast({ title: '助手未开放', icon: 'none' })
    setTimeout(() => uni.navigateBack(), 800)
    return
  }
  await initSession()
  if (autoQ) await send(autoQ)
})

async function initSession() {
  try {
    const res = await assistantApi.session({
      contextSlug: contextSlug.value || undefined,
    })
    sessionId.value = res.data.sessionId
    context.value = res.data.context
    quickQuestions.value = res.data.quickQuestions?.length
      ? res.data.quickQuestions
      : FALLBACK_QUICK
    // 历史回放（TTL 内的重进会话）
    for (const h of res.data.history) {
      seq += 1
      messages.value.push({ role: h.role, content: h.content })
    }
    scrollToBottom()
  } catch {
    // 会话初始化失败不阻断：首轮 chat 会顺路重建
  }
}

async function send(text?: string) {
  const content = (text ?? input.value).trim()
  if (!content || typing.value) return
  if (!sessionId.value) {
    await initSession()
    if (!sessionId.value) {
      uni.showToast({ title: '会话创建失败，请重试', icon: 'none' })
      return
    }
  }
  input.value = ''
  pushMessage({ role: 'user', content })
  typing.value = true
  try {
    const res = await assistantApi.chat({
      sessionId: sessionId.value,
      message: content,
      contextSlug: contextSlug.value || undefined,
    })
    sessionId.value = res.data.sessionId
    pushMessage({
      role: 'assistant',
      content: res.data.reply,
      actions: res.data.suggestedActions?.length ? res.data.suggestedActions : undefined,
      references: res.data.references?.length ? res.data.references : undefined,
    })
  } catch (error: any) {
    console.error('助手请求失败:', error)
    uni.showToast({ title: '回复失败，请稍后再试', icon: 'none' })
  } finally {
    typing.value = false
    scrollToBottom()
  }
}

/** 参考标注渲染兜底：后端先发/小程序未发的部署间隙可能出现旧 string 形态 */
type ReferenceItem = AssistantReference | string

function refTitle(r: ReferenceItem): string {
  return typeof r === 'string' ? r : r.title
}

function refUrl(r: ReferenceItem): string {
  return typeof r === 'string' ? r : r.url
}

/** 小程序无 web-view 容器且来源域名不可控，点击复制链接是 v1 的查看方式 */
function copyReference(r: ReferenceItem) {
  uni.setClipboardData({
    data: refUrl(r),
    success: () => uni.showToast({ title: '链接已复制', icon: 'none' }),
  })
}

function runAction(action: AssistantSuggestedAction) {
  switch (action.type) {
    case 'go_product':
      if (action.slug) uni.navigateTo({ url: `/pages/product/detail?slug=${action.slug}` })
      break
    case 'go_order_confirm':
      // 确认页 v1 仅收 slug（单商品直下）；多商品合单由打包单 orderNo 承接（mall 不自动建单）
      if (action.items?.length) {
        if (!uni.getStorageSync('token')) {
          uni.navigateTo({ url: '/pages/login' })
          return
        }
        uni.navigateTo({ url: `/pages/order/confirm/index?slug=${action.items[0].slug}` })
      }
      break
    case 'open_customer_service':
      openHumanService()
      break
  }
}

function resetChat() {
  uni.showModal({
    title: '重置对话',
    content: '将清空当前对话轮次，开始新一轮？',
    success: async (res) => {
      if (!res.confirm || !sessionId.value) return
      try {
        await assistantApi.reset({ sessionId: sessionId.value })
      } catch {
        // 重置失败不阻断本地清屏
      }
      messages.value = []
      seq = 0
      pushMessage({ role: 'assistant', content: '好的，我们重新开始～有什么可以帮您？' })
    },
  })
}
</script>

<template>
  <view class="page-root">
    <!-- 与全 App 统一的导航结构（状态栏高度/返回/logo/标题由 AppNavBar 处理） -->
    <AppNavBar title="AI 服务台" />
    <!-- 操作行：转人工 / 重置 -->
    <view class="action-row">
      <text class="action-pill" @tap="openHumanService">转人工</text>
      <text class="action-pill" @tap="resetChat">重置对话</text>
    </view>
    <!-- AI 生成内容标识（合规：显著位置提示） -->
    <view class="ai-notice">
      <text class="ai-notice-text">内容由人工智能（AI）生成，仅供参考，请注意甄别</text>
    </view>

    <!-- 商品上下文头 -->
    <view v-if="context" class="ctx-card">
      <image
        v-if="context.coverImage"
        class="ctx-img"
        :src="context.coverImage"
        mode="aspectFill"
      />
      <view v-else class="ctx-img ctx-img-placeholder">🛍️</view>
      <view class="ctx-info">
        <text class="ctx-name">{{ context.name }}</text>
        <text class="ctx-price">{{ formatPrice(context.priceFen) }}</text>
      </view>
      <text class="ctx-tag">正在解答此商品</text>
    </view>

    <!-- 消息列表 -->
    <scroll-view class="msg-list" scroll-y :scroll-into-view="scrollInto" scroll-with-animation>
      <view class="msg-pad">
        <view
          v-for="(m, i) in messages"
          :id="`msg-${i + 1}`"
          :key="i"
          class="msg-row"
          :class="m.role"
        >
          <!-- AI 头像（演示 remoAva：lime-soft 圆 + lime 点） -->
          <view v-if="m.role === 'assistant'" class="ai-ava">
            <view class="ai-ava-dot" />
          </view>
          <view class="msg-col">
            <view class="bubble" :class="m.role">
              <text class="bubble-text" user-select>{{ m.content }}</text>
              <view v-if="m.references?.length" class="refs">
                <view
                  v-for="(r, ri) in m.references"
                  :key="ri"
                  class="ref-item"
                  @tap="copyReference(r)"
                >
                  <text user-select>参考：{{ refTitle(r) }}</text>
                  <text class="ref-copy">复制链接</text>
                </view>
              </view>
            </view>
            <view v-if="m.actions?.length" class="actions">
              <button
                v-for="(a, ai) in m.actions"
                :key="ai"
                class="action-btn"
                size="mini"
                @tap="runAction(a)"
              >
                {{ a.label }}
              </button>
            </view>
          </view>
        </view>
        <view v-if="typing" class="msg-row assistant">
          <view class="ai-ava">
            <view class="ai-ava-dot" />
          </view>
          <view class="msg-col">
            <view class="bubble assistant typing">
              <text class="dot" />
              <text class="dot d2" />
              <text class="dot d3" />
            </view>
          </view>
        </view>
        <view :id="`msg-${seq + 1}`" class="list-end" />
      </view>
    </scroll-view>

    <!-- 输入 dock（演示 chat-dock：快捷问 chips 一行 + 输入行；fixed：left/right 定位而非 w-full，规避 content-box 撑宽） -->
    <view class="input-bar">
      <scroll-view v-if="quickQuestions.length && !typing" class="chips" scroll-x>
        <view v-for="(q, i) in quickQuestions" :key="i" class="chip" @tap="send(q)">
          {{ q }}
        </view>
      </scroll-view>
      <view class="input-row">
        <input
          v-model="input"
          class="input"
          type="text"
          placeholder="问问商品、订单、积分…"
          confirm-type="send"
          :disabled="typing"
          @confirm="() => send()"
        />
        <button class="send-btn" :disabled="typing || !input.trim()" @tap="() => send()">
          发送
        </button>
      </view>
    </view>
  </view>
</template>

<style scoped>
.page-root {
  width: 100%;
  height: 100vh;
  display: flex;
  flex-direction: column;
  background: #f6f5f8;
}

.action-row {
  display: flex;
  justify-content: flex-end;
  gap: 16rpx;
  padding: 0 24rpx 8rpx;
}
/* 转人工 / 重置对话（演示 chat-tools chip：lilac 软底 + lilac 边） */
.action-pill {
  font-size: 24rpx;
  color: #2a2a2e;
  padding: 8rpx 20rpx;
  border: 1rpx solid rgba(210, 194, 232, 0.5);
  border-radius: 999rpx;
  background: rgba(239, 232, 247, 0.7);
}

.ctx-card {
  display: flex;
  align-items: center;
  margin: 0 24rpx 12rpx;
  padding: 16rpx;
  background: #fff;
  border-radius: 16rpx;
  box-sizing: border-box;
}
.ctx-img {
  width: 88rpx;
  height: 88rpx;
  border-radius: 12rpx;
  flex-shrink: 0;
}
.ctx-img-placeholder {
  display: flex;
  align-items: center;
  justify-content: center;
  background: #efe8f7;
  font-size: 40rpx;
}
.ctx-info {
  flex: 1;
  margin: 0 16rpx;
  display: flex;
  flex-direction: column;
  gap: 4rpx;
  overflow: hidden;
}
.ctx-name {
  font-size: 28rpx;
  color: #2a2a2e;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ctx-price {
  font-size: 26rpx;
  color: #1c1c22;
  font-weight: 600;
}
.ctx-tag {
  font-size: 20rpx;
  color: #5c5c64;
  background: #efe8f7;
  border-radius: 16rpx;
  padding: 6rpx 14rpx;
  flex-shrink: 0;
}

.msg-list {
  flex: 1;
  min-height: 0;
  width: 100%;
}
.msg-pad {
  /* 底部给固定输入 dock（chips 行 + 输入行）让位 */
  padding: 12rpx 24rpx 180rpx;
  box-sizing: border-box;
}
.msg-row {
  display: flex;
  align-items: flex-start;
  margin-bottom: 20rpx;
}
.msg-row.user {
  justify-content: flex-end;
}
.msg-row.assistant {
  justify-content: flex-start;
  gap: 14rpx;
}
.msg-col {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  max-width: 80%;
  min-width: 0;
}
.msg-row.user .msg-col {
  align-items: flex-end;
}
/* AI 头像（演示 remoAva：lime-soft 圆底 + lime 点，36px 等比） */
.ai-ava {
  width: 64rpx;
  height: 64rpx;
  border-radius: 50%;
  background: #e8edc8;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  margin-top: 2rpx;
}
.ai-ava-dot {
  width: 16rpx;
  height: 16rpx;
  border-radius: 50%;
  background: #b7c85a;
}
.bubble {
  max-width: 100%;
  padding: 18rpx 24rpx;
  border-radius: 32rpx;
  font-size: 28rpx;
  line-height: 1.6;
  box-sizing: border-box;
  word-break: break-all;
}
.bubble.user {
  background: #1c1c22;
  color: #fff;
  border-top-right-radius: 8rpx;
}
.bubble.assistant {
  background: #fff;
  color: #2a2a2e;
  border: 1rpx solid rgba(210, 194, 232, 0.45);
  border-top-left-radius: 8rpx;
}
.bubble-text {
  white-space: pre-wrap;
}
.ai-notice {
  display: flex;
  justify-content: center;
  padding: 4rpx 24rpx 8rpx;
}
.ai-notice-text {
  font-size: 20rpx;
  color: #8a8a92;
}
.refs {
  margin-top: 10rpx;
  display: flex;
  flex-direction: column;
  gap: 4rpx;
}
.ref-item {
  display: flex;
  align-items: center;
  gap: 8rpx;
  font-size: 20rpx;
  color: #999;
  word-break: break-all;
  line-height: 1.4;
}
.ref-copy {
  flex-shrink: 0;
  color: #1d6fe3;
}
.actions {
  display: flex;
  gap: 12rpx;
  margin-top: 12rpx;
}
/* 建议动作（演示 bacts：lilac 软底 + lilac 边 + 深字） */
.action-btn {
  background: rgba(239, 232, 247, 0.7);
  color: #2a2a2e;
  border: 1rpx solid rgba(210, 194, 232, 0.5);
  border-radius: 999rpx;
  font-size: 24rpx;
  line-height: 2.2;
}

.bubble.typing {
  display: flex;
  gap: 8rpx;
  align-items: center;
  padding: 22rpx 28rpx;
}
.dot {
  width: 12rpx;
  height: 12rpx;
  border-radius: 50%;
  background: #8a8a92;
  animation: blink 1.2s infinite;
}
.dot.d2 {
  animation-delay: 0.2s;
}
.dot.d3 {
  animation-delay: 0.4s;
}
@keyframes blink {
  0%,
  80%,
  100% {
    opacity: 0.3;
  }
  40% {
    opacity: 1;
  }
}

.chips {
  width: 100%;
  white-space: nowrap;
  box-sizing: border-box;
}
.chip {
  display: inline-block;
  margin-right: 14rpx;
  padding: 10rpx 22rpx;
  font-size: 24rpx;
  color: #2a2a2e;
  background: rgba(239, 232, 247, 0.7);
  border: 1rpx solid rgba(210, 194, 232, 0.5);
  border-radius: 999rpx;
  box-sizing: border-box;
}

.input-bar {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  display: flex;
  flex-direction: column;
  gap: 12rpx;
  padding: 16rpx 24rpx calc(env(safe-area-inset-bottom) + 16rpx);
  background: rgba(246, 245, 248, 0.96);
  border-top: 1rpx solid rgba(210, 194, 232, 0.3);
  box-sizing: border-box;
}
.input-row {
  display: flex;
  align-items: center;
  gap: 14rpx;
  width: 100%;
}
.input {
  flex: 1;
  height: 72rpx;
  padding: 0 24rpx;
  background: #fff;
  border-radius: 36rpx;
  font-size: 28rpx;
}
.send-btn {
  background: #1c1c22;
  color: #fff;
  font-size: 26rpx;
  border-radius: 36rpx;
  padding: 0 30rpx;
  line-height: 72rpx;
}
.send-btn[disabled] {
  background: #e6e3ec;
  color: #ffffff;
}
</style>

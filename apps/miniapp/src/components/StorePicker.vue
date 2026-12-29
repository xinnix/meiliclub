<script setup lang="ts">
import type { ChannelStore } from '@/api/channel'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { channelApi } from '@/api/channel'

/**
 * 选店列表（s-store / 换绑共用）：
 * 定位授权失败降级为「不排序、不显示距离」（服务端按 sort 权重返回）；
 * 搜索走服务端 q（门店名/地址），输入防抖 350ms。
 * 选择态由父级控制（selectedId），选中动作通过 select 事件上抛。
 */
const props = withDefaults(
  defineProps<{
    /** 当前选中的门店 id（父级持有） */
    selectedId?: string
    /** 禁用交互（领取/换绑请求进行中） */
    disabled?: boolean
    /** 挂载后自动请求定位 */
    autoLocate?: boolean
    /** 服务项目 id：只展示该服务的适用门店（未配置适用门店时后端不限制） */
    serviceItemId?: string
    /** 用户已绑定的专属门店 id：命中时渲染「已绑门店」标签 */
    boundStoreId?: string
    /** 券模板限定的适用门店 id 列表（空数组 = 不限） */
    allowedStoreIds?: string[]
  }>(),
  {
    selectedId: '',
    disabled: false,
    autoLocate: true,
    serviceItemId: '',
    boundStoreId: '',
    allowedStoreIds: () => [],
  },
)

const emit = defineEmits<{
  (e: 'select', store: ChannelStore): void
  (e: 'loaded', stores: ChannelStore[]): void
}>()

const SEARCH_DEBOUNCE_MS = 350

const rawStores = ref<ChannelStore[]>([])
const stores = computed(() => {
  const allowed = props.allowedStoreIds
  if (!allowed || allowed.length === 0) return rawStores.value
  const allowSet = new Set(allowed)
  return rawStores.value.filter((s) => allowSet.has(s.id))
})
const loading = ref(false)
const loadError = ref('')
const keyword = ref('')
const locating = ref(false)
const located = ref(false)
const locationDenied = ref(false)

let coords: { lat: number; lng: number } | null = null
let searchTimer: ReturnType<typeof setTimeout> | null = null
let requestSeq = 0

// 小程序端用 gcj02 对齐门店坐标；H5 无地图 SDK 无法做坐标系转换（gcj02 会 fail），降级 wgs84
let locationType: 'gcj02' | 'wgs84' = 'gcj02'
// #ifdef H5
locationType = 'wgs84'
// #endif

const locationText = computed(() => {
  if (locating.value) return '定位中…'
  if (located.value) return '已按距离排序'
  if (locationDenied.value) return '未开启定位 · 按默认顺序'
  return '开启定位，按距离排序'
})

function selectStore(store: ChannelStore) {
  if (props.disabled) return
  emit('select', store)
}

async function loadStores() {
  const seq = ++requestSeq
  loading.value = true
  loadError.value = ''
  try {
    const res = await channelApi.listStores({
      ...(coords ? { lat: coords.lat, lng: coords.lng } : {}),
      ...(keyword.value.trim() ? { q: keyword.value.trim() } : {}),
      ...(props.serviceItemId ? { serviceItemId: props.serviceItemId } : {}),
      pageSize: 50,
    })
    if (seq !== requestSeq) return
    rawStores.value = res.data?.items ?? []
    emit('loaded', stores.value)
  } catch (error: any) {
    if (seq !== requestSeq) return
    loadError.value = error?.message || '门店加载失败，请稍后重试'
  } finally {
    if (seq === requestSeq) loading.value = false
  }
}

function locate() {
  if (props.disabled || locating.value) return
  locating.value = true
  uni.getLocation({
    type: locationType,
    success: (res) => {
      coords = { lat: res.latitude, lng: res.longitude }
      located.value = true
      locationDenied.value = false
      void loadStores()
    },
    fail: () => {
      // 拒绝授权：降级为默认顺序，不显示距离；已加载的列表保持不动
      located.value = false
      locationDenied.value = true
    },
    complete: () => {
      locating.value = false
    },
  })
}

function onSearchInput() {
  if (searchTimer) clearTimeout(searchTimer)
  searchTimer = setTimeout(() => {
    void loadStores()
  }, SEARCH_DEBOUNCE_MS)
}

function clearSearch() {
  if (searchTimer) clearTimeout(searchTimer)
  keyword.value = ''
  void loadStores()
}

function fmtDistance(meters: number): string {
  if (meters < 1000) return `${meters} m`
  const km = meters / 1000
  return `${km.toFixed(km >= 10 ? 0 : 1)} km`
}

watch(
  () => props.serviceItemId,
  () => {
    void loadStores()
  },
)

watch(
  () => props.allowedStoreIds,
  () => {
    emit('loaded', stores.value)
  },
)

onMounted(() => {
  void loadStores()
  if (props.autoLocate) locate()
})

onBeforeUnmount(() => {
  if (searchTimer) clearTimeout(searchTimer)
})
</script>

<template>
  <view class="picker">
    <view class="picker-head">
      <text class="picker-title">选择门店</text>
      <view class="locate-row" @tap="locate">
        <text class="locate-text">{{ locationText }}</text>
        <text class="locate-link">{{ located ? '刷新定位' : '定位' }}</text>
      </view>
    </view>

    <view class="search">
      <view class="search-icon" />
      <input
        v-model="keyword"
        class="search-input"
        placeholder="搜索门店或商场"
        placeholder-class="search-placeholder"
        confirm-type="search"
        :disabled="props.disabled"
        @input="onSearchInput"
        @confirm="loadStores"
      />
      <text v-if="keyword" class="search-clear" @tap="clearSearch">×</text>
    </view>

    <view v-if="loading && stores.length === 0" class="state-line">
      <text class="state-text">正在加载门店…</text>
    </view>

    <view v-else-if="loadError" class="state-line">
      <text class="state-text">{{ loadError }}</text>
      <text class="state-link" @tap="loadStores">重试</text>
    </view>

    <view v-else-if="stores.length === 0" class="state-line">
      <text class="state-text">{{ keyword ? '没有找到相关门店' : '暂无可选门店' }}</text>
    </view>

    <view v-else class="store-list">
      <view
        v-for="store in stores"
        :key="store.id"
        class="store-row"
        :class="{ on: store.id === props.selectedId, disabled: props.disabled }"
        @tap="selectStore(store)"
      >
        <view class="radio" />
        <view class="store-info">
          <view class="store-name-row">
            <text class="store-name">{{ store.name }}</text>
            <text v-if="props.boundStoreId && store.id === props.boundStoreId" class="bound-tag">
              已绑门店
            </text>
          </view>
          <text class="store-addr">{{ store.address || '地址待完善' }}</text>
        </view>
        <view class="store-side">
          <text v-if="store.distanceMeters != null" class="store-distance">{{
            fmtDistance(store.distanceMeters)
          }}</text>
          <text class="store-staff">美容师 {{ store.staffCount }} 位</text>
        </view>
      </view>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.picker {
  display: flex;
  flex-direction: column;
}

.picker-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 16rpx;
  padding: 8rpx 4rpx 16rpx;
}

.picker-title {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 34rpx;
  font-weight: 700;
  color: #2a2a2e;
}

.locate-row {
  display: flex;
  align-items: center;
  gap: 10rpx;

  &:active {
    opacity: 0.6;
  }
}

.locate-text {
  font-size: 22rpx;
  color: #8a8a92;
}

.locate-link {
  font-size: 22rpx;
  font-weight: 600;
  color: #6e47b0;
}

/* 搜索框：白底 + 发丝线，88rpx 热区 */
.search {
  display: flex;
  align-items: center;
  gap: 16rpx;
  height: 88rpx;
  padding: 0 24rpx;
  margin-bottom: 20rpx;
  background: #ffffff;
  border: 1rpx solid #e6e6ec;
  border-radius: 16rpx;
}

.search-icon {
  width: 26rpx;
  height: 26rpx;
  border: 3rpx solid #8a8a92;
  border-radius: 50%;
  position: relative;
  flex-shrink: 0;

  &::after {
    content: '';
    position: absolute;
    right: -10rpx;
    bottom: -6rpx;
    width: 12rpx;
    height: 3rpx;
    background: #8a8a92;
    transform: rotate(45deg);
  }
}

.search-input {
  flex: 1;
  min-width: 0;
  font-size: 26rpx;
  color: #2a2a2e;
}

.search-placeholder {
  color: #8a8a92;
}

.search-clear {
  font-size: 34rpx;
  line-height: 1;
  color: #8a8a92;
  padding: 8rpx;

  &:active {
    opacity: 0.6;
  }
}

.state-line {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 16rpx;
  padding: 48rpx 0;
}

.state-text {
  font-size: 26rpx;
  color: #8a8a92;
}

.state-link {
  font-size: 26rpx;
  font-weight: 600;
  color: #6e47b0;
}

.store-list {
  display: flex;
  flex-direction: column;
  gap: 16rpx;
}

/* 门店行：白卡 + rule 描边；选中紫边 + 淡紫底（演示 .store.on） */
.store-row {
  display: flex;
  align-items: flex-start;
  gap: 20rpx;
  padding: 26rpx 24rpx;
  background: #ffffff;
  border: 1rpx solid #e6e6ec;
  border-radius: 24rpx;
  transition: opacity 0.2s ease;

  &:active {
    opacity: 0.85;
  }

  &.on {
    border-color: #6e47b0;
    background: $mc-lilac-tint;
    box-shadow: 0 0 0 1rpx #6e47b0;
  }

  &.disabled {
    opacity: 0.6;
  }
}

.radio {
  width: 32rpx;
  height: 32rpx;
  margin-top: 6rpx;
  border: 3rpx solid #d2c2e8;
  border-radius: 50%;
  flex-shrink: 0;
  position: relative;

  .store-row.on & {
    border-color: #6e47b0;

    &::after {
      content: '';
      position: absolute;
      inset: 5rpx;
      border-radius: 50%;
      background: #6e47b0;
    }
  }
}

.store-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 8rpx;
}

.store-name-row {
  display: flex;
  align-items: center;
  gap: 10rpx;
  min-width: 0;
}

.store-name {
  font-size: 30rpx;
  font-weight: 600;
  color: #2a2a2e;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bound-tag {
  flex-shrink: 0;
  padding: 2rpx 12rpx;
  border-radius: 999rpx;
  background: #efe8f7;
  color: #6e47b0;
  font-size: 19rpx;
  font-weight: 600;
}

.store-addr {
  font-size: 22rpx;
  color: #8a8a92;
  line-height: 1.4;
}

.store-side {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 6rpx;
  flex-shrink: 0;
  max-width: 190rpx;
}

.store-distance {
  font-size: 24rpx;
  color: #5c5c64;
}

.store-staff {
  font-size: 20rpx;
  color: #8a8a92;
}
</style>

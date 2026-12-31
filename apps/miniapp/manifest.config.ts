import process from 'node:process'
import { defineManifestConfig } from '@uni-helper/vite-plugin-uni-manifest'
import { loadEnv } from 'vite'
import { collectBuildVersion } from './scripts/collect-build-version'

const buildVersion = collectBuildVersion(process.cwd())

// 构建期读取小程序 AppID：优先 apps/miniapp/.env* 的 WX_APP_ID（.env.local 优先级最高）
const env = loadEnv(
  process.env.NODE_ENV === 'production' ? 'production' : 'development',
  process.cwd(),
  '',
)
const wxAppId = env.WX_APP_ID || ''
if (!wxAppId) {
  console.warn(
    '[manifest] 未配置 WX_APP_ID，微信小程序将使用空 appid 打包。请在 apps/miniapp/.env.local 设置 WX_APP_ID',
  )
}

export default defineManifestConfig({
  'name': '美丽俱乐部',
  'appid': '',
  'description': '',
  'versionName': buildVersion.version,
  'versionCode': '100',
  'transformPx': false,
  /* 5+App特有相关 */
  'app-plus': {
    usingComponents: true,
    nvueStyleCompiler: 'uni-app',
    compilerVersion: 3,
    splashscreen: {
      alwaysShowBeforeRender: true,
      waiting: true,
      autoclose: true,
      delay: 0,
    },
    /* 模块配置 */
    modules: {},
    /* 应用发布信息 */
    distribute: {
      /* android打包配置 */
      android: {
        permissions: [
          '<uses-permission android:name="android.permission.CHANGE_NETWORK_STATE"/>',
          '<uses-permission android:name="android.permission.MOUNT_UNMOUNT_FILESYSTEMS"/>',
          '<uses-permission android:name="android.permission.VIBRATE"/>',
          '<uses-permission android:name="android.permission.READ_LOGS"/>',
          '<uses-permission android:name="android.permission.ACCESS_WIFI_STATE"/>',
          '<uses-feature android:name="android.hardware.camera.autofocus"/>',
          '<uses-permission android:name="android.permission.ACCESS_NETWORK_STATE"/>',
          '<uses-permission android:name="android.permission.CAMERA"/>',
          '<uses-permission android:name="android.permission.GET_ACCOUNTS"/>',
          '<uses-permission android:name="android.permission.READ_PHONE_STATE"/>',
          '<uses-permission android:name="android.permission.CHANGE_WIFI_STATE"/>',
          '<uses-permission android:name="android.permission.WAKE_LOCK"/>',
          '<uses-permission android:name="android.permission.FLASHLIGHT"/>',
          '<uses-feature android:name="android.hardware.camera"/>',
          '<uses-permission android:name="android.permission.WRITE_SETTINGS"/>',
        ],
      },
      /* ios打包配置 */
      ios: {},
      /* SDK配置 */
      sdkConfigs: {},
    },
  },
  /* 快应用特有相关 */
  'quickapp': {},
  /* 小程序特有相关 */
  'mp-weixin': {
    appid: wxAppId,
    setting: {
      urlCheck: false,
      minifyWXSS: true,
      minifyWXML: true,
    },
    usingComponents: true,
    // 选店页定位（uni.getLocation）、地址页获取微信收货地址（uni.chooseAddress）：
    // 微信要求声明隐私接口与用途文案
    requiredPrivateInfos: ['getLocation', 'chooseAddress'],
    permission: {
      'scope.userLocation': {
        desc: '用于按距离展示附近门店，方便你选择领取到店券的门店',
      },
      // @uni-helper/uni-types 的 manifest 类型未收录 scope.record（录音权限）
      ...({ 'scope.record': { desc: '用于小芬语音输入，将你的语音转为文字' } } as Record<
        string,
        { desc: string }
      >),
    },
    darkmode: true,
    themeLocation: 'theme.json',
    // 企微「联系我」插件（advisor-assignment-plan §1.3 / Phase B）：点击直接拉起加好友半屏。
    // 前置：小程序管理后台 → 设置 → 第三方服务 → 插件管理 → 添加 wx104a1a20c3f81ec2（免审核）。
    // 未添加插件时构建会报「plugin not found」，此时删掉本段即回退纯二维码模式。
    plugins: {
      contactPlugin: {
        version: '1.4.3',
        provider: 'wx104a1a20c3f81ec2',
      },
    },
  },
  'mp-alipay': {
    usingComponents: true,
  },
  'mp-baidu': {
    usingComponents: true,
  },
  'mp-toutiao': {
    usingComponents: true,
  },
  'h5': {
    darkmode: true,
    themeLocation: 'theme.json',
  },
  'uniStatistics': {
    enable: false,
  },
  'vueVersion': '3',
})

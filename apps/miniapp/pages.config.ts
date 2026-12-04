import { defineUniPages } from '@uni-helper/vite-plugin-uni-pages'

export default defineUniPages({
  pages: [
    {
      path: 'pages/index',
      type: 'home',
      layout: 'default',
    },
    {
      path: 'pages/mall/index',
      type: 'page',
      style: {
        backgroundColor: '#FBF7F4',
        navigationStyle: 'custom',
        enablePullDownRefresh: true,
      },
    },
    {
      path: 'pages/login',
      type: 'page',
    },
    {
      path: 'pages/profile/index',
      type: 'page',
      style: {
        backgroundColor: '#FBF7F4',
        navigationStyle: 'custom',
      },
    },
    {
      path: 'pages/skin/index',
      type: 'page',
      style: {
        backgroundColor: '#FBF7F4',
        navigationStyle: 'custom',
      },
    },
    {
      path: 'pages/skin/photo',
      type: 'page',
      style: {
        backgroundColor: '#FBF7F4',
        navigationStyle: 'custom',
      },
    },
    {
      path: 'pages/skin/report',
      type: 'page',
      style: {
        backgroundColor: '#FBF7F4',
        navigationStyle: 'custom',
      },
    },
    {
      path: 'pages/skin/archive',
      type: 'page',
      style: {
        backgroundColor: '#FBF7F4',
        navigationStyle: 'custom',
      },
    },
    {
      type: 'page',
      style: {
        backgroundColor: '#FBF7F4',
        navigationStyle: 'default',
        navigationBarBackgroundColor: '#FBF7F4',
        navigationBarTextStyle: 'black',
        navigationBarTitleText: 'AI 助手',
      },
    },
    {
      type: 'page',
      style: {
        backgroundColor: '#FBF7F4',
        navigationStyle: 'default',
        navigationBarBackgroundColor: '#FBF7F4',
        navigationBarTextStyle: 'black',
        navigationBarTitleText: 'AI 对话',
      },
    },
  ],
  tabBar: {
    color: '#9a8f92',
    selectedColor: '#c4737e',
    backgroundColor: '#ffffff',
    borderStyle: 'white',
    list: [
      {
        pagePath: 'pages/index',
        text: '首页',
        iconPath: 'static/tabbar/home.png',
        selectedIconPath: 'static/tabbar/home-active.png',
      },
      {
        pagePath: 'pages/mall/index',
        text: '商城',
        iconPath: 'static/tabbar/shop.png',
        selectedIconPath: 'static/tabbar/shop-active.png',
      },
      {
        pagePath: 'pages/order/list',
        text: '订单',
        iconPath: 'static/tabbar/orders.png',
        selectedIconPath: 'static/tabbar/orders-active.png',
      },
      {
        pagePath: 'pages/profile/index',
        text: '我的',
        iconPath: 'static/tabbar/mine.png',
        selectedIconPath: 'static/tabbar/mine-active.png',
      },
    ],
  },
  globalStyle: {
    backgroundColor: '@bgColor',
    backgroundColorBottom: '@bgColorBottom',
    backgroundColorTop: '@bgColorTop',
    backgroundTextStyle: '@bgTxtStyle',
    navigationBarBackgroundColor: '#000000',
    navigationBarTextStyle: '@navTxtStyle',
    navigationBarTitleText: '美丽俱乐部',
    navigationStyle: 'custom',
  },
})

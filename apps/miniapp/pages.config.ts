import { defineUniPages } from '@uni-helper/vite-plugin-uni-pages'

export default defineUniPages({
  pages: [
    {
      path: 'pages/index',
      type: 'home',
    },
    {
      path: 'pages/hi',
      type: 'page',
      layout: 'home',
    },
    {
      path: 'pages/login',
      type: 'page',
    },
    {
      path: 'pages/profile/index',
      type: 'page',
      style: {
        backgroundColor: '#F5FAFF',
        navigationStyle: 'default',
        navigationBarBackgroundColor: '#F5FAFF',
        navigationBarTextStyle: 'black',
        navigationBarTitleText: '我的',
      },
    },
    {
      path: 'pages/agents/index',
      type: 'page',
      style: {
        backgroundColor: '#F5FAFF',
        navigationStyle: 'default',
        navigationBarBackgroundColor: '#F5FAFF',
        navigationBarTextStyle: 'black',
        navigationBarTitleText: 'AI 助手',
      },
    },
    {
      path: 'pages/agents/chat',
      type: 'page',
      style: {
        backgroundColor: '#F5FAFF',
        navigationStyle: 'default',
        navigationBarBackgroundColor: '#F5FAFF',
        navigationBarTextStyle: 'black',
        navigationBarTitleText: 'AI 对话',
      },
    },
  ],
  tabBar: {
    color: '#6e7881',
    selectedColor: '#00aeef',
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
    navigationBarTitleText: 'weSale 商城',
    navigationStyle: 'custom',
  },
})

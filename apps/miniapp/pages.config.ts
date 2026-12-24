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
        backgroundColor: '#F6F5F8',
        navigationStyle: 'custom',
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
        backgroundColor: '#F6F5F8',
        navigationStyle: 'custom',
      },
    },
    {
      path: 'pages/skin/index',
      type: 'page',
      style: {
        backgroundColor: '#F6F5F8',
        navigationStyle: 'custom',
      },
    },
    {
      path: 'pages/skin/photo',
      type: 'page',
      style: {
        backgroundColor: '#F6F5F8',
        navigationStyle: 'custom',
      },
    },
    {
      path: 'pages/skin/report',
      type: 'page',
      style: {
        backgroundColor: '#F6F5F8',
        navigationStyle: 'custom',
      },
    },
    {
      path: 'pages/store/claim',
      type: 'page',
      style: {
        backgroundColor: '#F6F5F8',
        navigationStyle: 'custom',
        navigationBarTitleText: '领取到店券',
      },
    },
    {
      path: 'pages/service/detail',
      type: 'page',
      style: {
        backgroundColor: '#F6F5F8',
        navigationStyle: 'custom',
        navigationBarTitleText: '服务详情',
      },
    },
    {
      path: 'pages/store/bound',
      type: 'page',
      style: {
        backgroundColor: '#F6F5F8',
        navigationStyle: 'custom',
        navigationBarTitleText: '我的门店',
      },
    },
    {
      type: 'page',
      style: {
        backgroundColor: '#F6F5F8',
        navigationStyle: 'default',
        navigationBarBackgroundColor: '#F6F5F8',
        navigationBarTextStyle: 'black',
        navigationBarTitleText: 'AI 助手',
      },
    },
    {
      type: 'page',
      style: {
        backgroundColor: '#F6F5F8',
        navigationStyle: 'default',
        navigationBarBackgroundColor: '#F6F5F8',
        navigationBarTextStyle: 'black',
        navigationBarTitleText: 'AI 对话',
      },
    },
  ],
  tabBar: {
    color: '#8a8a92',
    selectedColor: '#6e47b0',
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
        pagePath: 'pages/service/hub',
        text: '服务',
        iconPath: 'static/tabbar/service.png',
        selectedIconPath: 'static/tabbar/service-active.png',
      },
      {
        pagePath: 'pages/mall/index',
        text: '商城',
        iconPath: 'static/tabbar/shop.png',
        selectedIconPath: 'static/tabbar/shop-active.png',
      },
      {
        pagePath: 'pages/article/index',
        text: '资讯',
        iconPath: 'static/tabbar/news.png',
        selectedIconPath: 'static/tabbar/news-active.png',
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

import type { ThemeConfig } from 'antd';

/**
 * 美丽俱乐部（Meiliclub）管理端 Ant Design v5 全局主题 Token。
 * 主色对齐小程序品牌紫系（#6E4BC4），搭配浅灰画布（#F5F6FA）与深紫灰侧栏（#1A1628）。
 */
export const ADMIN_BRAND_COLORS = {
  primary: '#6E4BC4',
  primaryHover: '#8465D1',
  primaryActive: '#5837A8',
  primaryBg: '#F4F0FC',
  siderBg: '#1A1628',
  siderSubBg: '#141020',
  layoutBg: '#F5F6FA',
  borderSecondary: '#ECECF2',
} as const;

export const adminTheme: ThemeConfig = {
  token: {
    colorPrimary: ADMIN_BRAND_COLORS.primary,
    colorLink: ADMIN_BRAND_COLORS.primary,
    colorLinkHover: ADMIN_BRAND_COLORS.primaryHover,
    colorLinkActive: ADMIN_BRAND_COLORS.primaryActive,
    borderRadius: 8,
    colorBgLayout: ADMIN_BRAND_COLORS.layoutBg,
    colorBorderSecondary: ADMIN_BRAND_COLORS.borderSecondary,
    fontFamily:
      "-apple-system, BlinkMacSystemFont, 'PingFang SC', 'Segoe UI', Roboto, 'Helvetica Neue', Arial, 'Noto Sans', sans-serif",
  },
  components: {
    Layout: {
      bodyBg: ADMIN_BRAND_COLORS.layoutBg,
      headerBg: '#FFFFFF',
      siderBg: ADMIN_BRAND_COLORS.siderBg,
      headerPadding: '0 24px',
      headerHeight: 56,
    },
    Menu: {
      darkItemBg: ADMIN_BRAND_COLORS.siderBg,
      darkSubMenuItemBg: ADMIN_BRAND_COLORS.siderSubBg,
      darkItemSelectedBg: ADMIN_BRAND_COLORS.primary,
      darkItemHoverBg: 'rgba(110, 75, 196, 0.22)',
      darkItemColor: 'rgba(255, 255, 255, 0.78)',
      darkItemHoverColor: '#FFFFFF',
      darkItemSelectedColor: '#FFFFFF',
      itemBorderRadius: 8,
      itemMarginInline: 8,
    },
    Card: {
      borderRadiusLG: 10,
      headerFontSize: 15,
    },
    Table: {
      headerBg: '#FAFAFC',
      headerColor: '#4B485B',
      borderColor: ADMIN_BRAND_COLORS.borderSecondary,
      rowHoverBg: '#FAF8FF',
    },
    Tabs: {
      inkBarColor: ADMIN_BRAND_COLORS.primary,
      itemSelectedColor: ADMIN_BRAND_COLORS.primary,
      itemHoverColor: ADMIN_BRAND_COLORS.primaryHover,
    },
  },
};

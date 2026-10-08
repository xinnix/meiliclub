import type { Metadata, Viewport } from 'next';
import './globals.css';

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 5,
  themeColor: '#FFFFFF',
};

export const metadata: Metadata = {
  title: '如故 Remo — 理解在前，交易在后｜AI 原生私域运营系统',
  description:
    '如故 Remo，AI 原生私域运营系统：把一次性的流量，沉淀为一段会生长的关系。复购不靠优惠，靠记得和理解每一位客户的偏好、顾虑、周期与承诺，在对的时机递上用心的服务与成交。',
  keywords: [
    '如故',
    'Remo',
    'Rememory',
    '再次记起',
    'AI原生私域',
    '私域运营系统',
    '企微侧边栏',
    '销售Copilot',
    '微信客服',
    'AI接待',
    '会员积分',
    '渠道归因',
    '微信支付',
  ],
  openGraph: {
    type: 'website',
    locale: 'zh_CN',
    siteName: '如故 Remo',
    title: '如故 Remo — 理解在前，交易在后',
    description:
      '把一次性的流量，沉淀为一段会生长的关系。AI 原生私域运营系统：复购不靠优惠，靠用心的服务。',
  },
  twitter: {
    card: 'summary_large_image',
    title: '如故 Remo — 理解在前，交易在后',
    description:
      '把一次性的流量，沉淀为一段会生长的关系。AI 原生私域运营系统：复购不靠优惠，靠用心的服务。',
  },
  robots: {
    index: true,
    follow: true,
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <head>
        <link rel="icon" href="/icon.png" type="image/png" />
        <noscript>
          {/* 滚动渐入依赖 JS：无 JS 环境下内容直接可见 */}
          <style>{`.reveal-item,.reveal-stagger>*{opacity:1;transform:none}`}</style>
        </noscript>
      </head>
      <body className="flex min-h-screen flex-col">{children}</body>
    </html>
  );
}

import type { Metadata, Viewport } from 'next';
import './globals.css';

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 5,
  themeColor: '#FAF7F2',
};

export const metadata: Metadata = {
  title: '千面策 wesale — 理解在前，交易在后｜AI 原生私域系统',
  description:
    '千面策 wesale 是面向电商与私域商家的 AI 原生私域系统：在顾客授权下持续理解顾客、服务顾客，在合适的时机完成交易。微信客服 AI 全自动接待，企微侧边栏 Copilot 人工确认发送。',
  keywords: [
    'AI原生私域',
    '私域系统',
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
    siteName: '千面策 wesale',
    title: '千面策 wesale — 理解在前，交易在后',
    description: 'AI 原生私域系统：在顾客授权下持续理解顾客、服务顾客，在合适的时机完成交易。',
  },
  twitter: {
    card: 'summary_large_image',
    title: '千面策 wesale — 理解在前，交易在后',
    description: 'AI 原生私域系统：在顾客授权下持续理解顾客、服务顾客，在合适的时机完成交易。',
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
        <link rel="icon" href="/icon.svg" type="image/svg+xml" />
      </head>
      <body className="flex min-h-screen flex-col">{children}</body>
    </html>
  );
}

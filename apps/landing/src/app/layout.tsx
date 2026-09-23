import type { Metadata, Viewport } from 'next';
import './globals.css';

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 5,
  themeColor: '#FAF7F2',
};

export const metadata: Metadata = {
  title: '如故 Remo — 让每个客户，都聊得像老朋友｜AI 原生私域运营系统',
  description:
    '如故 Remo，AI 原生私域运营系统——记得住细节，抓得住时机，客户不流失，复购自然来。小程序抓意图，企微做关系，后台建记忆；微信客服 AI 全自动接待，企微侧边栏 Copilot 人工确认发送。',
  keywords: [
    '如故',
    'Remo',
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
    title: '如故 Remo — 让每个客户，都聊得像老朋友',
    description: 'AI 原生私域运营系统：记得住细节，抓得住时机，客户不流失，复购自然来。',
  },
  twitter: {
    card: 'summary_large_image',
    title: '如故 Remo — 让每个客户，都聊得像老朋友',
    description: 'AI 原生私域运营系统：记得住细节，抓得住时机，客户不流失，复购自然来。',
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
      </head>
      <body className="flex min-h-screen flex-col">{children}</body>
    </html>
  );
}

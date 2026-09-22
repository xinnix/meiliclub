import { QRCodeSVG } from 'qrcode.react';

import { DEFAULT_KF_URL } from '@/lib/wechat';

const KF_URL = process.env.NEXT_PUBLIC_KF_URL || DEFAULT_KF_URL;

/** 直接唤起微信客服：微信内点击直达会话；普通浏览器打开企微客服引导页 */
function OpenKfLink() {
  return (
    <a
      href={KF_URL}
      target="_blank"
      rel="noopener noreferrer"
      className="mt-4 inline-flex h-11 w-full items-center justify-center rounded-full bg-olive px-6 text-sm font-medium tracking-wide text-parchment transition-colors hover:bg-espresso active:scale-[0.98]"
    >
      立即在线咨询 · 唤起微信客服
    </a>
  );
}

type Props = {
  /** 是否运行在微信内置浏览器：是则展示直达按钮，否则展示扫码卡 */
  inWechat: boolean;
  /** 微信内点击按钮时唤起客服会话 */
  onOpen: () => void;
  /** 版式：hero 带状态条与刻印，finale 为收尾精简版 */
  variant?: 'hero' | 'finale';
};

/**
 * 体验入口卡：纸感版面上的白卡。
 * 微信内浏览器不展示二维码（避免"用微信扫微信"），改为直达按钮。
 */
export default function QrExperienceCard({ inWechat, onOpen, variant = 'hero' }: Props) {
  if (variant === 'finale') {
    return (
      <div className="flex flex-col items-center rounded-pebble-lg border border-parchment-border bg-parchment-card p-8 shadow-editorial-lg">
        {inWechat ? (
          <div className="flex flex-col items-center py-6 text-center">
            <p className="font-serif text-base font-medium text-espresso">你正在微信内浏览</p>
            <button
              onClick={onOpen}
              className="mt-5 inline-flex h-12 items-center justify-center rounded-full bg-olive px-8 text-sm font-medium text-parchment transition-colors hover:bg-espresso active:scale-[0.98]"
            >
              进入 AI 客服会话
            </button>
          </div>
        ) : (
          <>
            <div className="mb-4 flex h-44 w-44 items-center justify-center rounded-2xl border border-parchment-border bg-white p-3 shadow-sm">
              <QRCodeSVG
                value={KF_URL}
                size={152}
                level="M"
                bgColor="#ffffff"
                fgColor="#1E1915"
                className="h-full w-full"
              />
            </div>
            <span className="font-serif text-sm font-medium text-espresso">
              微信扫码 · 遇见懂你的 AI 助手
            </span>
            <span className="mt-1 font-serif text-xs text-espresso-muted">
              它记得你，每一次互动皆有温度
            </span>
            <OpenKfLink />
          </>
        )}
      </div>
    );
  }

  return (
    <div className="relative rotate-[-0.6deg] rounded-pebble-lg border border-parchment-border bg-parchment-card p-8 shadow-editorial-lg transition-transform duration-300 hover:rotate-0">
      {/* 纸感胶带：像样品卡被手工贴在纸面上 */}
      <span
        aria-hidden
        className="absolute -top-3 left-1/2 h-7 w-24 -translate-x-1/2 -rotate-2 bg-terracotta/30 shadow-sm"
      />
      {inWechat ? (
        <div className="flex flex-col items-center py-10 text-center">
          <p className="font-serif text-base font-medium text-espresso">你正在微信内浏览</p>
          <p className="mt-1 text-xs text-espresso-muted">点击下方按钮，直接进入 AI 客服会话</p>
          <button
            onClick={onOpen}
            className="mt-6 inline-flex h-12 w-full max-w-xs items-center justify-center rounded-full bg-olive px-7 text-sm font-medium text-parchment transition-colors hover:bg-espresso active:scale-[0.98]"
          >
            进入 AI 客服会话
          </button>
        </div>
      ) : (
        <div className="flex flex-col items-center text-center">
          <div className="flex h-48 w-48 items-center justify-center rounded-2xl border border-parchment-border bg-white p-4 shadow-sm">
            <QRCodeSVG
              value={KF_URL}
              size={160}
              level="M"
              bgColor="#ffffff"
              fgColor="#1E1915"
              className="h-full w-full"
            />
          </div>
          <h3 className="mt-6 font-serif text-base font-medium text-espresso">
            微信扫码 · 和懂你的 AI 聊聊
          </h3>
          <p className="mt-1 text-xs leading-normal text-espresso-muted">
            每一次咨询，AI 都记得，也都认真回应
          </p>
          <OpenKfLink />
        </div>
      )}
    </div>
  );
}

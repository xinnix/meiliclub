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
              慢下来，让每一次互动皆有温度
            </span>
            <OpenKfLink />
          </>
        )}
      </div>
    );
  }

  return (
    <div className="relative rounded-pebble-lg border border-parchment-border bg-parchment-card p-8 shadow-editorial-lg">
      {/* 刻印题头 */}
      <div className="mb-6 flex items-center justify-between border-b border-parchment-border pb-5">
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 animate-pulse rounded-full bg-olive" />
          <span className="font-serif text-xs font-medium tracking-wide text-olive">
            倾听的入口 · 在线共鸣
          </span>
        </div>
        <span className="font-mono text-[11px] text-espresso-muted">Quiet Harmony v2.6</span>
      </div>

      {inWechat ? (
        <div className="flex flex-col items-center rounded-pebble border border-parchment-border/70 bg-parchment-deep px-6 py-12 text-center">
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
        <div className="relative flex flex-col items-center rounded-pebble border border-parchment-border/70 bg-parchment-deep p-6 text-center">
          <div className="relative my-2 flex h-48 w-48 items-center justify-center rounded-2xl border border-parchment-border bg-white p-4 shadow-sm">
            <QRCodeSVG
              value={KF_URL}
              size={160}
              level="M"
              bgColor="#ffffff"
              fgColor="#1E1915"
              className="h-full w-full"
            />
          </div>
          <div className="mt-4">
            <h3 className="font-serif text-base font-medium text-espresso">
              微信扫码 · 即刻感悟 AI 客服
            </h3>
            <p className="mt-1 text-xs leading-normal text-espresso-muted">
              你的每一条私语咨询，皆由有温度的 AI 先行接纳
            </p>
          </div>
          <OpenKfLink />
        </div>
      )}

      {/* 安静的状态签 */}
      <div className="mt-4 flex items-center justify-between rounded-xl border border-parchment-border/40 bg-parchment-deep/60 px-4 py-2.5 text-xs text-espresso-muted">
        <span className="flex items-center gap-2">
          <span className="h-1.5 w-1.5 rounded-full bg-olive" />
          <span>情境感知状态：专注倾听</span>
        </span>
        <span className="font-mono text-[11px]">首字响应 &lt; 200ms</span>
      </div>
    </div>
  );
}

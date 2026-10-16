import { QRCodeSVG } from 'qrcode.react';

import { DEFAULT_KF_URL } from '@/lib/wechat';

const KF_URL = process.env.NEXT_PUBLIC_KF_URL || DEFAULT_KF_URL;
const WXACODE_SRC = '/wxacode.jpg';

/** 直接唤起微信客服：微信内点击直达会话；普通浏览器打开企微客服引导页 */
function OpenKfLink() {
  return (
    <a
      href={KF_URL}
      target="_blank"
      rel="noopener noreferrer"
      className="mt-5 inline-flex h-11 w-full items-center justify-center rounded-full bg-accent px-6 text-sm font-medium tracking-wide text-canvas transition-colors hover:bg-accent-light active:scale-[0.98]"
    >
      立即在线咨询 · 唤起微信客服
    </a>
  );
}

/** 码容器公共样式：白底圆角卡，aspect-square 随列宽自适应防移动端溢出 */
const TILE_BOX =
  'flex aspect-square w-full items-center justify-center rounded-2xl border border-canvas-border bg-white shadow-sm';

type Props = {
  /** 是否运行在微信内置浏览器：是则展示直达按钮 + 长按识别，否则展示扫码卡 */
  inWechat: boolean;
  /** 微信内点击按钮时唤起客服会话 */
  onOpen: () => void;
  /** 版式：hero 带状态条与刻印，finale 为收尾精简版 */
  variant?: 'hero' | 'finale';
};

/** 双码并排：AI 客服码 + 小程序码，两条体验路径等权呈现 */
function DualQrGrid({ maxW, labelSize }: { maxW: string; labelSize: 'sm' | 'base' }) {
  return (
    <div className="grid w-full grid-cols-2 gap-5">
      <div className="flex flex-col items-center">
        <div className={`${TILE_BOX} ${maxW} p-3`}>
          <QRCodeSVG
            value={KF_URL}
            size={160}
            level="M"
            bgColor="#ffffff"
            fgColor="#0B1220"
            className="h-full w-full"
          />
        </div>
        <h3
          className={`mt-4 font-medium text-ink ${labelSize === 'base' ? 'text-base' : 'text-sm'}`}
        >
          AI 智能客服
        </h3>
        <p className="mt-1 text-xs leading-normal text-ink-muted">记得每一次互动</p>
      </div>
      <div className="flex flex-col items-center">
        <div className={`${TILE_BOX} ${maxW} p-2.5`}>
          <img
            src={WXACODE_SRC}
            alt="如故 Remo 小程序码"
            className="h-full w-full rounded-xl object-contain"
          />
        </div>
        <h3
          className={`mt-4 font-medium text-ink ${labelSize === 'base' ? 'text-base' : 'text-sm'}`}
        >
          小程序商城
        </h3>
        <p className="mt-1 text-xs leading-normal text-ink-muted">会员 · 积分 · 下单</p>
      </div>
    </div>
  );
}

/**
 * 体验入口卡：白卡 + 柔和投影，客服码与小程序码双入口。
 * 微信内浏览器不展示客服二维码（避免"用微信扫微信"），改为直达按钮 + 小程序码长按识别。
 */
export default function QrExperienceCard({ inWechat, onOpen, variant = 'hero' }: Props) {
  if (variant === 'finale') {
    return (
      <div className="flex flex-col items-center rounded-3xl border border-canvas-border bg-canvas-card p-8 shadow-card-lg">
        {inWechat ? (
          <div className="flex w-full flex-col items-center py-4 text-center">
            <p className="text-base font-medium text-ink">你正在微信内浏览</p>
            <button
              onClick={onOpen}
              className="mt-5 inline-flex h-12 items-center justify-center rounded-full bg-accent px-8 text-sm font-medium text-canvas transition-colors hover:bg-accent-light active:scale-[0.98]"
            >
              进入 AI 客服会话
            </button>
            <div className="mt-8 w-full border-t border-canvas-border pt-8">
              <div className={`${TILE_BOX} mx-auto max-w-[144px] p-2`}>
                <img
                  src={WXACODE_SRC}
                  alt="如故 Remo 小程序码"
                  className="h-full w-full rounded-xl object-contain"
                />
              </div>
              <p className="mt-4 text-sm font-medium text-ink">长按识别 · 进入小程序商城</p>
            </div>
          </div>
        ) : (
          <>
            <DualQrGrid maxW="max-w-[144px]" labelSize="sm" />
            <span className="mt-6 text-sm font-medium text-ink">微信扫码 · 选择一种体验</span>
            <span className="mt-1 text-xs text-ink-muted">它记得你，每一次互动皆有温度</span>
            <OpenKfLink />
          </>
        )}
      </div>
    );
  }

  return (
    <div className="relative rounded-3xl border border-canvas-border bg-canvas-card p-8 shadow-card-lg">
      {inWechat ? (
        <div className="flex flex-col items-center py-8 text-center">
          <p className="text-base font-medium text-ink">你正在微信内浏览</p>
          <p className="mt-1 text-xs text-ink-muted">点击下方按钮，直接进入 AI 客服会话</p>
          <button
            onClick={onOpen}
            className="mt-6 inline-flex h-12 w-full max-w-xs items-center justify-center rounded-full bg-accent px-7 text-sm font-medium text-canvas transition-colors hover:bg-accent-light active:scale-[0.98]"
          >
            进入 AI 客服会话
          </button>
          <div className="mt-8 w-full border-t border-canvas-border pt-8">
            <div className={`${TILE_BOX} mx-auto max-w-[160px] p-2.5`}>
              <img
                src={WXACODE_SRC}
                alt="如故 Remo 小程序码"
                className="h-full w-full rounded-xl object-contain"
              />
            </div>
            <p className="mt-4 text-sm font-medium text-ink">长按识别 · 进入小程序商城</p>
          </div>
        </div>
      ) : (
        <div className="flex flex-col items-center text-center">
          <DualQrGrid maxW="max-w-[160px]" labelSize="base" />
          <OpenKfLink />
        </div>
      )}
    </div>
  );
}

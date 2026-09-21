import { QRCodeSVG } from 'qrcode.react';

import { DEFAULT_KF_URL } from '@/lib/wechat';

const KF_URL = process.env.NEXT_PUBLIC_KF_URL || DEFAULT_KF_URL;

type Props = {
  /** 是否运行在微信内置浏览器：是则展示直达按钮，否则展示扫码卡 */
  inWechat: boolean;
  /** 微信内点击按钮时唤起客服会话 */
  onOpen: () => void;
};

/**
 * 体验入口卡：深色版面上的白色浮卡。
 * 微信内浏览器不展示二维码（避免"用微信扫微信"），改为直达按钮。
 */
export default function QrExperienceCard({ inWechat, onOpen }: Props) {
  return (
    <div className="rounded-2xl bg-white p-5 shadow-2xl shadow-black/40 ring-1 ring-white/20">
      {inWechat ? (
        <div className="flex flex-col items-center px-2 py-8 text-center">
          <p className="text-base font-semibold text-gray-950">你正在微信内浏览</p>
          <p className="mt-1 text-sm text-gray-500">点击下方按钮，直接进入 AI 客服会话</p>
          <button
            onClick={onOpen}
            className="mt-6 inline-flex h-12 w-full items-center justify-center rounded-xl bg-gray-950 px-7 text-base font-medium text-white transition-colors hover:bg-gray-800 active:scale-[0.98]"
          >
            立即体验
          </button>
        </div>
      ) : (
        <>
          <div className="aspect-square w-full overflow-hidden rounded-xl">
            <QRCodeSVG
              value={KF_URL}
              size={320}
              level="M"
              bgColor="#ffffff"
              fgColor="#0A1026"
              className="h-full w-full"
            />
          </div>
          <p className="mt-4 text-center text-sm font-medium text-gray-950">
            微信扫码 · AI 客服即刻接待
          </p>
          <p className="mt-1 text-center text-xs text-gray-500">你的每一条咨询，都由 AI 先接住</p>
        </>
      )}
    </div>
  );
}

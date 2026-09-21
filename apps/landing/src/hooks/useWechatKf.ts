'use client';

import { useCallback, useEffect, useState } from 'react';
import { isWechatBrowser, openWechatKf } from '@/lib/wechat';

/**
 * 微信内浏览器检测 + 客服入口。
 * Hero 与底部 CTA 共用：微信内直接唤起客服会话，外部浏览器展示扫码卡。
 */
export function useWechatKf() {
  const [inWechat, setInWechat] = useState(false);

  useEffect(() => {
    setInWechat(isWechatBrowser());
  }, []);

  const openKf = useCallback(() => {
    if (inWechat) openWechatKf();
  }, [inWechat]);

  return { inWechat, openKf };
}

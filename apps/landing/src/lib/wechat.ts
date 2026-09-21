/**
 * Detect if the current browser is WeChat's built-in browser.
 * WeChat Android UA contains "MicroMessenger", iOS contains "MicroMessenger" as well.
 */
export function isWechatBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /MicroMessenger/i.test(navigator.userAgent);
}

/** 企微客服链接（公开值，内联进前端产物；可用 NEXT_PUBLIC_KF_URL 覆盖） */
export const DEFAULT_KF_URL = 'https://work.weixin.qq.com/kfid/kfc88cb68a12741460f';

/**
 * Open WeChat customer service entry.
 * In WeChat browser: opens the KF URL directly (triggers native CS dialog).
 * In regular browser: returns false so caller can show QR code popup.
 */
export function openWechatKf(): boolean {
  const kfUrl = process.env.NEXT_PUBLIC_KF_URL || DEFAULT_KF_URL;
  if (!kfUrl) {
    console.warn('NEXT_PUBLIC_KF_URL is not configured');
    return false;
  }

  if (isWechatBrowser()) {
    window.location.href = kfUrl;
    return true;
  }

  return false;
}

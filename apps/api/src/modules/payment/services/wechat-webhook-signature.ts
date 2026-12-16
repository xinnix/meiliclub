import { Formatter, Rsa } from 'wechatpay-axios-plugin';

/** 微信支付回调签名头（支付/退款通知共用；Express 已将头名小写化） */
export interface WechatpayCallbackHeaders {
  'wechatpay-timestamp'?: string;
  'wechatpay-nonce'?: string;
  'wechatpay-signature'?: string;
  'wechatpay-serial'?: string;
}

/** 时间戳允许偏移（秒）：防重放，微信官方建议 5 分钟窗口 */
export const WEBHOOK_MAX_SKEW_SECONDS = 300;

interface VerifyOptions {
  rawBody: string;
  headers: WechatpayCallbackHeaders;
  /** 按 Wechatpay-Serial 取验签公钥/平台证书（PEM 内容） */
  resolveKey: (serial: string) => string | undefined;
  /** 序列号未命中时的兜底补拉（平台证书轮换后的首次回调） */
  refetchKeys?: () => Promise<void>;
  /** 当前 Unix 秒（单测可注入） */
  nowSeconds?: () => number;
}

/**
 * 微信支付 APIv3 回调验签（直连 / 服务商共用）。
 *
 * 验签串 = `timestamp\nnonce\nrawBody`，用 Wechatpay-Serial 对应的
 * 微信支付公钥或平台证书做 SHA256-RSA 验签；校验失败抛错，
 * 由 Controller 返回非 200 让微信重试（伪造回调直接拒收）。
 */
export async function verifyWechatpayWebhookSignature(options: VerifyOptions): Promise<void> {
  const { rawBody, headers } = options;
  const timestamp = headers['wechatpay-timestamp'];
  const nonce = headers['wechatpay-nonce'];
  const signature = headers['wechatpay-signature'];
  const serial = headers['wechatpay-serial'];

  if (!timestamp || !nonce || !signature || !serial) {
    throw new Error(
      '微信支付回调缺少验签头（Wechatpay-Timestamp / Nonce / Signature / Serial），拒绝处理',
    );
  }

  const now = (options.nowSeconds ?? (() => Math.floor(Date.now() / 1000)))();
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(now - ts) > WEBHOOK_MAX_SKEW_SECONDS) {
    throw new Error('微信支付回调时间戳超出允许窗口（疑似重放），拒绝处理');
  }

  let key = options.resolveKey(serial);
  if (!key && options.refetchKeys) {
    await options.refetchKeys();
    key = options.resolveKey(serial);
  }
  if (!key) {
    throw new Error(`微信支付回调验签失败：未找到序列号 ${serial} 对应的公钥/平台证书`);
  }

  const verified = Rsa.verify(
    Formatter.joinedByLineFeed(timestamp, nonce, rawBody),
    signature,
    key,
  );
  if (!verified) {
    throw new Error('微信支付回调验签失败：签名不匹配');
  }
}

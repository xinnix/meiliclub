import { Injectable, Logger } from '@nestjs/common';
import { SettingsService } from '../settings/settings.service';

interface WechatSessionResponse {
  openid: string;
  session_key: string;
  unionid?: string;
  errcode?: number;
  errmsg?: string;
}

/** upload_shipping_info 结果：ok=上报成功；already_shipped=微信侧已发货（幂等哨兵，不算失败） */
export type UploadShippingResult = 'ok' | 'already_shipped';

/** 订阅消息发送结果：errcode≠0 一律 ok=false 不抛错（调用方降级），仅网络异常向上抛 */
export interface SubscribeSendResult {
  ok: boolean;
  errcode?: number;
  errmsg?: string;
}

interface DeliveryOption {
  id: string;
  name: string;
}

/** get_delivery_list 失败时的常用快递兜底（delivery_id 为微信运力编码，权威列表以 API 返回为准） */
const COMMON_DELIVERY_LIST: DeliveryOption[] = [
  { id: 'SF', name: '顺丰速运' },
  { id: 'ZTO', name: '中通快递' },
  { id: 'YTO', name: '圆通速递' },
  { id: 'STO', name: '申通快递' },
  { id: 'YD', name: '韵达速递' },
  { id: 'JD', name: '京东物流' },
  { id: 'EMS', name: '中国邮政 EMS' },
  { id: 'JTSD', name: '极兔速递' },
  { id: 'DEPPON', name: '德邦快递' },
];

/** RFC 3339 +08:00 格式（微信 upload_time 要求，贴官方示例格式） */
function formatRfc3339Cst(date: Date): string {
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  const cst = new Date(date.getTime() + 8 * 3600 * 1000);
  return (
    `${cst.getUTCFullYear()}-${pad(cst.getUTCMonth() + 1)}-${pad(cst.getUTCDate())}` +
    `T${pad(cst.getUTCHours())}:${pad(cst.getUTCMinutes())}:${pad(cst.getUTCSeconds())}` +
    `.${pad(cst.getUTCMilliseconds(), 3)}+08:00`
  );
}

@Injectable()
export class WechatService {
  private readonly logger = new Logger(WechatService.name);
  // access_token 内存缓存
  private accessTokenCache?: string;
  private accessTokenExpiresAt?: number;
  // get_delivery_list 内存缓存（运力列表极少变化）
  private deliveryListCache?: { data: DeliveryOption[]; expiresAt: number };
  // set_msg_jump_path 进程内一次性标志
  private msgJumpPathSet = false;

  constructor(private settings: SettingsService) {}

  /** 惰性读取，平台参数页修改后即时生效 */
  private get appId(): string {
    return this.settings.get('WX_APP_ID') || '';
  }

  private get appSecret(): string {
    return this.settings.get('WX_APP_SECRET') || '';
  }

  /**
   * 通过 code 换取 openid 和 session_key
   * 文档: https://developers.weixin.qq.com/miniprogram/dev/api-backend/open-api/login/auth.code2Session.html
   */
  async code2Session(code: string): Promise<{
    openid: string;
    sessionKey: string;
    unionid?: string;
  }> {
    const url = `https://api.weixin.qq.com/sns/jscode2session?appid=${this.appId}&secret=${this.appSecret}&js_code=${code}&grant_type=authorization_code`;

    try {
      const response = await fetch(url);
      const data: WechatSessionResponse = await response.json();

      if (data.errcode) {
        throw new Error(`微信登录失败: ${data.errmsg}`);
      }

      return {
        openid: data.openid,
        sessionKey: data.session_key,
        unionid: data.unionid,
      };
    } catch (error) {
      this.logger.error('微信 code2Session 失败', error);
      throw error;
    }
  }

  /**
   * 解密微信手机号数据（旧版，已废弃）
   * 文档: https://developers.weixin.qq.com/miniprogram/dev/framework/open-ability/signature.html#%E5%8A%A0%E5%AF%86%E6%95%B0%E6%8D%AE%E8%A7%A3%E5%AF%86%E7%AE%97%E6%B3%95
   */
  async decryptPhoneNumber(
    encryptedData: string,
    iv: string,
    sessionKey: string,
  ): Promise<{ phoneNumber: string; watermark: any }> {
    const crypto = require('crypto');

    try {
      const decipher = crypto.createDecipheriv(
        'aes-128-cbc',
        Buffer.from(sessionKey, 'base64'),
        Buffer.from(iv, 'base64'),
      );

      let decoded = decipher.update(Buffer.from(encryptedData, 'base64'));
      decoded = Buffer.concat([decoded, decipher.final()]);

      const data = JSON.parse(decoded.toString());

      // 验证 watermark
      if (data.watermark.appid !== this.appId) {
        throw new Error('水印验证失败：appid 不匹配');
      }

      return {
        phoneNumber: data.phoneNumber,
        watermark: data.watermark,
      };
    } catch (error) {
      this.logger.error('手机号解密失败', error);
      throw new Error('手机号解密失败');
    }
  }

  /**
   * 获取用户手机号（新版 API，2023年后推荐）
   * 文档: https://developers.weixin.qq.com/miniprogram/dev/OpenApiDoc/user-info/phone-number/getPhoneNumber.html
   */
  async getPhoneNumber(code: string): Promise<{
    phoneNumber: string;
    purePhoneNumber: string;
    countryCode: string;
    watermark: any;
  }> {
    const accessToken = await this.getAccessToken();
    const url = `https://api.weixin.qq.com/wxa/business/getuserphonenumber?access_token=${accessToken}`;

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code }),
      });

      const data = await response.json();

      if (data.errcode !== 0) {
        throw new Error(`获取手机号失败: ${data.errmsg} (errcode: ${data.errcode})`);
      }

      return {
        phoneNumber: data.phone_info.phoneNumber,
        purePhoneNumber: data.phone_info.purePhoneNumber,
        countryCode: data.phone_info.countryCode,
        watermark: data.phone_info.watermark,
      };
    } catch (error) {
      this.logger.error('获取手机号失败', error);
      throw error;
    }
  }

  /**
   * 获取微信 access_token（带内存缓存）
   * 文档: https://developers.weixin.qq.com/miniprogram/dev/OpenApiDoc/mp-access-token/getAccessToken.html
   */
  async getAccessToken(): Promise<string> {
    // 1. 检查内存缓存
    if (
      this.accessTokenCache &&
      this.accessTokenExpiresAt &&
      this.accessTokenExpiresAt > Date.now()
    ) {
      this.logger.debug('使用缓存的 access_token');
      return this.accessTokenCache;
    }

    // 2. 调用微信 API 获取新 token
    const url = `https://api.weixin.qq.com/cgi-bin/token?grant_type=client_credential&appid=${this.appId}&secret=${this.appSecret}`;

    try {
      const response = await fetch(url);
      const data = await response.json();

      if (data.errcode) {
        throw new Error(`获取 access_token 失败: ${data.errmsg} (errcode: ${data.errcode})`);
      }

      // 3. 缓存到内存（提前 10% 过期，留安全余量）
      const expiresIn = data.expires_in; // 通常 7200 秒
      const cacheExpiresIn = Math.floor(expiresIn * 0.9);
      this.accessTokenCache = data.access_token;
      this.accessTokenExpiresAt = Date.now() + cacheExpiresIn * 1000;

      this.logger.log(`获取新的 access_token 并缓存，有效期 ${cacheExpiresIn} 秒`);
      return data.access_token;
    } catch (error) {
      this.logger.error('获取 access_token 失败', error);
      throw error;
    }
  }

  /**
   * 生成小程序码（无数量限制版本）
   * 文档: https://developers.weixin.qq.com/miniprogram/dev/OpenApiDoc/qrcode-link/qr-code/getUnlimitedQRCode.html
   *
   * @param sceneId 场景值 ID（最多 32 个可见字符）
   * @param page 扫码后跳转的页面路径（必须为已发布小程序版本中存在的路径，不带 / 前缀；调用方必须显式给出）
   * @returns 小程序码图片 Buffer
   */
  async generateMiniProgramCode(sceneId: string, page: string): Promise<Buffer> {
    const accessToken = await this.getAccessToken();

    // 构建请求参数
    const requestBody = {
      scene: sceneId, // 场景值 ID（最多 32 个可见字符）
      page, // 扫码后跳转的页面（必须与 app.json 中的路径一致）
      width: 430, // 小程序码宽度
      auto_color: false,
      line_color: { r: 0, g: 0, b: 0 },
      is_hyaline: false, // 不透明背景
    };

    const url = `https://api.weixin.qq.com/wxa/getwxacodeunlimit?access_token=${accessToken}`;

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(requestBody),
      });

      // 检查是否返回错误（微信会在 body 中返回 JSON 错误信息）
      const contentType = response.headers.get('content-type');
      if (contentType && contentType.includes('application/json')) {
        const errorData = await response.json();
        throw new Error(`生成小程序码失败: ${errorData.errmsg} (errcode: ${errorData.errcode})`);
      }

      // 返回二进制图片数据
      const arrayBuffer = await response.arrayBuffer();
      this.logger.log(`成功生成小程序码，大小: ${arrayBuffer.byteLength} bytes`);
      return Buffer.from(arrayBuffer);
    } catch (error) {
      this.logger.error('生成小程序码失败', error);
      throw error;
    }
  }

  // ============================================================
  // 发货信息管理服务（order_shipping）
  // 文档: https://developers.weixin.qq.com/miniprogram/dev/platform-capabilities/business-capabilities/order-shipping/order-shipping.html
  // ============================================================

  /** 统一 POST api.weixin.qq.com 并解析 JSON；token 失效（40001/42001）时强制刷新重试一次 */
  private async postApi(path: string, accessToken: string, body: unknown): Promise<any> {
    const call = (token: string) =>
      fetch(`https://api.weixin.qq.com${path}?access_token=${token}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) => r.json());

    let data = await call(accessToken);
    if (data.errcode === 40001 || data.errcode === 42001) {
      // 缓存 token 被外部失效（其他消费者刷新/手动重置），强制刷新后重试一次
      this.accessTokenCache = undefined;
      this.accessTokenExpiresAt = undefined;
      data = await call(await this.getAccessToken());
    }
    return data;
  }

  /**
   * 发货信息录入（upload_shipping_info）：统一发货 + 实体物流。
   * 微信侧已发货时返回 already_shipped（10060002/10060003，重试时用于幂等收敛）。
   */
  async uploadShippingInfo(payload: {
    transactionId: string;
    openid: string;
    trackingNo: string;
    expressCompany: string;
    itemDesc: string;
    receiverContact?: string;
    /** 物流模式：1 实体物流（默认）｜4 用户自提（门店到店交付） */
    logisticsType?: number;
  }): Promise<UploadShippingResult> {
    const accessToken = await this.getAccessToken();
    const shipping: Record<string, unknown> = {
      tracking_no: payload.trackingNo,
      express_company: payload.expressCompany,
      item_desc: payload.itemDesc,
    };
    if (payload.receiverContact) {
      shipping.contact = { receiver_contact: payload.receiverContact };
    }

    try {
      const data = await this.postApi('/wxa/sec/order/upload_shipping_info', accessToken, {
        order_key: { order_number_type: 2, transaction_id: payload.transactionId },
        logistics_type: payload.logisticsType ?? 1, // 实体物流（自提单传 4）
        delivery_mode: 1, // 统一发货
        shipping_list: [shipping],
        upload_time: formatRfc3339Cst(new Date()),
        payer: { openid: payload.openid },
      });

      if (data.errcode === 10060002 || data.errcode === 10060003) {
        this.logger.warn(`微信侧已发货（errcode: ${data.errcode}），视为上报成功`);
        return 'already_shipped';
      }
      if (data.errcode !== 0) {
        throw new Error(`上报发货信息失败: ${data.errmsg} (errcode: ${data.errcode})`);
      }
      return 'ok';
    } catch (error) {
      this.logger.error('upload_shipping_info 调用失败', error);
      throw error;
    }
  }

  /**
   * 查询微信侧发货状态（get_order）。
   * 返回 order_state：1待发货/2已发货/3确认收货/4交易完成/5已退款/6资金待结算；查询失败返回 null。
   */
  async getOrderShippingState(transactionId: string): Promise<number | null> {
    try {
      const accessToken = await this.getAccessToken();
      const data = await this.postApi('/wxa/sec/order/get_order', accessToken, {
        transaction_id: transactionId,
      });
      if (data.errcode !== 0) {
        this.logger.warn(`查询微信发货状态失败: ${data.errmsg} (errcode: ${data.errcode})`);
        return null;
      }
      return data.order?.order_state ?? null;
    } catch (error) {
      this.logger.error('get_order 调用失败', error);
      return null;
    }
  }

  /**
   * 获取微信运力列表（get_delivery_list）：快递公司编码表，内存缓存 24h。
   * API 失败时降级为常用快递兜底列表，保证发货表单可用。
   */
  async getDeliveryList(): Promise<DeliveryOption[]> {
    if (this.deliveryListCache && this.deliveryListCache.expiresAt > Date.now()) {
      return this.deliveryListCache.data;
    }
    try {
      const accessToken = await this.getAccessToken();
      const data = await this.postApi(
        '/cgi-bin/express/delivery/open_msg/get_delivery_list',
        accessToken,
        {},
      );
      if (data.errcode !== 0) {
        throw new Error(`${data.errmsg} (errcode: ${data.errcode})`);
      }
      const list: DeliveryOption[] = (data.delivery_list ?? [])
        .map((d: { delivery_id: string; delivery_name: string }) => ({
          id: d.delivery_id,
          name: d.delivery_name,
        }))
        .filter((d: DeliveryOption) => d.id && d.name);
      if (!list.length) throw new Error('运力列表为空');
      this.deliveryListCache = { data: list, expiresAt: Date.now() + 24 * 3600 * 1000 };
      return list;
    } catch (error) {
      this.logger.error('获取微信运力列表失败，使用常用快递兜底', error);
      return COMMON_DELIVERY_LIST;
    }
  }

  /**
   * 设置发货/确认收货消息的点击跳转路径（set_msg_jump_path）。
   * 幂等，进程内只调一次；失败仅记录日志（不影响主流程）。
   */
  async setMsgJumpPath(path: string = 'pages/order/list'): Promise<void> {
    if (this.msgJumpPathSet) return;
    try {
      const accessToken = await this.getAccessToken();
      const data = await this.postApi('/wxa/sec/order/set_msg_jump_path', accessToken, { path });
      if (data.errcode !== 0) {
        throw new Error(`${data.errmsg} (errcode: ${data.errcode})`);
      }
      this.msgJumpPathSet = true;
      this.logger.log(`发货消息跳转路径已设置: ${path}`);
    } catch (error) {
      this.logger.error('set_msg_jump_path 调用失败（不影响业务）', error);
    }
  }

  /** 查询小程序是否已开通发货信息管理服务（is_trade_managed）；查询失败返回 null */
  async isTradeManaged(): Promise<boolean | null> {
    try {
      const accessToken = await this.getAccessToken();
      const data = await this.postApi('/wxa/sec/order/is_trade_managed', accessToken, {
        appid: this.appId,
      });
      if (data.errcode !== 0) {
        this.logger.warn(`查询发货信息管理开通状态失败: ${data.errmsg} (errcode: ${data.errcode})`);
        return null;
      }
      return data.is_trade_managed === true;
    } catch (error) {
      this.logger.error('is_trade_managed 调用失败', error);
      return null;
    }
  }

  // ============================================================
  // 小程序订阅消息（subscribe/send）—— 一次性订阅触达（券到账提醒，二期 item 43）
  // ============================================================

  /**
   * 发送订阅消息（一次性模板，须用户已授权才可送达）。
   * errcode≠0 一律返回 ok=false 不抛错：43101（用户未授权/授权耗尽）、47003（模板参数
   * 不匹配）等都是调用方可降级的预期场景；仅网络异常向上抛。
   * 文档: https://developers.weixin.qq.com/miniprogram/dev/OpenApiDoc/mp-message-management/subscribe-message/sendMessage.html
   */
  async sendSubscribeMessage(
    touser: string,
    templateId: string,
    data: Record<string, { value: string }>,
    page?: string,
  ): Promise<SubscribeSendResult> {
    const accessToken = await this.getAccessToken();
    const body: Record<string, unknown> = { touser, template_id: templateId, data };
    if (page) body.page = page;
    const result = await this.postApi('/cgi-bin/message/subscribe/send', accessToken, body);
    if (result.errcode !== 0) {
      this.logger.warn(
        `订阅消息发送失败（调用方降级）touser=${touser}: ${result.errmsg} (errcode: ${result.errcode})`,
      );
      return { ok: false, errcode: result.errcode, errmsg: result.errmsg };
    }
    return { ok: true };
  }
}

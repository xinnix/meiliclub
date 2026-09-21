import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Inject } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import { Wechatpay, Formatter, Aes, Rsa } from 'wechatpay-axios-plugin';
import { SettingsService } from '../../settings/settings.service';

/**
 * 微信支付服务（V3 API - 使用 wechatpay-axios-plugin）
 *
 * 功能：
 * - JSAPI 下单（小程序支付）
 * - 生成小程序支付参数
 * - 处理支付回调通知
 * - 发起退款
 * - 处理退款回调通知
 * - 查询订单状态
 *
 * 配置要求（可在管理后台「平台参数 → 微信支付」填写，保存后自动重建 SDK，无需重启）：
 * - WX_PAY_APP_ID: 小程序 AppID（必须与商家小程序 appid 一致，JSAPI 支付的 openid 才有效）
 * - WX_PAY_MCH_ID: 商户号
 * - WX_PAY_API_KEY: API v3 密钥
 * - WX_PAY_SERIAL_NO: 商户 API 证书序列号
 * - WX_PAY_PRIVATE_KEY_PEM: 商户私钥 PEM 内容（推荐，免拷贝证书文件）；
 *   或 WX_PAY_PRIVATE_KEY_PATH: 商户私钥文件路径（兼容旧部署）
 * - WX_PAY_PUBLIC_KEY_ID: 微信支付公钥 ID（2024年Q3新增，推荐）
 * - WX_PAY_PUBLIC_KEY_PEM / WX_PAY_PUBLIC_KEY_PATH: 微信支付公钥（内容优先）
 * - WX_PAY_NOTIFY_URL: 支付回调通知 URL（未配置时由 PUBLIC_API_URL 派生）
 *
 * 注意：
 * - 2024年Q3起，微信支付官方推荐使用「微信支付公钥」替代「平台证书」
 * - 新商户仅需配置 WX_PAY_PUBLIC_KEY_ID 和 WX_PAY_PUBLIC_KEY_PEM
 */
@Injectable()
export class WechatPayService implements OnModuleInit {
  private readonly logger = new Logger(WechatPayService.name);
  private wxpay: Wechatpay | null = null;
  private isConfigured = false;
  /** 已加载的配置版本；平台参数保存后 version 递增，触发 SDK 重建 */
  private cfgVersion = -1;

  // 以下配置在 ensureSdk() 中读取（懒初始化，支持平台参数页热更新）
  private appId = '';
  private mchId = '';
  private apiKey = '';
  private serialNo = '';
  private privateKeyPath = '';
  private privateKeyPem = '';
  private publicKeyId = '';
  private publicKeyPath = '';
  private notifyUrl = '';
  private refundNotifyUrl = '';
  private sandbox = false;

  constructor(
    private configService: ConfigService,
    @Inject(SettingsService) private settings: SettingsService,
  ) {}

  onModuleInit() {
    // 启动时预初始化，配置缺失仅告警不阻断；
    // 部署者在平台参数页补填后保存，SDK 自动重建。
    this.ensureSdk();
  }

  /**
   * 懒初始化：配置版本变化时重读全部 WX_PAY_* 并重建 Wechatpay 实例。
   */
  private ensureSdk(): void {
    const version = this.settings.getVersion();
    if (this.cfgVersion === version) return;
    this.cfgVersion = version;

    this.isConfigured = false;
    this.wxpay = null;

    this.appId = this.configService.get<string>('WX_PAY_APP_ID') || '';
    this.mchId = this.configService.get<string>('WX_PAY_MCH_ID') || '';
    this.apiKey = this.configService.get<string>('WX_PAY_API_KEY') || '';
    this.serialNo = this.configService.get<string>('WX_PAY_SERIAL_NO') || '';
    this.privateKeyPath = this.configService.get<string>('WX_PAY_PRIVATE_KEY_PATH') || '';
    this.privateKeyPem = this.configService.get<string>('WX_PAY_PRIVATE_KEY_PEM') || '';
    this.publicKeyId = this.configService.get<string>('WX_PAY_PUBLIC_KEY_ID') || '';
    this.publicKeyPath = this.configService.get<string>('WX_PAY_PUBLIC_KEY_PATH') || '';
    this.notifyUrl = this.configService.get<string>('WX_PAY_NOTIFY_URL') || '';
    this.refundNotifyUrl =
      this.configService.get<string>('WX_PAY_REFUND_NOTIFY_URL') || this.notifyUrl;
    this.sandbox = this.configService.get<string>('WX_PAY_SANDBOX') === 'true';

    if (!this.appId || !this.mchId || !this.apiKey || !this.serialNo) {
      this.logger.warn(
        '微信支付配置不完整（缺少 WX_PAY_APP_ID / WX_PAY_MCH_ID / WX_PAY_API_KEY / WX_PAY_SERIAL_NO），可在管理后台「系统设置 → 平台参数 → 微信支付」填写，保存后即时生效',
      );
      return;
    }

    const privateKey = this.resolvePrivateKey();
    if (!privateKey) {
      this.logger.warn(
        `微信支付商户私钥不可用（未粘贴 PEM 内容且文件不存在: ${this.privateKeyPath}）`,
      );
      return;
    }

    // 微信支付公钥模式（推荐）
    const publicKey = this.resolvePublicKey();
    const publicKeyId = this.publicKeyId;

    if (publicKey && publicKeyId) {
      this.wxpay = new Wechatpay({
        mchid: this.mchId,
        serial: this.serialNo,
        privateKey: privateKey,
        certs: {
          [publicKeyId]: publicKey, // 微信支付公钥
        },
      });

      this.isConfigured = true;
      this.logger.log(
        `微信支付 V3 初始化成功 | 商户号: ${this.mchId} | 沙箱: ${this.sandbox} | 验签模式: 微信支付公钥（推荐）`,
      );
    } else {
      this.logger.warn(
        '未配置微信支付公钥（WX_PAY_PUBLIC_KEY_ID / WX_PAY_PUBLIC_KEY_PEM），支付功能将不可用',
      );
      return;
    }
  }

  /**
   * 商户私钥：优先平台参数页粘贴的 PEM 内容，回落证书文件路径
   */
  private resolvePrivateKey(): string | Buffer | null {
    if (this.privateKeyPem && this.privateKeyPem.includes('PRIVATE KEY')) {
      return this.privateKeyPem;
    }
    return this.readPrivateKey();
  }

  /**
   * 微信支付公钥：优先 PEM 内容，回落文件路径
   */
  private resolvePublicKey(): string | Buffer | null {
    const pem = this.configService.get<string>('WX_PAY_PUBLIC_KEY_PEM') || '';
    if (pem && pem.includes('PUBLIC KEY')) {
      return pem;
    }
    return this.readPublicKey();
  }

  /**
   * 读取商户私钥文件
   */
  private readPrivateKey(): Buffer | null {
    try {
      const resolvedPath = path.resolve(this.privateKeyPath);
      if (!fs.existsSync(resolvedPath)) {
        return null;
      }
      return fs.readFileSync(resolvedPath);
    } catch (error) {
      this.logger.error('读取微信支付商户私钥失败', error);
      return null;
    }
  }

  /**
   * 读取微信支付公钥文件
   */
  private readPublicKey(): Buffer | null {
    try {
      if (!this.publicKeyPath) {
        return null;
      }
      const resolvedPath = path.resolve(this.publicKeyPath);
      if (!fs.existsSync(resolvedPath)) {
        return null;
      }
      return fs.readFileSync(resolvedPath);
    } catch (error) {
      this.logger.error('读取微信支付公钥失败', error);
      return null;
    }
  }

  /**
   * 检查支付是否已配置（入口统一懒重建 SDK）
   */
  private ensureConfigured() {
    this.ensureSdk();
    if (!this.isConfigured || !this.wxpay) {
      throw new Error('微信支付未配置，请在管理后台「系统设置 → 平台参数 → 微信支付」完成配置');
    }
  }

  /**
   * JSAPI 下单（小程序支付）
   *
   * @param params.amount 金额，单位：分（与 Order.totalAmountFen 对齐）
   * @returns prepay_id
   */
  async createOrder(params: {
    orderId: string;
    orderNo: string;
    amount: number;
    description: string;
    openid: string;
  }): Promise<string> {
    this.ensureConfigured();

    const { orderId, orderNo, amount, description, openid } = params;

    this.logger.log(
      `创建支付订单: ${orderNo}, 金额: ${amount}分, openid: ${openid.slice(0, 8)}...`,
    );

    try {
      const { data } = await this.wxpay!.v3.pay.transactions.jsapi.post({
        appid: this.appId,
        mchid: this.mchId,
        description,
        out_trade_no: orderNo,
        notify_url: this.notifyUrl,
        amount: {
          total: amount, // 微信支付金额单位为分，调用方传入的已是分
          currency: 'CNY',
        },
        payer: {
          openid,
        },
        attach: orderId, // 附加数据，回调时原样返回
      });

      const prepayId = (data as any).prepay_id;
      this.logger.log(`预支付订单创建成功: ${prepayId}`);

      return prepayId;
    } catch (error: any) {
      this.logger.error('创建支付订单失败', error.response?.data || error);
      throw new Error(`创建支付订单失败: ${error.response?.data?.message || error.message}`);
    }
  }

  /**
   * 生成小程序调起支付所需的参数
   *
   * @param prepayId 预支付订单 ID
   * @returns 小程序 wx.requestPayment 所需参数
   */
  getPayParams(prepayId: string): {
    timeStamp: string;
    nonceStr: string;
    package: string;
    signType: string;
    paySign: string;
  } {
    this.ensureConfigured();

    // 使用 SDK 的工具类生成签名
    const appId = this.appId;
    const timeStamp = `${Formatter.timestamp()}`;
    const nonceStr = Formatter.nonce();
    const packageStr = `prepay_id=${prepayId}`;
    const signType = 'RSA';

    // 读取商户私钥用于签名（PEM 内容优先，回落证书文件路径）
    const privateKey = this.privateKeyPem.includes('PRIVATE KEY')
      ? Rsa.from(this.privateKeyPem, Rsa.KEY_TYPE_PRIVATE)
      : Rsa.from(`file://${path.resolve(this.privateKeyPath)}`, Rsa.KEY_TYPE_PRIVATE);

    // 生成签名
    const paySign = Rsa.sign(
      Formatter.joinedByLineFeed(appId, timeStamp, nonceStr, packageStr),
      privateKey,
    );

    return {
      timeStamp,
      nonceStr,
      package: packageStr,
      signType,
      paySign,
    };
  }

  /**
   * 处理支付回调通知
   *
   * @param body 回调请求体（原始 JSON 字符串）
   * @param headers 请求头（包含微信签名信息）
   * @returns 解密后的支付结果
   */
  async handleCallback(
    body: string,
    headers: {
      'wechatpay-timestamp'?: string;
      'wechatpay-nonce'?: string;
      'wechatpay-signature'?: string;
      'wechatpay-serial'?: string;
    },
  ): Promise<{
    success: boolean;
    orderId: string;
    orderNo: string;
    transactionId: string;
    amount: number;
    paidAt: Date;
  }> {
    this.ensureConfigured();

    // SDK 会自动验签，直接解析 JSON
    const notification = JSON.parse(body);
    const { resource } = notification;

    // 解密回调数据（使用 AES-256-GCM）
    const decrypted = Aes.AesGcm.decrypt(
      resource.ciphertext,
      this.apiKey,
      resource.nonce,
      resource.associated_data,
    );

    const payment = JSON.parse(decrypted.toString());

    this.logger.log(
      `支付回调: 订单 ${payment.out_trade_no}, 交易号 ${payment.transaction_id}, 状态 ${payment.trade_state}`,
    );

    if (payment.trade_state !== 'SUCCESS') {
      this.logger.warn(`支付未成功: ${payment.trade_state}`);
      throw new Error(`支付状态非成功: ${payment.trade_state}`);
    }

    return {
      success: true,
      orderId: payment.attach, // 创建订单时传入的 orderId
      orderNo: payment.out_trade_no,
      transactionId: payment.transaction_id,
      amount: payment.amount.total, // 分
      paidAt: new Date(payment.success_time),
    };
  }

  /**
   * 处理退款回调通知
   *
   * @param body 回调请求体（原始 JSON 字符串）
   * @param headers 请求头（包含微信签名信息）
   * @returns 解密后的退款结果
   */
  async handleRefundCallback(
    body: string,
    headers: {
      'wechatpay-timestamp'?: string;
      'wechatpay-nonce'?: string;
      'wechatpay-signature'?: string;
      'wechatpay-serial'?: string;
    },
  ): Promise<{
    orderId: string;
    orderNo: string;
    refundId: string;
    refundNo: string;
    refundStatus: string;
    refundedAt?: Date;
    amount: {
      total: number;
      refund: number;
      payerTotal: number;
      payerRefund: number;
    };
  }> {
    this.ensureConfigured();

    // SDK 会自动验签，直接解析 JSON
    const notification = JSON.parse(body);
    const { resource } = notification;

    this.logger.log(`退款回调通知: 类型 ${notification.event_type}, 摘要 ${notification.summary}`);

    // 解密回调数据（使用 AES-256-GCM）
    const decrypted = Aes.AesGcm.decrypt(
      resource.ciphertext,
      this.apiKey,
      resource.nonce,
      resource.associated_data,
    );

    const refund = JSON.parse(decrypted.toString());

    this.logger.log(
      `退款回调: 订单 ${refund.out_trade_no}, 退款单号 ${refund.out_refund_no}, 微信退款ID ${refund.refund_id}, 状态 ${refund.refund_status}`,
    );

    // 检查退款状态
    if (refund.refund_status !== 'SUCCESS') {
      this.logger.warn(`退款未成功: ${refund.refund_status}`);
      // 对于非成功状态，仍然返回数据，让业务层决定如何处理
    }

    return {
      orderId: refund.out_trade_no, // 订单号（需要业务层查询对应的订单ID）
      orderNo: refund.out_trade_no,
      refundId: refund.refund_id, // 微信退款单号
      refundNo: refund.out_refund_no, // 商户退款单号
      refundStatus: refund.refund_status, // SUCCESS, CLOSED, PROCESSING, ABNORMAL
      refundedAt: refund.success_time ? new Date(refund.success_time) : undefined,
      amount: {
        total: refund.amount.total, // 原订单金额（分）
        refund: refund.amount.refund, // 退款金额（分）
        payerTotal: refund.amount.payer_total, // 用户实际支付金额（分）
        payerRefund: refund.amount.payer_refund, // 用户退款金额（分）
      },
    };
  }

  /**
   * 发起退款
   *
   * @param params.totalAmount 原订单金额，单位：分
   * @param params.refundAmount 退款金额，单位：分
   */
  async refund(params: {
    orderNo: string;
    refundNo: string;
    totalAmount: number;
    refundAmount: number;
    reason?: string;
  }): Promise<string> {
    this.ensureConfigured();

    const { orderNo, refundNo, totalAmount, refundAmount, reason } = params;

    this.logger.log(`发起退款: 订单 ${orderNo}, 退款 ${refundAmount}分, 原因: ${reason}`);

    try {
      const { data } = await this.wxpay!.v3.refund.domestic.refunds.post({
        out_trade_no: orderNo,
        out_refund_no: refundNo,
        amount: {
          refund: refundAmount,
          total: totalAmount,
          currency: 'CNY',
        },
        reason: reason || '用户申请退款',
        notify_url: this.refundNotifyUrl, // 使用独立的退款回调地址
      });

      this.logger.log(`退款请求成功: 退款单号 ${refundNo}, 退款ID ${(data as any).refund_id}`);
      return (data as any).refund_id;
    } catch (error: any) {
      this.logger.error('退款请求失败', error.response?.data || error);
      throw new Error(`退款请求失败: ${error.response?.data?.message || error.message}`);
    }
  }

  /**
   * 查询订单支付状态
   */
  async queryOrder(orderNo: string): Promise<{
    status: 'SUCCESS' | 'NOTPAY' | 'CLOSED' | 'USERPAYING' | 'PAYERROR';
    transactionId?: string;
    paidAt?: Date;
  }> {
    this.ensureConfigured();

    this.logger.log(`查询订单支付状态: ${orderNo}`);

    try {
      const { data } = await this.wxpay!.v3.pay.transactions.outTradeNo[orderNo].get({
        params: {
          mchid: this.mchId,
        },
      });

      return {
        status: data.trade_state as any,
        transactionId: data.transaction_id,
        paidAt: data.success_time ? new Date(data.success_time) : undefined,
      };
    } catch (error: any) {
      this.logger.error('查询订单状态失败', error.response?.data || error);
      throw new Error(`查询订单状态失败: ${error.response?.data?.message || error.message}`);
    }
  }
}

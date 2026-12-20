import { Injectable, Logger, OnModuleInit, Inject } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import axios from 'axios';
import { Wechatpay, Formatter, Aes, Rsa } from 'wechatpay-axios-plugin';
import { SettingsService } from '../../settings/settings.service';
import { WechatPayPartnerClient } from './wechat-pay-partner-client.service';
import { normalizeCollectMode, type PayCollectMode } from './payee-routing';
import {
  verifyWechatpayWebhookSignature,
  WechatpayCallbackHeaders,
} from './wechat-webhook-signature';
import { canParsePrivateKey, normalizePemMaterial } from './wechat-pay-pem.util';

/** 微信支付 APIv3 网关（与 SDK 默认 baseURL 一致） */
const API_MCH_BASE_URL = 'https://api.mch.weixin.qq.com';

/**
 * 微信支付服务（V3 API - 使用 wechatpay-axios-plugin）
 *
 * 支持两种接入模式（平台参数 `WX_PAY_MODE`，保存后自动重建 SDK，无需重启）：
 * - `direct`（默认，存量部署零改动）：直连普通商户，使用 WX_PAY_MCH_ID / WX_PAY_API_KEY / 商户证书；
 * - `partner`：微信支付普通服务商模式，凭据复用「微信支付（服务商）」组的 WX_PAY_SP_*
 *   （由 WechatPayPartnerClient 统一消费），本服务用 WX_PAY_APP_ID（sp_appid）与
 *   WX_PAY_SUB_MCH_ID（特约商户号）发起服务商下单/退款/查单/关单。
 *
 * 功能：
 * - JSAPI 下单（小程序支付，直连 / 服务商双模式）
 * - 生成小程序支付参数
 * - 处理支付回调通知（含微信回调验签）
 * - 发起退款
 * - 处理退款回调通知（含微信回调验签）
 * - 查询 / 关闭订单
 *
 * 直连配置要求（可在管理后台「平台参数 → 微信支付」填写）：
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
 * 服务商模式额外配置：
 * - WX_PAY_SUB_MCH_ID: 特约商户号（必填，即品牌子公司在服务商下的收款商户号）
 * - WX_PAY_SUB_APP_ID: 特约子商户 AppID（选填；留空 = 方式 A，用 WX_PAY_APP_ID 作 sp_appid）
 * - WX_PAY_SP_*: 服务商凭据（「微信支付（服务商）」组）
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

  /** 接入模式：direct（直连普通商户）/ partner（普通服务商） */
  private mode: 'direct' | 'partner' = 'direct';

  // 以下配置在 ensureSdk() 中读取（懒初始化，支持平台参数页热更新）
  private appId = '';
  private mchId = '';
  private apiKey = '';
  private serialNo = '';
  private privateKeyPath = '';
  private privateKeyPem = '';
  private publicKeyId = '';
  private publicKeyPath = '';
  /** 微信支付公钥 PEM 内容（验签时按 serial 取用） */
  private publicKeyContent = '';
  private subMchId = '';
  private subAppId = '';
  private notifyUrl = '';
  private refundNotifyUrl = '';
  private sandbox = false;
  /** 平台证书（serial_no → PEM），自动下载后并入 certs，公钥/平台证书并存期均可验签 */
  private platformCerts: Record<string, string> = {};
  /** 平台证书拉取进行中标记（防拉取成功触发 SDK 重建后的重复拉取） */
  private fetchingCerts = false;

  constructor(
    @Inject(SettingsService) private settings: SettingsService,
    @Inject(WechatPayPartnerClient) private readonly partnerClient: WechatPayPartnerClient,
  ) {}

  onModuleInit() {
    // 启动时预初始化，配置缺失仅告警不阻断；
    // 部署者在平台参数页补填后保存，SDK 自动重建。
    this.ensureSdk();
  }

  /** 当前接入模式（direct / partner） */
  getMode(): 'direct' | 'partner' {
    this.ensureSdk();
    return this.mode;
  }

  /**
   * 当前收款特约商户号：partner 模式返回 WX_PAY_SUB_MCH_ID，direct 模式返回 null。
   * 供下单成功后写入 Order.paySubMchid 快照。
   */
  getActiveSubMchid(): string | null {
    this.ensureSdk();
    return this.mode === 'partner' ? this.subMchId || null : null;
  }

  /**
   * 订单收款方模式（平台参数 WX_PAY_COLLECT_MODE）：
   * BRAND（默认，品牌子公司统一收款）｜STORE（独立主体门店收款，非 partner 时由调用方回落 BRAND）。
   */
  getCollectMode(): PayCollectMode {
    return normalizeCollectMode(this.settings.get('WX_PAY_COLLECT_MODE'));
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

    this.appId = this.settings.get('WX_PAY_APP_ID') || '';
    this.mode =
      (this.settings.get('WX_PAY_MODE') || 'direct').trim().toLowerCase() === 'partner'
        ? 'partner'
        : 'direct';
    this.subMchId = (this.settings.get('WX_PAY_SUB_MCH_ID') || '').trim();
    this.subAppId = (this.settings.get('WX_PAY_SUB_APP_ID') || '').trim();
    this.notifyUrl = this.settings.get('WX_PAY_NOTIFY_URL') || '';
    this.refundNotifyUrl = this.settings.get('WX_PAY_REFUND_NOTIFY_URL') || this.notifyUrl;
    this.sandbox = this.settings.get('WX_PAY_SANDBOX') === 'true';

    if (this.mode === 'partner') {
      // 服务商模式：直连凭据整组不参与，凭据就绪性统一由 WechatPayPartnerClient 判定
      this.logger.log(
        `微信支付接入模式: partner（服务商）| sp_appid: ${this.appId || '未配置'} | sub_mchid: ${this.subMchId || '未配置'}${this.subAppId ? ` | sub_appid: ${this.subAppId}` : ''}`,
      );
      return;
    }

    this.mchId = this.settings.get('WX_PAY_MCH_ID') || '';
    this.apiKey = this.settings.get('WX_PAY_API_KEY') || '';
    this.serialNo = this.settings.get('WX_PAY_SERIAL_NO') || '';
    this.privateKeyPath = this.settings.get('WX_PAY_PRIVATE_KEY_PATH') || '';
    this.privateKeyPem = this.settings.get('WX_PAY_PRIVATE_KEY_PEM') || '';
    this.publicKeyId = this.settings.get('WX_PAY_PUBLIC_KEY_ID') || '';
    this.publicKeyPath = this.settings.get('WX_PAY_PUBLIC_KEY_PATH') || '';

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

    const keyCheck = canParsePrivateKey(privateKey);
    if (!keyCheck.ok) {
      this.logger.error(
        `微信支付商户私钥 PEM 无法解析（${keyCheck.reason}）：请确认值是多行 apiclient_key.pem 原文、不是单行 \\n 转义/带引号，且未使用加密私钥；已跳过微信支付直连初始化`,
      );
      this.wxpay = null;
      this.isConfigured = false;
      return;
    }

    // 微信支付公钥模式（推荐）
    const publicKey = this.resolvePublicKey();
    const publicKeyId = this.publicKeyId;
    this.publicKeyContent = publicKey ? publicKey.toString() : '';

    if (publicKey && publicKeyId) {
      try {
        this.wxpay = new Wechatpay({
          mchid: this.mchId,
          serial: this.serialNo,
          privateKey: privateKey,
          certs: {
            [publicKeyId]: publicKey, // 微信支付公钥
            ...this.platformCerts, // 平台证书（自动下载，与公钥并存）
          },
        });
      } catch (error: any) {
        const reason = String(error?.message ?? error)
          .split('\n')[0]
          .slice(0, 200);
        this.logger.error(
          `微信支付 V3 初始化失败（${reason}）：请检查私钥 PEM 与公钥/证书配置；已跳过微信支付直连初始化`,
        );
        this.wxpay = null;
        this.isConfigured = false;
        return;
      }

      this.isConfigured = true;
      const certCount = Object.keys(this.platformCerts).length;
      this.logger.log(
        `微信支付 V3 初始化成功 | 商户号: ${this.mchId} | 沙箱: ${this.sandbox} | 验签模式: 微信支付公钥${certCount > 0 ? ` + 平台证书(${certCount}张)` : '（平台证书待自动下载）'}`,
      );

      // 异步补拉平台证书（公钥切换过渡期内微信仍可能用平台证书签名响应）
      this.fetchPlatformCertificates(privateKey);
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
      return normalizePemMaterial(this.privateKeyPem, 'PRIVATE KEY') as string;
    }
    const content = this.readPrivateKey();
    return content ? normalizePemMaterial(content, 'PRIVATE KEY') : null;
  }

  /**
   * 微信支付公钥：优先 PEM 内容，回落文件路径
   */
  private resolvePublicKey(): string | Buffer | null {
    const pem = this.settings.get('WX_PAY_PUBLIC_KEY_PEM') || '';
    if (pem && pem.includes('PUBLIC KEY')) {
      return normalizePemMaterial(pem, 'PUBLIC KEY') as string;
    }
    const content = this.readPublicKey();
    return content ? normalizePemMaterial(content, 'PUBLIC KEY') : null;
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
   * 自动下载微信支付平台证书（GET /v3/certificates）
   *
   * 背景：存量商户开通「微信支付公钥」后有并存过渡期，微信侧 API 响应头
   * Wechatpay-Serial 仍可能返回平台证书序列号，certs 里只有公钥会报
   * 「Cannot found the serial(...)」验签失败。并入平台证书后两种 serial 均可验签。
   *
   * 不走 SDK 请求的原因：该接口响应本身由平台证书签名，SDK responseVerifier 会因
   * certs 缺平台证书而死锁；首次下载同样存在鸡生蛋问题（官方 CertificateDownloader
   * 亦不验签），传输安全由 TLS 保证。
   *
   * 下载成功后强制重建 SDK 并入平台证书；失败仅告警（公钥模式验签不受影响，
   * 商户平台完成公钥切换后也不再依赖平台证书）。
   */
  private async fetchPlatformCertificates(privateKey: string | Buffer): Promise<void> {
    if (this.fetchingCerts) return;
    this.fetchingCerts = true;
    try {
      const uri = '/v3/certificates';
      const timestamp = `${Formatter.timestamp()}`;
      const nonce = Formatter.nonce();
      const signature = Rsa.sign(Formatter.request('GET', uri, timestamp, nonce), privateKey);
      const authorization = Formatter.authorization(
        this.mchId,
        nonce,
        signature,
        timestamp,
        this.serialNo,
      );

      const res = await axios.get(`${API_MCH_BASE_URL}${uri}`, {
        headers: { Accept: 'application/json', Authorization: authorization },
        timeout: 10000,
      });

      const certs: Record<string, string> = {};
      for (const item of res.data?.data ?? []) {
        const { serial_no: certSerial, encrypt_certificate: enc } = item;
        certs[certSerial] = Aes.AesGcm.decrypt(
          enc.ciphertext,
          this.apiKey,
          enc.nonce,
          enc.associated_data,
        ).toString();
      }

      if (Object.keys(certs).length === 0) {
        this.logger.warn('微信支付平台证书下载返回为空，跳过并入');
        return;
      }

      this.platformCerts = certs;
      this.logger.log(`微信支付平台证书下载成功: ${Object.keys(certs).join(', ')}`);

      // 强制重建 SDK 使平台证书并入 certs（fetchingCerts 标记会挡住重建触发的重复拉取）
      this.cfgVersion = -1;
      this.ensureSdk();
    } catch (error: any) {
      this.logger.warn(
        '微信支付平台证书自动下载失败（公钥模式验签不受影响）',
        error.response?.data || error.message,
      );
    } finally {
      this.fetchingCerts = false;
    }
  }

  /**
   * 检查支付是否已配置（入口统一懒重建 SDK）
   */
  private ensureConfigured() {
    this.ensureSdk();
    if (this.mode === 'partner') {
      // 服务商模式：凭据由 WechatPayPartnerClient 判定，另校验本部署的下单维度配置
      this.partnerClient.ensureConfigured();
      if (!this.appId) {
        throw new Error(
          '微信支付服务商模式缺少 WX_PAY_APP_ID（sp_appid），请在管理后台「系统设置 → 平台参数 → 微信支付」完成配置',
        );
      }
      if (!this.subMchId) {
        throw new Error(
          '微信支付服务商模式缺少 WX_PAY_SUB_MCH_ID（特约商户号），请在管理后台「系统设置 → 平台参数 → 微信支付」完成配置',
        );
      }
      return;
    }
    if (!this.isConfigured || !this.wxpay) {
      throw new Error('微信支付未配置，请在管理后台「系统设置 → 平台参数 → 微信支付」完成配置');
    }
  }

  /**
   * 直连模式回调验签：按 Wechatpay-Serial 取微信支付公钥或平台证书；
   * 序列号未命中时按需补拉一次平台证书（防证书轮换后的首次回调验签失败）。
   */
  private async verifyDirectWebhookSignature(
    body: string,
    headers: WechatpayCallbackHeaders,
  ): Promise<void> {
    const privateKey = this.resolvePrivateKey();
    await verifyWechatpayWebhookSignature({
      rawBody: body,
      headers,
      resolveKey: (serial) => {
        if (this.publicKeyId && serial === this.publicKeyId && this.publicKeyContent) {
          return this.publicKeyContent;
        }
        return this.platformCerts[serial];
      },
      refetchKeys: async () => {
        if (privateKey) await this.fetchPlatformCertificates(privateKey);
      },
    });
  }

  /** 回调资源解密：partner 用服务商 APIv3 密钥，direct 用直连 APIv3 密钥 */
  private decryptCallbackResource<T>(resource: {
    ciphertext: string;
    nonce: string;
    associated_data?: string;
  }): T {
    if (this.mode === 'partner') {
      return this.partnerClient.decryptWebhookResource<T>(resource);
    }
    const decrypted = Aes.AesGcm.decrypt(
      resource.ciphertext,
      this.apiKey,
      resource.nonce,
      resource.associated_data,
    );
    return JSON.parse(decrypted.toString()) as T;
  }

  /** 回调验签：partner 用服务商公钥/平台证书，direct 用直连公钥/平台证书 */
  private async verifyCallbackSignature(
    body: string,
    headers: WechatpayCallbackHeaders,
  ): Promise<void> {
    if (this.mode === 'partner') {
      await this.partnerClient.verifyWebhookSignature(body, headers);
      return;
    }
    await this.verifyDirectWebhookSignature(body, headers);
  }

  /**
   * JSAPI 下单（小程序支付）
   *
   * @param params.amount 金额，单位：分（与 Order.totalAmountFen 对齐）
   * @param params.profitSharing 分账标识：本阶段仅显式传 true 才下发
   *   settle_info.profit_sharing（M6 真实分账引擎上线前调用方均不传）
   * @param params.subMchid 订单级收款特约商户号（partner 模式，门店独立收款时传门店商户号；
   *   缺省回落 WX_PAY_SUB_MCH_ID 品牌主商户号）
   * @returns prepay_id
   */
  async createOrder(params: {
    orderId: string;
    orderNo: string;
    amount: number;
    description: string;
    openid: string;
    profitSharing?: boolean;
    subMchid?: string;
  }): Promise<string> {
    this.ensureConfigured();

    const { orderId, orderNo, amount, description, openid } = params;

    this.logger.log(
      `创建支付订单: ${orderNo}, 金额: ${amount}分, openid: ${openid.slice(0, 8)}...`,
    );

    try {
      if (this.mode === 'partner') {
        const { wxpay, spMchId } = this.partnerClient.getClient();
        const subMchid = params.subMchid || this.subMchId;
        const body: Record<string, unknown> = {
          sp_appid: this.appId,
          sp_mchid: spMchId,
          sub_mchid: subMchid,
          description,
          out_trade_no: orderNo,
          notify_url: this.notifyUrl,
          amount: {
            total: amount, // 微信支付金额单位为分，调用方传入的已是分
            currency: 'CNY',
          },
          payer: this.subAppId ? { sub_openid: openid } : { sp_openid: openid },
          attach: orderId, // 附加数据，回调时原样返回
        };
        // 方式 B：子商户绑定独立 AppID 时下传 sub_appid（方式 A 不传）
        if (this.subAppId) body.sub_appid = this.subAppId;
        // 分账红线：仅显式开启才传 settle_info，默认资金直接进子商户可用余额
        if (params.profitSharing === true) {
          body.settle_info = { profit_sharing: true };
        }

        const { data } = await wxpay.v3.pay.partner.transactions.jsapi.post(body as any);
        const prepayId = (data as any).prepay_id;
        this.logger.log(`服务商预支付订单创建成功: ${prepayId} | sub_mchid: ${subMchid}`);
        return prepayId;
      }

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
   * direct 模式：appId = WX_PAY_APP_ID，直连商户私钥签名；
   * partner 模式：appId = WX_PAY_SUB_APP_ID || WX_PAY_APP_ID，服务商私钥签名
   * （微信官方 4012069855：服务商模式调起支付签名始终使用服务商私钥）。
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

    const partnerMode = this.mode === 'partner';
    const appId = partnerMode ? this.subAppId || this.appId : this.appId;
    const timeStamp = `${Formatter.timestamp()}`;
    const nonceStr = Formatter.nonce();
    const packageStr = `prepay_id=${prepayId}`;
    const signType = 'RSA';

    // 读取商户私钥用于签名：partner 用服务商私钥；direct 优先 PEM 内容、回落证书文件路径
    const privateKey = partnerMode
      ? this.partnerClient.getPrivateKey()
      : (() => {
          const resolved = this.resolvePrivateKey();
          if (!resolved) {
            throw new Error('微信支付商户私钥不可用，请检查 WX_PAY_PRIVATE_KEY_PEM / 路径配置');
          }
          return Rsa.from(resolved, Rsa.KEY_TYPE_PRIVATE);
        })();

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
   * 处理支付回调通知（验签 + 解密 + 服务商商户号校验）
   *
   * @param body 回调请求体（原始 JSON 字符串）
   * @param headers 请求头（包含微信签名信息）
   * @returns 解密后的支付结果（partner 模式额外返回收款 subMchid）
   */
  async handleCallback(
    body: string,
    headers: WechatpayCallbackHeaders,
  ): Promise<{
    success: boolean;
    orderId: string;
    orderNo: string;
    transactionId: string;
    amount: number;
    paidAt: Date;
    subMchid?: string;
  }> {
    this.ensureConfigured();

    // 验签失败直接抛错（Controller 返回非 200 让微信重试，伪造回调拒收）
    await this.verifyCallbackSignature(body, headers);

    const notification = JSON.parse(body);
    const { resource } = notification;
    if (!resource?.ciphertext) {
      throw new Error('微信支付回调缺少 resource 密文');
    }

    // 解密回调数据（AES-256-GCM）
    const payment = this.decryptCallbackResource<any>(resource);

    this.logger.log(
      `支付回调: 订单 ${payment.out_trade_no}, 交易号 ${payment.transaction_id}, 状态 ${payment.trade_state}`,
    );

    // 服务商模式：仅核验服务商商户号；收款特约商户号（可能为门店商户号）由业务层按订单快照
    // （Order.paySubMchid）权威核验后入账
    if (this.mode === 'partner') {
      const spMchId = this.partnerClient.getSpMchId();
      if (payment.sp_mchid !== spMchId) {
        throw new Error(
          `支付回调服务商商户号不匹配（回调 ${payment.sp_mchid} ≠ 配置 ${spMchId}），拒绝入账`,
        );
      }
    }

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
      ...(this.mode === 'partner' ? { subMchid: payment.sub_mchid as string } : {}),
    };
  }

  /**
   * 处理退款回调通知（验签 + 解密）
   *
   * partner 模式不再做固定 sub_mchid 全局比对（门店独立收款回调为门店商户号），
   * 返回值携带回调 sub_mchid，由业务层（orderService.handleRefundCallback）按订单快照核验。
   *
   * @param body 回调请求体（原始 JSON 字符串）
   * @param headers 请求头（包含微信签名信息）
   * @returns 解密后的退款结果（partner 模式额外返回 subMchid）
   */
  async handleRefundCallback(
    body: string,
    headers: WechatpayCallbackHeaders,
  ): Promise<{
    orderId: string;
    orderNo: string;
    refundId: string;
    refundNo: string;
    refundStatus: string;
    refundedAt?: Date;
    subMchid?: string;
    amount: {
      total: number;
      refund: number;
      payerTotal: number;
      payerRefund: number;
    };
  }> {
    this.ensureConfigured();

    // 验签失败直接抛错拒收
    await this.verifyCallbackSignature(body, headers);

    const notification = JSON.parse(body);
    const { resource } = notification;
    if (!resource?.ciphertext) {
      throw new Error('微信退款回调缺少 resource 密文');
    }

    this.logger.log(`退款回调通知: 类型 ${notification.event_type}, 摘要 ${notification.summary}`);

    // 解密回调数据（AES-256-GCM）
    const refund = this.decryptCallbackResource<any>(resource);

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
      ...(this.mode === 'partner' ? { subMchid: refund.sub_mchid as string | undefined } : {}),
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
   * partner 模式必传 sub_mchid：优先取订单快照（order.paySubMchid），
   * 回落当前 WX_PAY_SUB_MCH_ID，防止切换商户号后历史订单退不了。
   *
   * @param params.totalAmount 原订单金额，单位：分
   * @param params.refundAmount 退款金额，单位：分
   * @param params.subMchid 订单收款特约商户号快照（partner 模式）
   */
  async refund(params: {
    orderNo: string;
    refundNo: string;
    totalAmount: number;
    refundAmount: number;
    reason?: string;
    subMchid?: string;
  }): Promise<string> {
    this.ensureConfigured();

    const { orderNo, refundNo, totalAmount, refundAmount, reason } = params;

    this.logger.log(`发起退款: 订单 ${orderNo}, 退款 ${refundAmount}分, 原因: ${reason}`);

    try {
      const body: Record<string, unknown> = {
        out_trade_no: orderNo,
        out_refund_no: refundNo,
        amount: {
          refund: refundAmount,
          total: totalAmount,
          currency: 'CNY',
        },
        reason: reason || '用户申请退款',
        notify_url: this.refundNotifyUrl, // 使用独立的退款回调地址
      };

      let wxpay: Wechatpay;
      if (this.mode === 'partner') {
        wxpay = this.partnerClient.getClient().wxpay;
        body.sub_mchid = params.subMchid || this.subMchidOrThrow();
      } else {
        wxpay = this.wxpay!;
      }

      const { data } = await wxpay.v3.refund.domestic.refunds.post(body as any);

      this.logger.log(`退款请求成功: 退款单号 ${refundNo}, 退款ID ${(data as any).refund_id}`);
      return (data as any).refund_id;
    } catch (error: any) {
      this.logger.error('退款请求失败', error.response?.data || error);
      throw new Error(`退款请求失败: ${error.response?.data?.message || error.message}`);
    }
  }

  /** partner 模式收款特约商户号（配置缺失时抛错，避免发出无 sub_mchid 的退款请求） */
  private subMchidOrThrow(): string {
    if (!this.subMchId) {
      throw new Error(
        '微信支付服务商模式缺少 WX_PAY_SUB_MCH_ID（特约商户号），无法发起退款/查单/关单',
      );
    }
    return this.subMchId;
  }

  /**
   * 查询订单支付状态
   *
   * @param options.subMchid 订单收款特约商户号快照（partner 模式优先使用）
   */
  async queryOrder(
    orderNo: string,
    options?: { subMchid?: string },
  ): Promise<{
    status: 'SUCCESS' | 'NOTPAY' | 'CLOSED' | 'USERPAYING' | 'PAYERROR';
    transactionId?: string;
    paidAt?: Date;
  }> {
    this.ensureConfigured();

    this.logger.log(`查询订单支付状态: ${orderNo}`);

    try {
      let data: any;
      if (this.mode === 'partner') {
        const { wxpay, spMchId } = this.partnerClient.getClient();
        const subMchid = options?.subMchid || this.subMchidOrThrow();
        ({ data } = await wxpay.v3.pay.partner.transactions.outTradeNo['{out_trade_no}'].get({
          params: { sp_mchid: spMchId, sub_mchid: subMchid },
          out_trade_no: orderNo,
        } as any));
      } else {
        ({ data } = await this.wxpay!.v3.pay.transactions.outTradeNo['{out_trade_no}'].get({
          params: {
            mchid: this.mchId,
          },
          out_trade_no: orderNo,
        } as any));
      }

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

  /**
   * 关闭订单（超时关单 / 取消支付场景）
   *
   * @param options.subMchid 订单收款特约商户号快照（partner 模式优先使用）
   */
  async closeOrder(orderNo: string, options?: { subMchid?: string }): Promise<void> {
    this.ensureConfigured();

    this.logger.log(`关闭订单: ${orderNo}`);

    try {
      if (this.mode === 'partner') {
        const { wxpay, spMchId } = this.partnerClient.getClient();
        const subMchid = options?.subMchid || this.subMchidOrThrow();
        await wxpay.v3.pay.partner.transactions.outTradeNo['{out_trade_no}'].close.post(
          { sp_mchid: spMchId, sub_mchid: subMchid },
          { out_trade_no: orderNo } as any,
        );
      } else {
        await this.wxpay!.v3.pay.transactions.outTradeNo['{out_trade_no}'].close.post(
          { mchid: this.mchId },
          { out_trade_no: orderNo } as any,
        );
      }
      this.logger.log(`订单关闭成功: ${orderNo}`);
    } catch (error: any) {
      this.logger.error('关闭订单失败', error.response?.data || error);
      throw new Error(`关闭订单失败: ${error.response?.data?.message || error.message}`);
    }
  }
}

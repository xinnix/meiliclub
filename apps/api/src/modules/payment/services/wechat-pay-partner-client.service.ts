import { Injectable, Logger, OnModuleInit, Inject } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import { createHash } from 'crypto';
import { gunzipSync } from 'zlib';
import axios from 'axios';
import { Wechatpay, Formatter, Aes, Rsa } from 'wechatpay-axios-plugin';
import { SettingsService } from '../../settings/settings.service';
import {
  verifyWechatpayWebhookSignature,
  WechatpayCallbackHeaders,
} from './wechat-webhook-signature';
import { canParsePrivateKey, normalizePemMaterial } from './wechat-pay-pem.util';
import {
  buildBrandProfitSharingRequestBody,
  buildBrandProfitSharingReturnBody,
  buildBrandProfitSharingUnfreezeBody,
  type BrandProfitSharingBillApplyResponse,
  type BrandProfitSharingMaxRatioResponse,
  type BrandProfitSharingRemainAmountResponse,
  type BrandProfitSharingRequestInput,
  type BrandProfitSharingResponse,
  type BrandProfitSharingReturnInput,
  type BrandProfitSharingReturnResponse,
  type BrandProfitSharingUnfreezeInput,
  type BrandProfitSharingUnfreezeResponse,
} from './brand-profit-sharing.payload';
import {
  buildStandardProfitSharingReceiverBody,
  buildStandardProfitSharingRequestBody,
  buildStandardProfitSharingReturnBody,
  buildStandardProfitSharingUnfreezeBody,
  type StandardProfitSharingMaxRatioResponse,
  type StandardProfitSharingReceiverInput,
  type StandardProfitSharingReceiverResponse,
  type StandardProfitSharingRequestInput,
  type StandardProfitSharingReturnInput,
  type StandardProfitSharingUnfreezeInput,
} from './standard-profit-sharing.payload';

/** 微信支付 APIv3 网关（与 SDK 默认 baseURL 一致） */
const API_MCH_BASE_URL = 'https://api.mch.weixin.qq.com';

/** 敏感字段加密（RSAES-OAEP-SHA1，微信支付敏感信息加密规范） */
const OAEP_PADDING = Rsa.RSA_PKCS1_OAEP_PADDING as unknown as number;

/** 微信支付 APIv3 业务错误（响应非 2xx；保留 HTTP 状态码与微信错误码供引擎落 lastErrorCode） */
export class WechatPayApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly rawResponse?: unknown,
  ) {
    super(message);
    this.name = 'WechatPayApiError';
  }
}

export interface BrandProfitSharingQueryInput {
  subMchid: string;
  transactionId: string;
  outOrderNo: string;
}

export interface BrandProfitSharingReturnQueryInput {
  subMchid: string;
  outReturnNo: string;
  outOrderNo?: string;
  orderId?: string;
}

export interface BrandProfitSharingBillApplyInput {
  billDate: string;
  subMchid?: string;
  tarType?: 'GZIP';
}

export interface BrandProfitSharingBillDownloadResult {
  text: string;
  sha1: string;
  sha256: string;
}

/**
 * 微信支付服务商公共客户端（`WX_PAY_SP_*` 唯一消费点）。
 *
 * 被支付（服务商模式下单/退款/查单/关单）、进件、连锁品牌分账三方共享：
 * - 按 SettingsService.getVersion() 懒初始化并热更新；
 * - 自动下载并合并服务商平台证书（公钥 + 平台证书双过渡期验签）；
 * - 提供微信回调验签、AES-256-GCM 解密、RSAES-OAEP 敏感字段加密。
 *
 * 构造期零外连：配置缺失仅告警，初始化只发生在 onModuleInit / 懒加载。
 */
@Injectable()
export class WechatPayPartnerClient implements OnModuleInit {
  private readonly logger = new Logger(WechatPayPartnerClient.name);
  private wxpay: Wechatpay | null = null;
  private isConfigured = false;
  /** 已加载的配置版本；平台参数保存后 version 递增，触发 SDK 重建 */
  private cfgVersion = -1;

  private spMchId = '';
  private apiKey = '';
  private serialNo = '';
  private privateKeyPath = '';
  private privateKeyPem = '';
  private publicKeyId = '';
  private publicKeyPath = '';
  private publicKeyPem = '';
  /** 平台证书（serial_no → PEM），自动下载；也作为敏感加密公钥的回落源 */
  private platformCerts: Record<string, string> = {};
  private fetchingCerts = false;

  constructor(@Inject(SettingsService) private settings: SettingsService) {}

  onModuleInit() {
    this.ensureSdk();
  }

  /** 懒初始化：配置版本变化时重读全部 WX_PAY_SP_* 并重建 Wechatpay 实例 */
  private ensureSdk(): void {
    const version = this.settings.getVersion();
    if (this.cfgVersion === version) return;
    this.cfgVersion = version;

    this.isConfigured = false;
    this.wxpay = null;

    this.spMchId = this.settings.get('WX_PAY_SP_MCH_ID') || '';
    this.apiKey = this.settings.get('WX_PAY_SP_API_KEY') || '';
    this.serialNo = this.settings.get('WX_PAY_SP_SERIAL_NO') || '';
    this.privateKeyPath = this.settings.get('WX_PAY_SP_PRIVATE_KEY_PATH') || '';
    this.privateKeyPem = this.settings.get('WX_PAY_SP_PRIVATE_KEY_PEM') || '';
    this.publicKeyId = this.settings.get('WX_PAY_SP_PUBLIC_KEY_ID') || '';
    this.publicKeyPath = this.settings.get('WX_PAY_SP_PUBLIC_KEY_PATH') || '';
    this.publicKeyPem = this.settings.get('WX_PAY_SP_PUBLIC_KEY_PEM') || '';

    if (!this.spMchId || !this.apiKey || !this.serialNo) {
      this.logger.warn(
        '微信支付服务商配置不完整（缺少 WX_PAY_SP_MCH_ID / WX_PAY_SP_API_KEY / WX_PAY_SP_SERIAL_NO），服务商模式支付与进件不可用',
      );
      return;
    }

    const privateKey = this.resolvePrivateKey();
    if (!privateKey) {
      this.logger.warn(
        `微信支付服务商私钥不可用（未粘贴 PEM 内容且文件不存在: ${this.privateKeyPath}）`,
      );
      return;
    }

    const keyCheck = canParsePrivateKey(privateKey);
    if (!keyCheck.ok) {
      this.logger.error(
        `微信支付服务商私钥 PEM 无法解析（${keyCheck.reason}）：请确认值是多行 apiclient_key.pem 原文、不是单行 \\n 转义/带引号，且未使用加密私钥；已跳过服务商支付初始化`,
      );
      this.wxpay = null;
      this.isConfigured = false;
      return;
    }

    const publicKey = this.resolvePublicKey();
    if (!publicKey || !this.publicKeyId) {
      this.logger.warn(
        '未配置服务商微信支付公钥（WX_PAY_SP_PUBLIC_KEY_ID / WX_PAY_SP_PUBLIC_KEY_PEM），服务商模式支付不可用',
      );
      return;
    }

    try {
      this.wxpay = new Wechatpay({
        mchid: this.spMchId,
        serial: this.serialNo,
        privateKey,
        certs: {
          [this.publicKeyId]: publicKey.toString(),
          ...this.platformCerts,
        },
      });
    } catch (error: any) {
      const reason = String(error?.message ?? error)
        .split('\n')[0]
        .slice(0, 200);
      this.logger.error(
        `微信支付服务商客户端初始化失败（${reason}）：请检查私钥 PEM 与公钥/证书配置；已跳过服务商支付初始化`,
      );
      this.wxpay = null;
      this.isConfigured = false;
      return;
    }
    this.isConfigured = true;
    this.logger.log(
      `微信支付服务商客户端初始化成功 | 服务商号: ${this.spMchId} | 验签模式: 微信支付公钥 + 平台证书(${Object.keys(this.platformCerts).length}张)`,
    );

    // 异步补拉平台证书（公钥切换过渡期内微信仍可能用平台证书签名响应）
    void this.fetchPlatformCertificates(privateKey);
  }

  private resolvePrivateKey(): string | Buffer | null {
    if (this.privateKeyPem && this.privateKeyPem.includes('PRIVATE KEY')) {
      return normalizePemMaterial(this.privateKeyPem, 'PRIVATE KEY') as string;
    }
    const content = this.readKeyFile(this.privateKeyPath, '服务商私钥');
    return content ? normalizePemMaterial(content, 'PRIVATE KEY') : null;
  }

  private resolvePublicKey(): string | Buffer | null {
    if (this.publicKeyPem && this.publicKeyPem.includes('PUBLIC KEY')) {
      return normalizePemMaterial(this.publicKeyPem, 'PUBLIC KEY') as string;
    }
    const content = this.readKeyFile(this.publicKeyPath, '微信支付公钥');
    return content ? normalizePemMaterial(content, 'PUBLIC KEY') : null;
  }

  private readKeyFile(p: string, label: string): Buffer | null {
    try {
      if (!p) return null;
      const resolvedPath = path.resolve(p);
      if (!fs.existsSync(resolvedPath)) return null;
      return fs.readFileSync(resolvedPath);
    } catch (error) {
      this.logger.error(`读取${label}文件失败`, error);
      return null;
    }
  }

  /**
   * 服务商平台证书自动下载（GET /v3/certificates，按服务商商户号维度）。
   * 该接口响应由平台证书签名、certs 尚缺时 SDK 验签会死锁，故不验签直连下载
   * （与官方 CertificateDownloader 同口径，传输安全由 TLS 保证）。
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
        this.spMchId,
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
        this.logger.warn('服务商平台证书下载返回为空，跳过并入');
        return;
      }

      this.platformCerts = certs;
      this.logger.log(`服务商平台证书下载成功: ${Object.keys(certs).join(', ')}`);

      // 强制重建 SDK 使平台证书并入 certs（fetchingCerts 标记挡住重建触发的重复拉取）
      this.cfgVersion = -1;
      this.ensureSdk();
    } catch (error: any) {
      this.logger.warn(
        '服务商平台证书自动下载失败（公钥模式验签不受影响）',
        error.response?.data || error.message,
      );
    } finally {
      this.fetchingCerts = false;
    }
  }

  /** 统一懒重建；未配置时抛错（服务商模式支付/进件的入口） */
  ensureConfigured(): Wechatpay {
    this.ensureSdk();
    if (!this.isConfigured || !this.wxpay) {
      throw new Error(
        '微信支付服务商未配置，请在管理后台「系统设置 → 平台参数 → 微信支付（服务商）」完成配置',
      );
    }
    return this.wxpay;
  }

  /** 服务商配置是否可用（体检 / 管理端状态展示用，不抛错） */
  isReady(): boolean {
    this.ensureSdk();
    return this.isConfigured;
  }

  getSpMchId(): string {
    this.ensureSdk();
    return this.spMchId;
  }

  /** 服务商私钥（PEM 内容或文件 Buffer），供小程序调起支付签名等场景复用 */
  getPrivateKey(): string | Buffer {
    this.ensureSdk();
    const privateKey = this.resolvePrivateKey();
    if (!privateKey) {
      throw new Error('微信支付服务商私钥不可用，请检查 WX_PAY_SP_PRIVATE_KEY_PEM / 路径配置');
    }
    return privateKey;
  }

  /** 供支付服务发起服务商 API 调用（下单/退款/查单/关单） */
  getClient(): {
    wxpay: Wechatpay;
    spMchId: string;
    apiKey: string;
    serialNo: string;
    privateKey: string | Buffer;
    certs: Record<string, string>;
  } {
    const wxpay = this.ensureConfigured();
    return {
      wxpay,
      spMchId: this.spMchId,
      apiKey: this.apiKey,
      serialNo: this.serialNo,
      privateKey: this.getPrivateKey(),
      certs: {
        ...(this.publicKeyId && this.resolvePublicKey()
          ? { [this.publicKeyId]: this.resolvePublicKey()!.toString() }
          : {}),
        ...this.platformCerts,
      },
    };
  }

  private verificationKey(serial: string): string | undefined {
    if (this.publicKeyId && serial === this.publicKeyId) {
      const publicKey = this.resolvePublicKey();
      if (publicKey) return publicKey.toString();
    }
    return this.platformCerts[serial];
  }

  /**
   * 微信支付回调验签（服务商模式）。
   * 序列号未命中时按需补拉一次平台证书（防证书轮换后的首次回调验签失败）。
   */
  async verifyWebhookSignature(rawBody: string, headers: WechatpayCallbackHeaders): Promise<void> {
    this.ensureSdk();
    await verifyWechatpayWebhookSignature({
      rawBody,
      headers,
      resolveKey: (serial) => this.verificationKey(serial),
      refetchKeys: async () => {
        const privateKey = this.resolvePrivateKey();
        if (privateKey) await this.fetchPlatformCertificates(privateKey);
      },
    });
  }

  /** 回调通知资源解密（AES-256-GCM，服务商 APIv3 密钥） */
  decryptWebhookResource<T>(resource: {
    ciphertext: string;
    nonce: string;
    associated_data?: string;
  }): T {
    this.ensureConfigured();
    const decrypted = Aes.AesGcm.decrypt(
      resource.ciphertext,
      this.apiKey,
      resource.nonce,
      resource.associated_data,
    );
    return JSON.parse(decrypted.toString()) as T;
  }

  /** 敏感加密公钥：优先微信支付公钥，回落最新平台证书 */
  private resolveEncryptKey(): { pem: string; serial: string } | null {
    this.ensureSdk();
    const publicKey = this.resolvePublicKey();
    if (publicKey && this.publicKeyId) {
      return { pem: publicKey.toString(), serial: this.publicKeyId };
    }
    const serials = Object.keys(this.platformCerts).sort();
    if (serials.length > 0) {
      const serial = serials[serials.length - 1];
      return { pem: this.platformCerts[serial], serial };
    }
    return null;
  }

  /**
   * 敏感字段加密（RSAES-OAEP-SHA1）。返回密文 + 应随请求携带的 Wechatpay-Serial。
   */
  encryptSensitive(plaintext: string): { ciphertext: string; serial: string } {
    const key = this.resolveEncryptKey();
    if (!key) {
      throw new Error('微信支付公钥/平台证书不可用，无法加密敏感字段');
    }
    const publicKey = Rsa.from(key.pem, Rsa.KEY_TYPE_PUBLIC);
    const ciphertext = Rsa.encrypt(String(plaintext), publicKey, OAEP_PADDING);
    return { ciphertext, serial: key.serial };
  }

  // ============================================
  // 连锁品牌分账 API 封装（服务商凭据 + 平台证书/公钥签名与敏感字段加密）
  // 仅调用官方「连锁品牌分账」API 族；每条请求统一 APIv3 签名 / 响应验签 / 错误码解析。
  // ============================================

  private async signedRequest<T>(
    method: 'GET' | 'POST',
    uriWithQuery: string,
    options?: {
      body?: unknown;
      headers?: Record<string, string>;
      /** 响应验签（默认 true；下载账单接口官方说明响应头不含签名，显式跳过） */
      verifyResponse?: boolean;
    },
  ): Promise<T> {
    this.ensureConfigured();
    const { spMchId, serialNo, privateKey } = this.getClient();
    const timestamp = `${Formatter.timestamp()}`;
    const nonce = Formatter.nonce();
    const bodyString = options?.body !== undefined ? JSON.stringify(options.body) : '';
    const message = `${method}\n${uriWithQuery}\n${timestamp}\n${nonce}\n${bodyString}\n`;
    const signature = Rsa.sign(message, privateKey);
    const authorization = Formatter.authorization(spMchId, nonce, signature, timestamp, serialNo);

    const headers: Record<string, string> = {
      Accept: 'application/json',
      Authorization: authorization,
      ...(bodyString ? { 'Content-Type': 'application/json' } : {}),
      ...(options?.headers ?? {}),
    };

    const res = await axios.request({
      method,
      url: `${API_MCH_BASE_URL}${uriWithQuery}`,
      headers,
      data: bodyString || undefined,
      timeout: 15000,
      responseType: 'text',
      transformResponse: [(raw) => raw],
      validateStatus: () => true,
    });

    const rawBody =
      typeof res.data === 'string' ? res.data : res.data ? JSON.stringify(res.data) : '';
    if (res.status < 200 || res.status >= 300) {
      let parsed: any = null;
      try {
        parsed = rawBody ? JSON.parse(rawBody) : null;
      } catch {
        parsed = null;
      }
      const code = parsed?.code || `HTTP_${res.status}`;
      const message = parsed?.message || `微信支付请求失败（HTTP ${res.status}）`;
      throw new WechatPayApiError(res.status, code, message, parsed ?? rawBody);
    }

    const responseHeaders = (res.headers ?? {}) as Record<string, string | undefined>;
    if (options?.verifyResponse !== false) {
      const serial = responseHeaders['wechatpay-serial'];
      await verifyWechatpayWebhookSignature({
        rawBody,
        headers: {
          'wechatpay-timestamp': responseHeaders['wechatpay-timestamp'],
          'wechatpay-nonce': responseHeaders['wechatpay-nonce'],
          'wechatpay-signature': responseHeaders['wechatpay-signature'],
          'wechatpay-serial': serial,
        },
        resolveKey: (s) => this.verificationKey(s),
        refetchKeys: async () => {
          const key = this.resolvePrivateKey();
          if (key) await this.fetchPlatformCertificates(key);
        },
      });
    }
    if (!rawBody) return {} as T;
    return JSON.parse(rawBody) as T;
  }

  /** 请求分账：POST /v3/brand/profitsharing/orders（receivers[].name 先 RSAES-OAEP 加密并带 Wechatpay-Serial） */
  async brandProfitSharingRequest(
    input: BrandProfitSharingRequestInput,
  ): Promise<BrandProfitSharingResponse> {
    let serial = '';
    const body = buildBrandProfitSharingRequestBody(input, (plaintext) => {
      const encrypted = this.encryptSensitive(plaintext);
      serial = encrypted.serial;
      return encrypted.ciphertext;
    });
    return this.signedRequest<BrandProfitSharingResponse>(
      'POST',
      '/v3/brand/profitsharing/orders',
      {
        body,
        headers: serial ? { 'Wechatpay-Serial': serial } : {},
      },
    );
  }

  /** 查询分账结果：GET /v3/brand/profitsharing/orders?sub_mchid=&transaction_id=&out_order_no= */
  async brandProfitSharingQuery(
    input: BrandProfitSharingQueryInput,
  ): Promise<BrandProfitSharingResponse> {
    const query = new URLSearchParams({
      sub_mchid: input.subMchid,
      transaction_id: input.transactionId,
      out_order_no: input.outOrderNo,
    }).toString();
    return this.signedRequest<BrandProfitSharingResponse>(
      'GET',
      `/v3/brand/profitsharing/orders?${query}`,
    );
  }

  /** 解冻剩余资金：POST /v3/brand/profitsharing/finish-order（文档口径，与请求分账使用不同 out_order_no） */
  async brandProfitSharingUnfreeze(
    input: BrandProfitSharingUnfreezeInput,
  ): Promise<BrandProfitSharingUnfreezeResponse> {
    return this.signedRequest<BrandProfitSharingUnfreezeResponse>(
      'POST',
      '/v3/brand/profitsharing/finish-order',
      { body: buildBrandProfitSharingUnfreezeBody(input) },
    );
  }

  /** 请求分账回退：POST /v3/brand/profitsharing/returnorders（同步返回 result） */
  async brandProfitSharingReturn(
    input: BrandProfitSharingReturnInput,
  ): Promise<BrandProfitSharingReturnResponse> {
    return this.signedRequest<BrandProfitSharingReturnResponse>(
      'POST',
      '/v3/brand/profitsharing/returnorders',
      { body: buildBrandProfitSharingReturnBody(input) },
    );
  }

  /** 查询分账回退结果：GET /v3/brand/profitsharing/returnorders */
  async brandProfitSharingReturnQuery(
    input: BrandProfitSharingReturnQueryInput,
  ): Promise<BrandProfitSharingReturnResponse> {
    const params: Record<string, string> = {
      sub_mchid: input.subMchid,
      out_return_no: input.outReturnNo,
    };
    if (input.orderId) params.order_id = input.orderId;
    if (input.outOrderNo) params.out_order_no = input.outOrderNo;
    const query = new URLSearchParams(params).toString();
    return this.signedRequest<BrandProfitSharingReturnResponse>(
      'GET',
      `/v3/brand/profitsharing/returnorders?${query}`,
    );
  }

  /** 查询订单剩余待分金额：GET /v3/brand/profitsharing/orders/{transaction_id}/amounts */
  async brandProfitSharingRemainAmount(
    transactionId: string,
  ): Promise<BrandProfitSharingRemainAmountResponse> {
    return this.signedRequest<BrandProfitSharingRemainAmountResponse>(
      'GET',
      `/v3/brand/profitsharing/orders/${encodeURIComponent(transactionId)}/amounts`,
    );
  }

  /** 查询最大分账比例：GET /v3/brand/profitsharing/brand-configs/{brand_mchid} */
  async brandProfitSharingMaxRatio(
    brandMchid: string,
  ): Promise<BrandProfitSharingMaxRatioResponse> {
    return this.signedRequest<BrandProfitSharingMaxRatioResponse>(
      'GET',
      `/v3/brand/profitsharing/brand-configs/${encodeURIComponent(brandMchid)}`,
    );
  }

  /**
   * 申请分账账单：GET /v3/profitsharing/bills
   * 注：该接口在官方文档「连锁品牌分账/API列表」下，路径为 /v3/profitsharing/bills（非 /v3/brand/ 前缀），按文档逐字实现。
   */
  async brandProfitSharingBillApply(
    input: BrandProfitSharingBillApplyInput,
  ): Promise<BrandProfitSharingBillApplyResponse> {
    const params: Record<string, string> = { bill_date: input.billDate };
    if (input.subMchid) params.sub_mchid = input.subMchid;
    if (input.tarType) params.tar_type = input.tarType;
    const query = new URLSearchParams(params).toString();
    return this.signedRequest<BrandProfitSharingBillApplyResponse>(
      'GET',
      `/v3/profitsharing/bills?${query}`,
    );
  }

  /**
   * 下载账单：对申请接口返回的 download_url 签名后 GET 下载。
   * 官方说明：下载响应头不含签名，跳过响应验签；按 hash_value 校验原始文件（gzip 先解压）完整性。
   */
  async brandProfitSharingBillDownload(
    downloadUrl: string,
    expected?: { hashType?: string; hashValue?: string },
  ): Promise<BrandProfitSharingBillDownloadResult> {
    this.ensureConfigured();
    const { spMchId, serialNo, privateKey } = this.getClient();
    const parsedUrl = new URL(downloadUrl);
    if (
      parsedUrl.hostname !== 'api.mch.weixin.qq.com' &&
      parsedUrl.hostname !== 'api2.mch.weixin.qq.com'
    ) {
      throw new Error(`拒绝下载非微信支付域名的账单地址: ${parsedUrl.hostname}`);
    }
    const uriWithQuery = `${parsedUrl.pathname}${parsedUrl.search}`;
    const timestamp = `${Formatter.timestamp()}`;
    const nonce = Formatter.nonce();
    const message = `GET\n${uriWithQuery}\n${timestamp}\n${nonce}\n\n`;
    const signature = Rsa.sign(message, privateKey);
    const authorization = Formatter.authorization(spMchId, nonce, signature, timestamp, serialNo);

    const res = await axios.request({
      method: 'GET',
      url: downloadUrl,
      headers: { Accept: '*/*', Authorization: authorization },
      timeout: 30000,
      responseType: 'arraybuffer',
      validateStatus: () => true,
    });
    if (res.status < 200 || res.status >= 300) {
      const text = Buffer.from(res.data ?? '').toString('utf8');
      throw new WechatPayApiError(
        res.status,
        `HTTP_${res.status}`,
        `下载账单失败（HTTP ${res.status}）`,
        text,
      );
    }
    let raw = Buffer.from(res.data ?? []);
    // 申请时要求 tar_type=GZIP：按 gzip 魔数判断并解压（原始账单以解压后内容计算摘要）
    if (raw.length >= 2 && raw[0] === 0x1f && raw[1] === 0x8b) {
      raw = gunzipSync(raw);
    }
    const sha1 = createHash('sha1').update(raw).digest('hex');
    const sha256 = createHash('sha256').update(raw).digest('hex');
    if (expected?.hashValue) {
      const algo = (expected.hashType || 'SHA1').toUpperCase();
      const actual = algo === 'SHA1' ? sha1 : sha256;
      if (actual.toLowerCase() !== expected.hashValue.toLowerCase()) {
        throw new Error(
          `账单文件摘要校验失败（${algo}）: 期望 ${expected.hashValue} 实际 ${actual}`,
        );
      }
    }
    return { text: raw.toString('utf8'), sha1, sha256 };
  }
  // ============================================
  // 普通服务商分账 API 封装（/v3/profitsharing/*）
  // 与连锁品牌分账共用服务商凭据、签名与敏感字段加密；
  // 差异集中在请求体（sub_mchid + unfreeze_unsplit）与路径。
  // ============================================

  /** 添加接收方：POST /v3/profitsharing/receivers/add（name 需 RSAES-OAEP 加密并带 Wechatpay-Serial） */
  async standardProfitSharingAddReceiver(
    input: StandardProfitSharingReceiverInput,
  ): Promise<StandardProfitSharingReceiverResponse> {
    let serial = '';
    const body = buildStandardProfitSharingReceiverBody(input, (plaintext) => {
      const encrypted = this.encryptSensitive(plaintext);
      serial = encrypted.serial;
      return encrypted.ciphertext;
    });
    return this.signedRequest<StandardProfitSharingReceiverResponse>(
      'POST',
      '/v3/profitsharing/receivers/add',
      {
        body,
        headers: serial ? { 'Wechatpay-Serial': serial } : {},
      },
    );
  }

  /** 请求分账：POST /v3/profitsharing/orders（name 加密 + unfreeze_unsplit） */
  async standardProfitSharingRequest(
    input: StandardProfitSharingRequestInput,
  ): Promise<BrandProfitSharingResponse> {
    let serial = '';
    const body = buildStandardProfitSharingRequestBody(input, (plaintext) => {
      const encrypted = this.encryptSensitive(plaintext);
      serial = encrypted.serial;
      return encrypted.ciphertext;
    });
    return this.signedRequest<BrandProfitSharingResponse>('POST', '/v3/profitsharing/orders', {
      body,
      headers: serial ? { 'Wechatpay-Serial': serial } : {},
    });
  }

  /** 查询分账结果：GET /v3/profitsharing/orders/{out_order_no}?sub_mchid=&transaction_id= */
  async standardProfitSharingQuery(
    input: BrandProfitSharingQueryInput,
  ): Promise<BrandProfitSharingResponse> {
    const query = new URLSearchParams({
      sub_mchid: input.subMchid,
      transaction_id: input.transactionId,
    }).toString();
    return this.signedRequest<BrandProfitSharingResponse>(
      'GET',
      `/v3/profitsharing/orders/${encodeURIComponent(input.outOrderNo)}?${query}`,
    );
  }

  /** 解冻剩余资金：POST /v3/profitsharing/orders/unfreeze */
  async standardProfitSharingUnfreeze(
    input: StandardProfitSharingUnfreezeInput,
  ): Promise<BrandProfitSharingUnfreezeResponse> {
    return this.signedRequest<BrandProfitSharingUnfreezeResponse>(
      'POST',
      '/v3/profitsharing/orders/unfreeze',
      { body: buildStandardProfitSharingUnfreezeBody(input) },
    );
  }

  /** 请求分账回退：POST /v3/profitsharing/return-orders */
  async standardProfitSharingReturn(
    input: StandardProfitSharingReturnInput,
  ): Promise<BrandProfitSharingReturnResponse> {
    return this.signedRequest<BrandProfitSharingReturnResponse>(
      'POST',
      '/v3/profitsharing/return-orders',
      { body: buildStandardProfitSharingReturnBody(input) },
    );
  }

  /** 查询分账回退结果：GET /v3/profitsharing/return-orders */
  async standardProfitSharingReturnQuery(
    input: BrandProfitSharingReturnQueryInput,
  ): Promise<BrandProfitSharingReturnResponse> {
    const params: Record<string, string> = {
      sub_mchid: input.subMchid,
      out_return_no: input.outReturnNo,
    };
    if (input.outOrderNo) params.out_order_no = input.outOrderNo;
    const query = new URLSearchParams(params).toString();
    return this.signedRequest<BrandProfitSharingReturnResponse>(
      'GET',
      `/v3/profitsharing/return-orders?${query}`,
    );
  }

  /** 查询最大分账比例：GET /v3/profitsharing/merchant-configs/{sub_mchid} */
  async standardProfitSharingMaxRatio(
    subMchid: string,
  ): Promise<StandardProfitSharingMaxRatioResponse> {
    return this.signedRequest<StandardProfitSharingMaxRatioResponse>(
      'GET',
      `/v3/profitsharing/merchant-configs/${encodeURIComponent(subMchid)}`,
    );
  }

  /** 申请分账账单：GET /v3/profitsharing/bills（普通服务商分账与连锁品牌分账同一路径） */
  async standardProfitSharingBillApply(
    input: BrandProfitSharingBillApplyInput,
  ): Promise<BrandProfitSharingBillApplyResponse> {
    return this.brandProfitSharingBillApply(input);
  }

  /** 下载分账账单（与连锁品牌分账复用同一实现） */
  async standardProfitSharingBillDownload(
    downloadUrl: string,
    expected?: { hashType?: string; hashValue?: string },
  ): Promise<BrandProfitSharingBillDownloadResult> {
    return this.brandProfitSharingBillDownload(downloadUrl, expected);
  }
}

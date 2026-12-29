import { Injectable, Logger, OnModuleInit, Inject } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import axios from 'axios';
import { Wechatpay, Formatter, Aes, Rsa, FormData } from 'wechatpay-axios-plugin';
import { SettingsService } from '../../settings/settings.service';
import {
  canParsePrivateKey,
  normalizePemMaterial,
} from '../../payment/services/wechat-pay-pem.util';
import { buildStandardProfitSharingReceiverBody } from '../../payment/services/standard-profit-sharing.payload';

/** 微信支付 APIv3 网关（与 SDK 默认 baseURL 一致） */
const API_MCH_BASE_URL = 'https://api.mch.weixin.qq.com';

/** 敏感字段加密后的返回/提交均走 RSAES-OAEP-SHA1（微信支付敏感信息加密规范） */
const OAEP_PADDING = Rsa.RSA_PKCS1_OAEP_PADDING as unknown as number;

/**
 * 微信支付服务商 API 网关（特约商户进件 apply4sub + 分账）。
 *
 * 与直连 WechatPayService 互相独立：凭据是服务商商户号一套（WX_PAY_SP_*，
 * 平台参数页「微信支付（服务商）」组，热更新生效）。直连实例不能复用的原因：
 * certs/私钥/serial 都是按商户号维度，进件与分账必须以服务商身份签名。
 *
 * 能力：
 * - 提交申请单 POST /v3/applyment4sub/applyment（敏感字段 RSA-OAEP 加密 + Wechatpay-Serial 头）
 * - 查询申请状态 GET /v3/apply4sub/sub-merchants/{applyment_id}
 * - 图片上传 POST /v3/merchant/media/upload（multipart，签名主体为 meta JSON——SDK decorator 约定）
 * - 添加连锁品牌分账接收方 POST /v3/brand/profitsharing/receivers/add
 * - 回调通知解密（AES-256-GCM，服务商 APIv3 密钥）
 * - 服务商平台证书自动下载（与直连同款鸡生蛋处理：不验签，TLS 保证传输安全）
 */
@Injectable()
export class WechatApplymentService implements OnModuleInit {
  private readonly logger = new Logger(WechatApplymentService.name);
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
  /** 平台证书（serial_no → PEM），自动下载；也作为敏感加密公钥的回落源 */
  private platformCerts: Record<string, string> = {};
  private fetchingCerts = false;

  constructor(@Inject(SettingsService) private settings: SettingsService) {}

  onModuleInit() {
    this.ensureSdk();
  }

  /** 懒初始化：配置版本变化时重读 WX_PAY_SP_* 并重建 Wechatpay 实例 */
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

    if (!this.spMchId || !this.apiKey || !this.serialNo) {
      this.logger.warn(
        '微信支付服务商配置不完整（缺少 WX_PAY_SP_MCH_ID / WX_PAY_SP_API_KEY / WX_PAY_SP_SERIAL_NO），商户进件不可用',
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
        `微信支付服务商私钥 PEM 无法解析（${keyCheck.reason}）：请确认值是多行 apiclient_key.pem 原文、不是单行 \\n 转义/带引号，且未使用加密私钥；已跳过商户进件初始化`,
      );
      this.wxpay = null;
      this.isConfigured = false;
      return;
    }

    const publicKey = this.resolvePublicKey();
    if (publicKey && this.publicKeyId) {
      try {
        this.wxpay = new Wechatpay({
          mchid: this.spMchId,
          serial: this.serialNo,
          privateKey,
          certs: {
            [this.publicKeyId]: publicKey,
            ...this.platformCerts,
          },
        });
      } catch (error: any) {
        const reason = String(error?.message ?? error)
          .split('\n')[0]
          .slice(0, 200);
        this.logger.error(
          `微信支付服务商进件客户端初始化失败（${reason}）：请检查私钥 PEM 与公钥/证书配置；已跳过商户进件初始化`,
        );
        this.wxpay = null;
        this.isConfigured = false;
        return;
      }
      this.isConfigured = true;
      this.logger.log(
        `微信支付服务商初始化成功 | 服务商号: ${this.spMchId} | 验签模式: 微信支付公钥 + 平台证书(${Object.keys(this.platformCerts).length}张)`,
      );
      this.fetchPlatformCertificates(privateKey);
    } else {
      this.logger.warn(
        '未配置微信支付公钥（WX_PAY_SP_PUBLIC_KEY_ID / WX_PAY_SP_PUBLIC_KEY_PEM），商户进件不可用',
      );
    }
  }

  private resolvePrivateKey(): string | Buffer | null {
    if (this.privateKeyPem && this.privateKeyPem.includes('PRIVATE KEY')) {
      return normalizePemMaterial(this.privateKeyPem, 'PRIVATE KEY') as string;
    }
    const content = this.readKeyFile(this.privateKeyPath, '服务商私钥');
    return content ? normalizePemMaterial(content, 'PRIVATE KEY') : null;
  }

  private resolvePublicKey(): string | Buffer | null {
    const pem = this.settings.get('WX_PAY_SP_PUBLIC_KEY_PEM') || '';
    if (pem && pem.includes('PUBLIC KEY')) {
      return normalizePemMaterial(pem, 'PUBLIC KEY') as string;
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
   * 与直连同款处理：该接口响应由平台证书签名、certs 尚缺会死锁，故不验签直连下载。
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

      if (Object.keys(certs).length === 0) return;

      this.platformCerts = certs;
      this.logger.log(`服务商平台证书下载成功: ${Object.keys(certs).join(', ')}`);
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

  private ensureConfigured() {
    this.ensureSdk();
    if (!this.isConfigured || !this.wxpay) {
      throw new Error(
        '微信支付服务商未配置，请在管理后台「系统设置 → 平台参数 → 微信支付（服务商）」完成配置',
      );
    }
    return this.wxpay!;
  }

  /** 敏感加密公钥：优先配置的微信支付公钥，回落最新平台证书 */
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

  /** 当前敏感加密公钥的序列号（Wechatpay-Serial 头取值）；不可用时抛错 */
  getSensitiveSerial(): string {
    const key = this.resolveEncryptKey();
    if (!key) throw new Error('微信支付公钥/平台证书不可用，无法加密敏感字段');
    return key.serial;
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

  /**
   * 回调通知资源解密（AES-256-GCM，服务商 APIv3 密钥）。
   * 注意：现有支付回调同样只解密不验签（TLS + 密钥隐式认证），保持同口径。
   */
  decryptNotifyResource(resource: {
    ciphertext: string;
    nonce: string;
    associated_data?: string;
  }): Record<string, unknown> {
    this.ensureConfigured();
    const decrypted = Aes.AesGcm.decrypt(
      resource.ciphertext,
      this.apiKey,
      resource.nonce,
      resource.associated_data,
    );
    return JSON.parse(decrypted.toString());
  }

  /**
   * 解密查询响应里 RSA 加密回传的敏感字段（付款户名等）。
   * 失败返回空串——展示层容忍缺省，不因解密失败丢整单状态。
   */
  decryptResponseField(ciphertext: string): string {
    try {
      const privateKey = this.resolvePrivateKey();
      if (!privateKey || !ciphertext) return '';
      return Rsa.decrypt(ciphertext, Rsa.from(privateKey, Rsa.KEY_TYPE_PRIVATE), OAEP_PADDING);
    } catch {
      return '';
    }
  }

  /**
   * 图片上传换 MediaID（POST /v3/merchant/media/upload）。
   * SDK multipart 约定：签名主体取 config.meta（decorator.js——meta JSON 作为报文签名体）。
   */
  async uploadImage(params: { buffer: Buffer; filename: string }): Promise<{ mediaId: string }> {
    const wxpay = this.ensureConfigured();

    const filename = path.basename(params.filename) || 'image.jpg';
    const meta = {
      filename,
      file_hash: crypto.createHash('sha1').update(params.buffer).digest('hex'),
    };

    const form = new FormData();
    form.append('file', params.buffer, filename);
    form.append('meta', JSON.stringify(meta));

    const contentType = (form.getHeaders() as Record<string, string>)['Content-Type'];
    try {
      const { data } = await wxpay.v3.merchant.media.upload.post(form, {
        meta,
        headers: { 'Content-Type': contentType },
      });
      return { mediaId: (data as any).media_id };
    } catch (error: any) {
      this.logger.error('图片上传微信媒体接口失败', error.response?.data || error.message);
      throw new Error(`图片上传失败: ${error.response?.data?.message || error.message}`);
    }
  }

  /**
   * 提交特约商户进件申请单。
   * @param body 完整 apply4sub 请求体（敏感字段须先经 encryptSensitive 加密）
   * @param serial 敏感加密所用公钥序列号（Wechatpay-Serial 头）
   * @returns 微信申请单号 applyment_id
   */
  async submitApplyment(params: {
    body: Record<string, unknown>;
    serial: string;
  }): Promise<{ applymentId: number }> {
    const wxpay = this.ensureConfigured();
    try {
      const { data } = await wxpay.v3.applyment4sub.applyment.post(params.body as any, {
        headers: { 'Wechatpay-Serial': params.serial },
      });
      const applymentId = Number((data as any).applyment_id);
      this.logger.log(
        `进件申请单提交成功: business_code=${(params.body as any).business_code}, applyment_id=${applymentId}`,
      );
      return { applymentId };
    } catch (error: any) {
      const resp = error.response?.data;
      this.logger.error('进件申请单提交失败', resp || error.message);
      throw new Error(
        `进件提交失败: ${resp?.message || error.message}${resp?.code ? ` (${resp.code})` : ''}`,
      );
    }
  }

  /**
   * 查询申请状态（GET /v3/apply4sub/sub-merchants/{applyment_id}）。
   * 实施注意：官方文档站该章混有电商收付通路径（/v3/ecommerce/applyments/...），
   * 特约商户进件的查询就是本路径，以商户平台「特约商户进件」章节为准。
   */
  async queryApplyment(params: {
    applymentId?: number;
    businessCode?: string;
  }): Promise<Record<string, any>> {
    const wxpay = this.ensureConfigured();
    try {
      if (params.applymentId) {
        const { data } = await wxpay.v3.apply4sub.subMerchants[String(params.applymentId)].get();
        return data as Record<string, any>;
      }
      const { data } = await wxpay.v3.apply4sub.subMerchants.get({
        params: { business_code: params.businessCode },
      });
      return data as Record<string, any>;
    } catch (error: any) {
      const resp = error.response?.data;
      this.logger.error('查询进件申请状态失败', resp || error.message);
      throw new Error(
        `查询申请状态失败: ${resp?.message || error.message}${resp?.code ? ` (${resp.code})` : ''}`,
      );
    }
  }

  /**
   * 添加连锁品牌分账接收方（POST /v3/brand/profitsharing/receivers/add，官方文档 4012467100）。
   * 前置：服务商平台与品牌主商户号已开通连锁品牌分账权限；未开通报 NO_AUTH。
   * 注意：按官方契约，`name`（type=MERCHANT_ID 时为商户全称）在此接口为明文传输，
   * 不进行 RSAES-OAEP 加密、也不携带 Wechatpay-Serial 头（与发起分账 orders 接口不同）。
   */
  async addBrandProfitSharingReceiver(params: {
    brandMchid: string;
    appid: string;
    account: string;
    name: string;
    relationType: string;
  }): Promise<void> {
    const wxpay = this.ensureConfigured();
    try {
      await wxpay.v3.brand.profitsharing.receivers.add.post({
        brand_mchid: params.brandMchid,
        appid: params.appid,
        type: 'MERCHANT_ID',
        account: params.account,
        name: params.name,
        relation_type: params.relationType,
      } as any);
      this.logger.log(
        `连锁品牌分账接收方添加成功: brand_mchid=${params.brandMchid} → account=${params.account} (${params.relationType})`,
      );
    } catch (error: any) {
      const resp = error.response?.data;
      this.logger.error('添加连锁品牌分账接收方失败', resp || error.message);
      throw new Error(
        `添加连锁品牌分账接收方失败: ${resp?.message || error.message}${resp?.code ? ` (${resp.code})` : ''}`,
      );
    }
  }

  /**
   * 添加普通服务商分账接收方（POST /v3/profitsharing/receivers/add）。
   * 官方契约：name（商户全称）必须 RSAES-OAEP 加密并携带 Wechatpay-Serial 头；
   * relation_type 为 11 枚举（CUSTOM 需带 custom_relation）；sub_mchid 为出资子商户号。
   */
  async addStandardProfitSharingReceiver(params: {
    subMchid: string;
    appid: string;
    subAppid?: string;
    account: string;
    name: string;
    relationType: string;
    customRelation?: string;
  }): Promise<void> {
    const wxpay = this.ensureConfigured();
    const encrypted = this.encryptSensitive(params.name);
    const body = buildStandardProfitSharingReceiverBody(
      {
        subMchid: params.subMchid,
        appid: params.appid,
        subAppid: params.subAppid,
        type: 'MERCHANT_ID',
        account: params.account,
        name: params.name,
        relationType: params.relationType,
        customRelation: params.customRelation,
      },
      () => encrypted.ciphertext,
    );
    try {
      await wxpay.v3.profitsharing.receivers.add.post(body as any, {
        headers: { 'Wechatpay-Serial': encrypted.serial },
      });
      this.logger.log(
        `普通服务商分账接收方添加成功: sub_mchid=${params.subMchid} → account=${params.account} (${params.relationType})`,
      );
    } catch (error: any) {
      const resp = error.response?.data;
      this.logger.error('添加普通服务商分账接收方失败', resp || error.message);
      throw new Error(
        `添加普通服务商分账接收方失败: ${resp?.message || error.message}${resp?.code ? ` (${resp.code})` : ''}`,
      );
    }
  }

  /** 服务商配置是否可用（admin 台账提示用，不抛错） */
  isReady(): boolean {
    this.ensureSdk();
    return this.isConfigured;
  }
}

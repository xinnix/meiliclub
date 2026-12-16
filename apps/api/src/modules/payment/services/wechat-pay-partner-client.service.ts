import { Injectable, Logger, OnModuleInit, Inject } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import axios from 'axios';
import { Wechatpay, Formatter, Aes, Rsa } from 'wechatpay-axios-plugin';
import { SettingsService } from '../../settings/settings.service';
import {
  verifyWechatpayWebhookSignature,
  WechatpayCallbackHeaders,
} from './wechat-webhook-signature';

/** 微信支付 APIv3 网关（与 SDK 默认 baseURL 一致） */
const API_MCH_BASE_URL = 'https://api.mch.weixin.qq.com';

/** 敏感字段加密（RSAES-OAEP-SHA1，微信支付敏感信息加密规范） */
const OAEP_PADDING = Rsa.RSA_PKCS1_OAEP_PADDING as unknown as number;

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

    const publicKey = this.resolvePublicKey();
    if (!publicKey || !this.publicKeyId) {
      this.logger.warn(
        '未配置服务商微信支付公钥（WX_PAY_SP_PUBLIC_KEY_ID / WX_PAY_SP_PUBLIC_KEY_PEM），服务商模式支付不可用',
      );
      return;
    }

    this.wxpay = new Wechatpay({
      mchid: this.spMchId,
      serial: this.serialNo,
      privateKey,
      certs: {
        [this.publicKeyId]: publicKey.toString(),
        ...this.platformCerts,
      },
    });
    this.isConfigured = true;
    this.logger.log(
      `微信支付服务商客户端初始化成功 | 服务商号: ${this.spMchId} | 验签模式: 微信支付公钥 + 平台证书(${Object.keys(this.platformCerts).length}张)`,
    );

    // 异步补拉平台证书（公钥切换过渡期内微信仍可能用平台证书签名响应）
    void this.fetchPlatformCertificates(privateKey);
  }

  private resolvePrivateKey(): string | Buffer | null {
    if (this.privateKeyPem && this.privateKeyPem.includes('PRIVATE KEY')) {
      return this.privateKeyPem;
    }
    return this.readKeyFile(this.privateKeyPath, '服务商私钥');
  }

  private resolvePublicKey(): string | Buffer | null {
    if (this.publicKeyPem && this.publicKeyPem.includes('PUBLIC KEY')) {
      return this.publicKeyPem;
    }
    return this.readKeyFile(this.publicKeyPath, '微信支付公钥');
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
}

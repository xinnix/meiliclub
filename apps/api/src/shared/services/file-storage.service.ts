import { Injectable, Logger, Scope, Inject } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as fs from 'fs/promises';
import * as pathModule from 'path';
import { SettingsService } from '../../modules/settings/settings.service';
const OSS = require('ali-oss');

// ============================================
// 文件存储接口
// ============================================

export interface UploadedFile {
  fieldname: string;
  originalname: string;
  encoding: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

export interface UploadResult {
  url: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
  path?: string;
}

export interface UploadCredentials {
  accessKeyId: string;
  accessKeySecret: string;
  securityToken: string;
  expiration: string;
  bucket: string;
  region: string;
  endpoint: string;
  policy: string;
  signature: string;
  xOssSignatureVersion: string;
  xOssCredential: string;
}

export interface IFileStorage {
  upload(file: UploadedFile, dirPath: string): Promise<UploadResult>;
  delete(filePath: string): Promise<void>;
  getSignedUrl(filePath: string, expiresIn?: number): Promise<string>;
  getUploadCredentials(dirPath: string): Promise<UploadCredentials>;
  /** 读回已上传文件（F5.1 知识文档导入解析用；相对路径） */
  readFile(filePath: string): Promise<Buffer>;
}

// ============================================
// 文件存储服务
// ============================================

@Injectable()
export class FileStorageService implements IFileStorage {
  private readonly logger = new Logger(FileStorageService.name);
  private _strategy: IFileStorage | null = null;
  private _uploadPath = './uploads';
  /** 已加载的配置版本；平台参数保存后 version 递增，触发策略重建 */
  private strategyVersion = -1;

  constructor(
    private config: ConfigService,
    @Inject(SettingsService) private settings: SettingsService,
  ) {}

  /**
   * 懒初始化：配置版本变化时按 FILE_STORAGE_PROVIDER 重建存储策略
   */
  private ensureStrategy(): void {
    const version = this.settings.getVersion();
    if (this._strategy && this.strategyVersion === version) return;
    this.strategyVersion = version;

    const provider = this.settings.get('FILE_STORAGE_PROVIDER') ?? 'local';
    this._uploadPath = this.config.get<string>('UPLOAD_PATH', './uploads') || './uploads';

    switch (provider) {
      case 'aliyun-oss':
        this.logger.log('Using aliyun-oss storage provider');
        this._strategy = new AliyunOssStrategy(this.settings);
        break;
      default:
        this.logger.log(`Using local storage provider: ${provider}`);
        this._strategy = new LocalStorageStrategy(this._uploadPath, this.settings);
    }
  }

  private get strategy(): IFileStorage {
    this.ensureStrategy();
    return this._strategy!;
  }

  async upload(file: UploadedFile, dirPath: string): Promise<UploadResult> {
    return this.strategy.upload(file, dirPath);
  }

  async delete(filePath: string): Promise<void> {
    return this.strategy.delete(filePath);
  }

  async getSignedUrl(filePath: string, expiresIn = 3600): Promise<string> {
    return this.strategy.getSignedUrl(filePath, expiresIn);
  }

  /**
   * 获取上传凭证（用于客户端直传）
   */
  async getUploadCredentials(dirPath: string): Promise<UploadCredentials> {
    return this.strategy.getUploadCredentials(dirPath);
  }

  /** 读回已上传文件（F5.1 知识文档导入解析用；相对路径，绝对 URL 由策略层处理） */
  async readFile(filePath: string): Promise<Buffer> {
    return this.strategy.readFile(filePath);
  }

  /**
   * 获取预览 URL（用于私有文件的签名 URL）
   */
  async getPreviewUrl(filePath: string, expiresIn = 3600): Promise<string> {
    try {
      return await this.strategy.getSignedUrl(filePath, expiresIn);
    } catch (error) {
      console.error('获取预览 URL 失败:', error);
      return filePath;
    }
  }

  /**
   * 验证文件类型
   */
  validateImageType(mimeType: string): boolean {
    const allowedTypes = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
    return allowedTypes.includes(mimeType);
  }

  validateVideoType(mimeType: string): boolean {
    const allowedTypes = ['video/mp4', 'video/mpeg', 'video/quicktime'];
    return allowedTypes.includes(mimeType);
  }

  /**
   * Validate file before upload (size + MIME type + extension consistency)
   * @throws Error if file is invalid
   */
  validateFile(file: UploadedFile, category: string = 'all'): void {
    const maxFileSize = this.config.get<number>('MAX_FILE_SIZE', 10 * 1024 * 1024);

    const allowedMimeTypes: Record<string, string[]> = {
      image: ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/svg+xml'],
      document: [
        'application/pdf',
        'application/msword',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      ],
      video: ['video/mp4', 'video/mpeg', 'video/quicktime'],
      all: [
        'image/jpeg',
        'image/png',
        'image/gif',
        'image/webp',
        'image/svg+xml',
        'application/pdf',
        'video/mp4',
      ],
    };

    // Check file size
    if (file.size > maxFileSize) {
      throw new Error(`File size exceeds maximum allowed size of ${maxFileSize / 1024 / 1024}MB`);
    }

    // Check MIME type
    const allowed = allowedMimeTypes[category] || allowedMimeTypes.all;
    if (!allowed.includes(file.mimetype)) {
      throw new Error(
        `File type "${file.mimetype}" is not allowed. Allowed types: ${allowed.join(', ')}`,
      );
    }

    // Check extension consistency
    const ext = pathModule.extname(file.originalname).toLowerCase();
    if (ext && !this.isExtensionConsistent(ext, file.mimetype)) {
      throw new Error(`File extension "${ext}" does not match MIME type "${file.mimetype}"`);
    }
  }

  private isExtensionConsistent(ext: string, mimeType: string): boolean {
    const mimeToExt: Record<string, string[]> = {
      'image/jpeg': ['.jpg', '.jpeg'],
      'image/png': ['.png'],
      'image/gif': ['.gif'],
      'image/webp': ['.webp'],
      'image/svg+xml': ['.svg'],
      'application/pdf': ['.pdf'],
      'video/mp4': ['.mp4'],
    };
    const allowedExts = mimeToExt[mimeType];
    return !allowedExts || allowedExts.includes(ext);
  }
}

// ============================================
// 本地存储策略
// ============================================

class LocalStorageStrategy implements IFileStorage {
  constructor(
    private basePath: string,
    private settings?: SettingsService,
  ) {}

  async upload(file: UploadedFile, dirPath: string): Promise<UploadResult> {
    const fullPath = pathModule.join(this.basePath, dirPath);

    // 确保目录存在
    await fs.mkdir(fullPath, { recursive: true });

    // 生成唯一文件名
    const timestamp = Date.now();
    const randomStr = Math.random().toString(36).substring(2, 15);
    const ext = pathModule.extname(file.originalname);
    const fileName = `${timestamp}-${randomStr}${ext}`;
    const filePath = pathModule.join(fullPath, fileName);

    // 写入文件
    await fs.writeFile(filePath, file.buffer);

    // 返回完整的 URL（包含服务器地址）
    // 从环境变量或默认值获取服务器地址
    const serverUrl = this.settings?.get('SERVER_URL') ?? 'http://localhost:3000';
    const url = `${serverUrl}/${dirPath}/${fileName}`;

    return {
      url,
      fileName: file.originalname,
      fileSize: file.size,
      mimeType: file.mimetype,
      path: filePath,
    };
  }

  async delete(filePath: string): Promise<void> {
    const fullPath = pathModule.join(this.basePath, filePath);
    try {
      await fs.unlink(fullPath);
    } catch (error) {
      console.warn(`删除文件失败: ${filePath}`, error);
    }
  }

  async getSignedUrl(filePath: string): Promise<string> {
    // 绝对 URL 原样放行（与 OSS 策略对称），否则会拼出 `/https://...` 导致 fetch 报
    // "Failed to parse URL"；本地相对路径返回给前端拼域名用的相对地址
    if (/^https?:\/\//i.test(filePath)) return filePath;
    return `/${filePath}`;
  }

  async getUploadCredentials(dirPath: string): Promise<UploadCredentials> {
    // 本地存储不支持客户端直传
    throw new Error('本地存储不支持客户端直传');
  }

  async readFile(filePath: string): Promise<Buffer> {
    const fullPath = pathModule.join(this.basePath, filePath);
    return fs.readFile(fullPath);
  }
}

// ============================================
// 阿里云 OSS 存储策略
// ============================================

class AliyunOssStrategy implements IFileStorage {
  private client: any;
  private bucket: string;
  private logger = console; // 添加 logger

  constructor(settings: SettingsService) {
    const endpoint = settings.get('OSS_ENDPOINT');
    const accessKeyId = settings.get('OSS_ACCESS_KEY_ID');
    const accessKeySecret = settings.get('OSS_ACCESS_KEY_SECRET');
    const bucket = settings.get('OSS_BUCKET');
    const region = settings.get('OSS_REGION') ?? 'oss-cn-hangzhou';

    if (!accessKeyId || !accessKeySecret || !bucket) {
      const missing = [];
      if (!accessKeyId) missing.push('OSS_ACCESS_KEY_ID');
      if (!accessKeySecret) missing.push('OSS_ACCESS_KEY_SECRET');
      if (!bucket) missing.push('OSS_BUCKET');
      throw new Error(
        `OSS 配置不完整，缺少平台参数: ${missing.join(', ')}（管理后台 → 平台参数 → 文件存储）`,
      );
    }

    this.client = new OSS({
      region,
      // Endpoint 选填：缺省时 SDK 按 region 派生（https://{region}.aliyuncs.com），
      // 与平台参数页「可选，默认按 Region 拼接」的承诺一致
      ...(endpoint ? { endpoint } : {}),
      accessKeyId,
      accessKeySecret,
      bucket,
    });

    this.bucket = bucket;
  }

  async upload(file: UploadedFile, dirPath: string): Promise<UploadResult> {
    // 生成唯一文件名
    const timestamp = Date.now();
    const randomStr = Math.random().toString(36).substring(2, 15);
    const ext = pathModule.extname(file.originalname);
    const fileName = `${timestamp}-${randomStr}${ext}`;
    const objectName = pathModule.posix.join(dirPath, fileName);

    // 上传到 OSS
    await this.client.put(objectName, file.buffer, {
      headers: {
        'Content-Type': file.mimetype,
      },
    });

    // 返回 OSS URL
    const url = `https://${this.bucket}.${this.client.options.region}.aliyuncs.com/${objectName}`;

    return {
      url,
      fileName: file.originalname,
      fileSize: file.size,
      mimeType: file.mimetype,
    };
  }

  async delete(filePath: string): Promise<void> {
    try {
      await this.client.delete(filePath);
    } catch (error) {
      console.warn(`删除 OSS 文件失败: ${filePath}`, error);
    }
  }

  async getSignedUrl(filePath: string, expiresIn = 3600): Promise<string> {
    try {
      // 如果 filePath 是完整 URL，提取对象名
      let objectName = filePath;
      if (filePath.startsWith('http://') || filePath.startsWith('https://')) {
        const url = new URL(filePath);
        objectName = url.pathname.substring(1); // 去掉开头的 /
      }

      const url = await this.client.signatureUrl(objectName, { expires: expiresIn });
      return url;
    } catch (error) {
      console.error('获取 OSS 签名 URL 失败:', error);
      // 如果获取签名失败，返回原始 URL
      return filePath;
    }
  }

  async readFile(filePath: string): Promise<Buffer> {
    // OSS 无本地路径：签名 URL 拉回（相对路径直接用；绝对 URL 提取对象名后签名）
    let objectName = filePath;
    if (filePath.startsWith('http://') || filePath.startsWith('https://')) {
      const url = new URL(filePath);
      objectName = url.pathname.substring(1);
    }
    const signed = await this.client.signatureUrl(objectName, { expires: 600 });
    const res = await fetch(signed);
    if (!res.ok) throw new Error(`OSS 读取文件失败: HTTP ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  }

  async getUploadCredentials(dirPath: string): Promise<UploadCredentials> {
    try {
      const timestamp = Date.now();
      const expiration = new Date(timestamp + 3600 * 1000).toISOString(); // 1小时有效期

      // 获取 OSS 配置
      const accessKeyId = (this.client as any).options.accessKeyId;
      const accessKeySecret = (this.client as any).options.accessKeySecret;

      // 构建 Post Policy
      const policy = {
        expiration,
        conditions: [
          // 限制上传路径
          ['starts-with', '$key', `${dirPath}/`],
          // 限制文件大小 (最大 10MB)
          ['content-length-range', 0, 10485760],
        ],
      };

      // 将 policy转为 base64
      const policyBase64 = Buffer.from(JSON.stringify(policy)).toString('base64');

      // 使用 HMAC-SHA1 签名 (OSS Post Policy 签名方式)
      const crypto = require('crypto');
      const signature = crypto
        .createHmac('sha1', accessKeySecret)
        .update(policyBase64)
        .digest('base64');

      return {
        accessKeyId,
        accessKeySecret: '', // Post Policy 不需要暴露 secret
        securityToken: '', // 不使用 STS
        expiration,
        bucket: this.bucket,
        region: this.client.options.region,
        endpoint: `https://${this.bucket}.${this.client.options.region}.aliyuncs.com`,
        policy: policyBase64,
        signature,
        xOssSignatureVersion: 'OSS_POST_POLICY', // 标记使用 Post Policy
        xOssCredential: `${accessKeyId}/${expiration}`, // Post Policy 方式
      };
    } catch (error) {
      this.logger.error('生成上传凭证失败:', error);
      throw new Error('生成上传凭证失败');
    }
  }
}

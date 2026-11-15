import { Injectable } from '@nestjs/common';
import { FileStorageService } from '../../../shared/services/file-storage.service';
import { ValidationException } from '../../../core/exceptions';

/** 素材上传规则（F10 P1 素材库）：按 MIME 分流目录与体积上限 */
const ASSET_RULES = {
  IMAGE: {
    dir: 'image',
    label: '图片',
    maxSize: 5 * 1024 * 1024,
    mimes: ['image/jpeg', 'image/png', 'image/gif', 'image/webp'],
    hint: 'JPG、PNG、GIF、WEBP',
  },
  VIDEO: {
    dir: 'video',
    // 10MB 对齐企微朋友圈视频附件上限（add_moment_task）
    label: '视频',
    maxSize: 10 * 1024 * 1024,
    mimes: ['video/mp4', 'video/mpeg', 'video/quicktime'],
    hint: 'MP4、MPEG、MOV',
  },
  DOC: {
    dir: 'doc',
    label: '文档',
    maxSize: 10 * 1024 * 1024,
    mimes: [
      'application/pdf',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ],
    hint: 'PDF、DOC、DOCX',
  },
} as const;

type AssetKind = keyof typeof ASSET_RULES;

@Injectable()
export class UploadService {
  constructor(private fileStorage: FileStorageService) {}

  /**
   * 获取上传凭证（用于客户端直传）
   */
  async getUploadCredentials(type: string) {
    const dirPath = `images/${type}`;
    const credentials = await this.fileStorage.getUploadCredentials(dirPath);
    return credentials;
  }

  /**
   * 服务端上传文件（备用方案）
   */
  async uploadFile(file: any, type: string) {
    // 验证文件类型
    const allowedMimeTypes = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
    if (!allowedMimeTypes.includes(file.mimetype)) {
      throw new Error('仅支持 JPG、PNG、GIF、WEBP 格式的图片');
    }

    // 验证文件大小（5MB）
    const maxSize = 5 * 1024 * 1024;
    if (file.size > maxSize) {
      throw new Error('图片大小不能超过 5MB');
    }

    const dirPath = `images/${type}`;
    const result = await this.fileStorage.upload(file, dirPath);

    return {
      url: result.url,
      fileName: result.fileName,
      fileSize: result.fileSize,
    };
  }

  /**
   * 素材上传（F10 P1）：图片 / 视频 / 文档，按 MIME 推断类型与目录 assets/{kind}
   */
  async uploadAssetFile(file: any) {
    if (!file?.buffer) {
      throw new ValidationException('未接收到文件');
    }

    const kind = this.resolveAssetKind(file.mimetype);
    const rule = ASSET_RULES[kind];

    if (file.size > rule.maxSize) {
      throw new ValidationException(`${rule.label}大小不能超过 ${rule.maxSize / 1024 / 1024}MB`);
    }

    const result = await this.fileStorage.upload(file, `assets/${rule.dir}`);

    return {
      url: result.url,
      fileName: result.fileName,
      fileSize: result.fileSize,
      mimeType: file.mimetype,
      type: kind,
    };
  }

  private resolveAssetKind(mimeType: string): AssetKind {
    const kind = (Object.keys(ASSET_RULES) as AssetKind[]).find((k) =>
      (ASSET_RULES[k].mimes as readonly string[]).includes(mimeType),
    );
    if (!kind) {
      const all = (Object.keys(ASSET_RULES) as AssetKind[])
        .map((k) => `${ASSET_RULES[k].label}（${ASSET_RULES[k].hint}）`)
        .join('、');
      throw new ValidationException(`不支持的文件类型，仅支持：${all}`);
    }
    return kind;
  }

  /**
   * 知识文档上传（F5.1）：独立 MIME 白名单，不动素材库 ASSET_RULES 语义。
   * .doc/.xls 老格式拒收（exceljs/mammoth 均不支持，提示另存新格式）。
   */
  async uploadKnowledgeDocFile(file: any) {
    if (!file?.buffer) {
      throw new ValidationException('未接收到文件');
    }

    const maxSize = 10 * 1024 * 1024;
    if (file.size > maxSize) {
      throw new ValidationException(`文档大小不能超过 ${maxSize / 1024 / 1024}MB`);
    }

    const lowerName = String(file.originalname ?? '').toLowerCase();
    if (lowerName.endsWith('.doc') || lowerName.endsWith('.xls')) {
      throw new ValidationException(
        '不支持老版 .doc/.xls 格式，请用 Word/Excel 另存为 .docx/.xlsx 后上传',
      );
    }

    const allowed = [
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'text/markdown',
      'text/plain',
    ];
    // 浏览器对 .md 常报 application/octet-stream：扩展名兜底
    const extOk = ['.md', '.txt', '.pdf', '.docx', '.xlsx'].some((e) => lowerName.endsWith(e));
    if (!allowed.includes(file.mimetype) && !extOk) {
      throw new ValidationException('不支持的文件类型，仅支持 PDF、DOCX、XLSX、MD、TXT');
    }

    const result = await this.fileStorage.upload(file, 'knowledge-docs');
    return {
      url: result.url,
      fileName: file.originalname,
      fileSize: file.size,
      mimeType: file.mimetype,
    };
  }
}

import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { SettingsService } from '../../settings/settings.service';
import { FileStorageService } from '../../../shared/services/file-storage.service';
import { stripFileUrl } from '../../../shared/utils/file-url';
import { WechatKfApiService } from './kf-api.service';

/** 40007 = media/get 素材过期（media_id 仅 3 天有效），调用方按 EXPIRED 终态处理永不重试 */
export class KfMediaExpiredError extends Error {
  constructor() {
    super('媒体素材已过期 (errcode: 40007)');
    this.name = 'KfMediaExpiredError';
  }
}

/** KF 媒体类型 → 下载落盘的容器 mime/扩展名（voice=amr 是企微语音固定形态） */
const MEDIA_CONTAINER: Record<string, { mimetype: string; ext: string }> = {
  VOICE: { mimetype: 'audio/amr', ext: 'amr' },
  IMAGE: { mimetype: 'image/jpeg', ext: 'jpg' },
  VIDEO: { mimetype: 'video/mp4', ext: 'mp4' },
};

/** FILE 类型按消息体 file_name 后缀推断的补充表（sync_msg file 是否带 file_name 待真机 spike，缺省 dat） */
const FILE_EXT_BY_SUFFIX: Record<string, string> = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  zip: 'application/zip',
  txt: 'text/plain',
  csv: 'text/csv',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
};

/** 一次下载+转存的结果（落盘失败不阻断理解：mediaAssetUrl=null，buffer 仍可用于理解） */
export interface KfMediaAssetResult {
  buffer: Buffer;
  mimeType: string;
  /** 转存后相对路径（file-url 白名单出口自动拼 SERVER_URL）；null = 落盘失败 */
  mediaAssetUrl: string | null;
}

/**
 * KF 入站媒体资产化（媒体管线 L2，docs/dev/kf-media-handling-plan.md §5.3）：
 * media_id → media/get 下载（60020 双 token 降级在 kf-api 内）→ FileStorageService 转存
 * assets/kf/{yyyyMM}/ → 相对路径交调用方仅空写回填 mediaAssetUrl。
 * 与理解层（KfMediaUnderstandService）分离：本服务只管字节落盘，不管推理与状态机。
 */
@Injectable()
export class KfMediaAssetService {
  private readonly logger = new Logger(KfMediaAssetService.name);

  constructor(
    private readonly kfApiService: WechatKfApiService,
    private readonly fileStorage: FileStorageService,
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
  ) {}

  /**
   * 下载并转存一条媒体。
   * @throws KfMediaExpiredError 素材过期（终态 EXPIRED）
   * @throws Error 下载失败（终态 FAILED，一期日志手工，补扫挂账）
   */
  async downloadAndStore(
    type: 'IMAGE' | 'VOICE' | 'VIDEO' | 'FILE',
    mediaId: string,
    fileName?: string,
  ): Promise<KfMediaAssetResult> {
    const buffer = await this.kfApiService.getKfMedia(mediaId);

    const container = MEDIA_CONTAINER[type] ?? { mimetype: 'application/octet-stream', ext: 'dat' };
    let { mimetype, ext } = container;
    if (type === 'FILE') {
      const suffix = fileName?.split('.').pop()?.toLowerCase();
      ext = suffix && FILE_EXT_BY_SUFFIX[suffix] ? suffix : 'dat';
      mimetype = FILE_EXT_BY_SUFFIX[suffix] ?? 'application/octet-stream';
    }

    let mediaAssetUrl: string | null = null;
    try {
      const yyyyMM = new Date().toISOString().slice(0, 7).replace('-', '');
      const result = await this.fileStorage.upload(
        {
          fieldname: 'media',
          originalname: `kf-${type.toLowerCase()}-${Date.now()}.${ext}`,
          encoding: 'binary',
          mimetype,
          size: buffer.length,
          buffer,
        },
        `assets/kf/${yyyyMM}/`,
      );
      const serverUrl = this.settings.get('SERVER_URL') ?? '';
      mediaAssetUrl = serverUrl
        ? stripFileUrl(result.url, serverUrl.replace(/\/+$/, ''))
        : result.url;
    } catch (err: any) {
      // 落盘失败不阻断理解（§8：展示降级为纯文本，不回滚理解），mediaAssetUrl 留空
      this.logger.warn(`媒体落盘失败: mediaId=${mediaId}, ${err?.message}`);
    }

    return { buffer, mimeType: mimetype, mediaAssetUrl };
  }

  /** 仅空写回填 mediaAssetUrl（ContactMemory「缺失=保留」范式；仅当我们抢到处理的行） */
  async persistAssetUrl(messageId: string, mediaAssetUrl: string): Promise<void> {
    await this.prisma.conversationMessage.updateMany({
      where: { id: messageId, mediaAssetUrl: null },
      data: { mediaAssetUrl },
    });
  }
}

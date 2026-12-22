import { Injectable, NotFoundException } from '@nestjs/common';
import { BaseService } from '../../../common/base.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { SettingsService } from '../../settings/settings.service';

export interface ResolvedCallbackCredentials {
  token: string;
  encodingAESKey: string;
  corpId: string;
  /** 归因锚：回调消息/事件落库挂的 WecomConfig 行 id（消息记录外键链不断） */
  anchorId: string;
  /** 凭据来源：settings=平台参数单源（目标形态）/ legacy=企微应用表旧行（存量兼容） */
  source: 'settings' | 'legacy';
}

@Injectable()
export class WecomConfigService extends BaseService<'wecomConfig'> {
  constructor(
    prisma: PrismaService,
    private readonly settings: SettingsService,
  ) {
    super(prisma, 'wecomConfig');
  }

  /**
   * 回调验签凭据解析：平台参数（settings）优先，configId 旧行回退。
   *
   * - 目标形态：回调 Token/AESKey 单源于平台参数（WX_WORK_CALLBACK_TOKEN / AES_KEY），
   *   企微应用表退化为影子行（仅承接消息归因外键）。
   * - 存量兼容：平台参数未配置时回退 configId 对应旧行的凭据——企微后台已填的
   *   /api/wecom/callback/:configId 不受影响，无需去企微后台重填。
   * - 归因锚：configId 行存在即用之；否则复用首个启用行，再无则懒建影子行。
   */
  async resolveCallbackCredentials(configId?: string): Promise<ResolvedCallbackCredentials> {
    const sToken = this.settings.get('WX_WORK_CALLBACK_TOKEN');
    const sAesKey = this.settings.get('WX_WORK_CALLBACK_AES_KEY');
    const sCorpId = this.settings.get('WX_WORK_CORP_ID') ?? '';

    const row = configId
      ? await this.prisma.wecomConfig.findUnique({ where: { id: configId } })
      : null;
    // 回退行：configId 精确行优先；无参或行缺失时用首个启用行（单应用部署的既有凭据宿主）
    const fallback =
      row ?? (await this.prisma.wecomConfig.findFirst({ where: { isActive: true } }));

    const token = sToken ?? fallback?.token ?? '';
    const encodingAESKey = sAesKey ?? fallback?.encodingAESKey ?? '';
    const corpId = sCorpId || fallback?.corpId || '';
    if (!token || !encodingAESKey || !corpId) {
      throw new NotFoundException(
        '回调凭据缺失：请在「平台参数 → 企业微信」配置企业 ID 与回调 Token/EncodingAESKey',
      );
    }

    // 归因锚：configId 行存在即用之；否则复用回退行，再无则懒建影子行
    const anchor =
      fallback ??
      (await this.prisma.wecomConfig.create({
        data: { name: '默认企微应用', corpId, token: '', encodingAESKey: '', isActive: true },
      }));
    return {
      token,
      encodingAESKey,
      corpId,
      anchorId: anchor.id,
      source: sToken && sAesKey ? 'settings' : 'legacy',
    };
  }

  /**
   * 归因锚（无 configId 场景，如兼容端点 /api/wechat-kf/callback）：
   * 复用首个启用行，无则懒建影子行，与 resolveCallbackCredentials 的无参路径一致。
   */
  async resolveAnchorId(): Promise<string> {
    const fallback = await this.prisma.wecomConfig.findFirst({ where: { isActive: true } });
    if (fallback) return fallback.id;
    const corpId = this.settings.get('WX_WORK_CORP_ID') ?? '';
    const anchor = await this.prisma.wecomConfig.create({
      data: { name: '默认企微应用', corpId, token: '', encodingAESKey: '', isActive: true },
    });
    return anchor.id;
  }

  maskSecret(config: any): any {
    if (!config) return config;
    return {
      ...config,
      encodingAESKey: this.maskValue(config.encodingAESKey),
    };
  }

  maskSecrets(configs: any[]): any[] {
    return configs.map((c) => this.maskSecret(c));
  }

  private maskValue(value: string): string {
    if (!value || value.length <= 4) return '****';
    return `${value.slice(0, 4)}****`;
  }
}

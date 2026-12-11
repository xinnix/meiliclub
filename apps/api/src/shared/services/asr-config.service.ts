import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { SettingsService } from '../../modules/settings/settings.service';

export interface AsrConfig {
  apiUrl: string;
  apiKey: string;
  model: string;
  llmConfigId?: string;
}

/**
 * 语音识别配置解析链（对齐 EmbeddingService.resolveConfig，自 mall-assistant 提取共享）：
 * 平台参数「语音识别接入」（ASR_LLM_CONFIG_ID → LlmConfig 行）优先；
 * 无效/未选回退历史键 ASR_API_URL/KEY（deprecated，配置入口已从平台参数移除）；
 * 全空 = null（语音输入不可用）。模型：ASR_MODEL 显式 > 接入默认模型 > qwen3-asr-flash。
 * 绑定行每次解析直查，配置改完即生效（Embedding 同款，无缓存生命周期问题）。
 * 消费方：mall 小程序语音输入 + KF 入站语音理解（docs/dev/kf-media-handling-plan.md §5.4 差异节）。
 */
@Injectable()
export class AsrConfigService {
  private readonly logger = new Logger(AsrConfigService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
  ) {}

  async resolve(): Promise<AsrConfig | null> {
    const boundId = this.settings.get('ASR_LLM_CONFIG_ID')?.trim();
    if (boundId) {
      const cfg = await this.prisma.llmConfig
        .findUnique({ where: { id: boundId } })
        .catch(() => null);
      if (cfg?.enabled && cfg.apiUrl && cfg.apiKey) {
        return {
          apiUrl: cfg.apiUrl.replace(/\/+$/, ''),
          apiKey: cfg.apiKey,
          model: this.settings.get('ASR_MODEL')?.trim() || cfg.model || 'qwen3-asr-flash',
          llmConfigId: cfg.id,
        };
      }
      this.logger.warn(
        `平台参数「语音识别接入」指向的 LLM 接入无效（停用或缺少地址/密钥），回退历史 ASR_* 配置: ${boundId}`,
      );
    }
    const apiUrl = this.settings.get('ASR_API_URL')?.trim();
    const apiKey = this.settings.get('ASR_API_KEY')?.trim();
    if (!apiUrl || !apiKey) return null;
    return {
      apiUrl,
      apiKey,
      model: this.settings.get('ASR_MODEL')?.trim() || 'qwen3-asr-flash',
    };
  }
}

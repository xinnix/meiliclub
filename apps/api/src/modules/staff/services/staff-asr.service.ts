import { BadRequestException, HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { AsrConfigService } from '../../../shared/services/asr-config.service';
import { LlmClientService } from '../../../shared/services/llm-client.service';
import type { StaffIdentity } from '../staff.tokens';

/**
 * 员工端小芬语音转文字（POST /api/staff/asr）：
 * - 复用共享 AsrConfigService + LlmClientService.transcribeAudio()；
 * - 独立于用户端商城助手开关（不校验 MALL_ASSISTANT_ENABLED）；
 * - 埋点 sceneKey 固定归因 staff_chat，refType=staffAccount；
 * - 校验/错误码对齐用户端 /api/assistant/asr（400 参数或未配置 / 502 上游转写失败）。
 */
@Injectable()
export class StaffAsrService {
  private readonly logger = new Logger(StaffAsrService.name);

  /** 与 qwen3-asr 服务端上限对齐（10MB）；格式白名单对应 input_audio 支持集 */
  static readonly VOICE_MAX_BYTES = 10 * 1024 * 1024;
  static readonly VOICE_FORMATS = new Set(['mp3', 'aac', 'wav', 'm4a']);

  constructor(
    private readonly asrConfig: AsrConfigService,
    private readonly llm: LlmClientService,
  ) {}

  async transcribeVoice(
    file: { buffer: Buffer; size?: number; originalname?: string },
    staff: StaffIdentity,
  ): Promise<{ text: string }> {
    if (!file?.buffer?.length) {
      throw new BadRequestException('缺少音频文件');
    }
    const byteSize = file.size ?? file.buffer.length;
    if (byteSize > StaffAsrService.VOICE_MAX_BYTES) {
      throw new BadRequestException('录音过长（上限 10MB）');
    }
    const ext = (file.originalname?.split('.').pop() ?? '').toLowerCase();
    if (!StaffAsrService.VOICE_FORMATS.has(ext)) {
      throw new BadRequestException('不支持的录音格式');
    }

    const cfg = await this.asrConfig.resolve();
    if (!cfg) {
      throw new BadRequestException('语音识别未配置，请联系商家管理员');
    }

    try {
      const text = await this.llm.transcribeAudio({
        audioBase64: file.buffer.toString('base64'),
        format: ext,
        apiUrl: cfg.apiUrl,
        apiKey: cfg.apiKey,
        model: cfg.model,
        timeoutMs: 15_000,
        trace: {
          sceneKey: 'staff_chat',
          refType: 'staffAccount',
          refId: staff.accountId,
          llmConfigId: cfg.llmConfigId,
        },
      });
      return { text };
    } catch (e) {
      this.logger.warn(
        `[staff-asr] 语音转写失败 staff=${staff.staffExtId}: ${e instanceof Error ? e.message : String(e)}`,
      );
      throw new HttpException('语音识别失败，请重试或改用文字输入', HttpStatus.BAD_GATEWAY);
    }
  }
}

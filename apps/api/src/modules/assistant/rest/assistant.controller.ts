import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Post,
  Query,
  UnprocessableEntityException,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../../auth/decorators/decorators';
import { OptionalUserJwtAuthGuard } from '../guards/optional-user-jwt.guard';
import {
  AssistantChatSchema,
  AssistantSessionSchema,
  MallAssistantService,
} from '../services/mall-assistant.service';

/**
 * 商城 AI 助手 REST（小程序专用，user JWT 可选）。
 * 门控：MALL_ASSISTANT_ENABLED=false → 全部 404（service.assertEnabled）；
 * 限流：chat 10/min（同步 LLM 成本护栏），其余 30/min（端点级覆盖全局 100/min）。
 */
@Controller('assistant')
@UseGuards(OptionalUserJwtAuthGuard)
export class AssistantController {
  constructor(private readonly assistant: MallAssistantService) {}

  @Get('config')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  getConfig(@Query('contextSlug') contextSlug?: string) {
    return this.assistant.getConfig(contextSlug || undefined);
  }

  @Post('session')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  createSession(
    @CurrentUser() user: { id: string; type: string } | undefined,
    @Body() body: unknown,
    @Headers('x-anon-id') anonId?: string,
  ) {
    const parsed = AssistantSessionSchema.safeParse(body ?? {});
    if (!parsed.success) throw new BadRequestException('参数错误');
    return this.assistant.ensureSession({
      userId: user?.type === 'user' ? user.id : null,
      anonId,
      contextSlug: parsed.data.contextSlug,
    });
  }

  @Post('chat')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async chat(
    @CurrentUser() user: { id: string; type: string } | undefined,
    @Body() body: unknown,
    @Headers('x-anon-id') anonId?: string,
  ) {
    const parsed = AssistantChatSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException('参数错误');
    return this.assistant.chat({
      sessionId: parsed.data.sessionId,
      message: parsed.data.message,
      contextSlug: parsed.data.contextSlug,
      userId: user?.type === 'user' ? user.id : null,
      anonId,
    });
  }

  @Post('reset')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  reset(@CurrentUser() user: { id: string; type: string } | undefined, @Body() body: unknown) {
    const sessionId = (body as { sessionId?: unknown } | null)?.sessionId;
    if (typeof sessionId !== 'string' || !sessionId)
      throw new BadRequestException('缺少 sessionId');
    return this.assistant.reset({ sessionId, userId: user?.type === 'user' ? user.id : null });
  }

  /**
   * 语音转文字（小芬「按住说话」）：multipart 音频 → ASR → { text }。
   * 限流 20/min（一次语音 ≈ 一次输入，留重试余量；独立于 chat 的 10/min 成本护栏）；
   * 文件缺失/损坏由 multer 侧拦（422），大小/格式校验在 service（400）。
   */
  @Post('asr')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @UseInterceptors(FileInterceptor('file'))
  transcribeVoice(
    // 与 upload.controller 同：项目未装 @types/multer，buffer/size/originalname 形状由 service 签名约束
    @UploadedFile() file?: { buffer: Buffer; size?: number; originalname?: string },
  ) {
    if (!file) throw new UnprocessableEntityException('缺少音频文件');
    return this.assistant.transcribeVoice(file);
  }
}

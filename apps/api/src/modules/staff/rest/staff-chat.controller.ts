import {
  BadRequestException,
  Body,
  Controller,
  HttpException,
  HttpStatus,
  Logger,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  StaffChatEventSchema,
  StaffChatRequestSchema,
  type StaffChatEvent,
} from '@meiliclub/shared';
import { StaffJwtGuard } from '../guards/staff-jwt.guard';
import { StaffAgentService, StaffNotEnabledError } from '../services/staff-agent.service';
import { Staff } from '../staff.tokens';
import type { StaffIdentity } from '../staff.tokens';

/**
 * 员工端助手对话（staff_chat，STAFFAPP 渠道）。
 *
 * - POST /api/staff/chat/stream：SSE（主路径）——照 agent-chat 手写范式
 *   （tRPC 无 subscription link，项目已有成熟 SSE 形态）；X-Accel-Buffering: no 关 nginx 攒帧。
 * - POST /api/staff/chat：同步一问一答（兜底）——小程序 enableChunked 需基础库 ≥2.20.1，
 *   低版本微信/部分安卓走这里；普通返回，享受全局 TransformInterceptor 包装（前端 unwrap data）。
 * 两端点共用 StaffAgentService，语义一致（attachments/actions 字段同名）。
 */
@Controller('staff/chat')
@UseGuards(StaffJwtGuard)
export class StaffChatController {
  private readonly logger = new Logger(StaffChatController.name);

  constructor(private readonly staffAgent: StaffAgentService) {}

  /** SSE 流式（主路径） */
  @Post('stream')
  async stream(
    @Body() body: { messages?: unknown },
    @Staff() staff: StaffIdentity,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    // 服务端校验放 try 外：非法入参直接 400（shared 契约 20 条 × 2000 字符）
    const parsed = StaffChatRequestSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(
        `messages 非法: ${parsed.error.issues[0]?.message ?? 'unknown'}`,
      );
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    // 客户端断开 → 中断 agent loop（上游 LLM 请求一并取消）；
    // writableEnded 防请求体读完的 close 误中断（agent-chat 同款语义 + 双保险）
    const controller = new AbortController();
    req.on('close', () => {
      if (!res.writableEnded) controller.abort();
    });

    const write = (event: StaffChatEvent): void => {
      // 契约自检后下发：脏事件不出 API 边界
      const checked = StaffChatEventSchema.safeParse(event);
      if (!checked.success) {
        this.logger.warn(`[staff-chat] 事件不符合契约: ${checked.error.issues[0]?.message}`);
        return;
      }
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify(checked.data)}\n\n`);
      }
    };

    try {
      await this.staffAgent.chatStream(parsed.data.messages, staff, controller.signal, write);
    } catch (err) {
      if (!res.writableEnded) {
        write({
          type: 'error',
          message: err instanceof Error ? err.message : '生成失败，请稍后再试',
        });
      }
      this.logger.error(
        `[staff-chat] 流式对话失败 staff=${staff?.staffExtId}: ${err instanceof Error ? err.message : err}`,
      );
    }
    res.end();
  }

  /** 同步一问一答（低版本微信兜底） */
  @Post()
  async chat(
    @Body() body: { messages?: unknown },
    @Staff() staff: StaffIdentity,
  ): Promise<{ reply: string; attachments?: unknown; actions?: unknown }> {
    const parsed = StaffChatRequestSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(
        `messages 非法: ${parsed.error.issues[0]?.message ?? 'unknown'}`,
      );
    }
    try {
      return await this.staffAgent.chatSync(parsed.data.messages, staff);
    } catch (e) {
      // 场景未启用：503 + 可读文案（staffapp 静默降级通道按非 2xx 处理）
      if (e instanceof StaffNotEnabledError) {
        throw new HttpException(e.message, HttpStatus.SERVICE_UNAVAILABLE);
      }
      throw e;
    }
  }
}

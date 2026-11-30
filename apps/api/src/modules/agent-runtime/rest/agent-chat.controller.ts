import { BadRequestException, Body, Controller, Post, Req, Res, UseGuards } from '@nestjs/common';
import { Request, Response } from 'express';
import { BossChatHistorySchema } from '@meiliclub/shared';
import { JwtAuthGuard } from '../../../core/guards/jwt.guard';
import { CurrentUser } from '../../auth/decorators/decorators';
import { BossAgentService } from '../services/boss-agent.service';

/**
 * 老板经营洞察助手（Admin 数据面，REST SSE）。
 * 与 tRPC 同源 Admin JWT；SSE 走 REST 的原因与 sidebar analyze 相同
 * （tRPC client 无 subscription link，项目已有成熟手写 SSE 范式）。
 * X-Accel-Buffering: no —— nginx 默认 proxy_buffering 会攒帧，响应头即可关闭。
 */
@Controller('agent-chat')
@UseGuards(JwtAuthGuard)
export class AgentChatController {
  constructor(private readonly bossAgentService: BossAgentService) {}

  @Post()
  async chat(
    @Body() body: { messages?: Array<{ role: string; content: string }> },
    @CurrentUser() user: { id: string },
    @Req() req: Request,
    @Res() res: Response,
  ) {
    // 服务端校验放 try 外：非法入参直接 400（shared 契约 40 条 × 4000 字符）
    const parsed = BossChatHistorySchema.safeParse(body?.messages ?? []);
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

    // 客户端断开 → 中断 agent loop（上游 LLM 请求一并取消）
    const controller = new AbortController();
    req.on('close', () => controller.abort());

    try {
      await this.bossAgentService.chat(parsed.data, { id: user.id }, controller.signal, (event) => {
        if (!res.writableEnded) {
          res.write(`data: ${JSON.stringify(event)}\n\n`);
        }
      });
    } catch (err: any) {
      if (!res.writableEnded) {
        res.write(
          `data: ${JSON.stringify({ type: 'error', message: err.message ?? '生成失败' })}\n\n`,
        );
      }
    }
    res.end();
  }
}

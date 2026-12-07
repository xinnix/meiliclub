import {
  BadRequestException,
  Body,
  Controller,
  Headers,
  HttpCode,
  Logger,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { ItemcodeInboundEventSchema } from '@meiliclub/shared';
import { Public } from '../../auth/decorators/decorators';
import { SettingsService } from '../../settings/settings.service';
import { verifySignedHeaders } from '../../itemcode/services/itemcode-signing';
import { ItemcodeEventInboxService } from '../services/itemcode-event-inbox.service';

/**
 * 一物一码 → 商城 货事件入站端点（D1 item 3；契约 MALL_NOTIFY_ENDPOINTS.itemcodeEvents）。
 *
 * 验签照 rest/itemcode-open.controller.ts（claim-revoked）先例，不新造验签（陷阱 4）：
 * - rawBody 由 main.ts 的 json verify 中间件捕获，用请求体原文验签；
 * - 与出站签名同协议、同凭据（ITEMCODE_APP_ID / ITEMCODE_APP_SECRET）；
 * - 验签失败 401；载荷不符合契约 400；成功 200 { received: true }。
 *
 * 全局前缀 api + @Controller('open/itemcode') + @Post('events')
 * = /api/open/itemcode/events，与 MALL_NOTIFY_ENDPOINTS.itemcodeEvents 一致（守护 spec）。
 */
@Public()
@Controller('open/itemcode')
export class ItemcodeEventsController {
  private readonly logger = new Logger(ItemcodeEventsController.name);

  constructor(
    private readonly settings: SettingsService,
    private readonly inbox: ItemcodeEventInboxService,
  ) {}

  @Post('events')
  @HttpCode(200)
  async events(
    @Req() req: Request,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Body() body: unknown,
  ): Promise<{ received: boolean; duplicate?: boolean; deadLettered?: boolean; outcome?: string }> {
    const rawBody = (req as any).rawBody as string | undefined;
    if (!rawBody) {
      this.logger.error('itemcode/events 通知缺少 rawBody（验签不可用）');
      throw new UnauthorizedException('缺少请求体');
    }

    const appId = this.settings.get('ITEMCODE_APP_ID') as string;
    const secret = this.settings.get('ITEMCODE_APP_SECRET') as string;
    if (!appId || !secret) throw new UnauthorizedException('入站通道未配置凭据');
    const verification = verifySignedHeaders({ secret, appId, headers, rawBody });
    if (verification) {
      this.logger.warn(`itemcode/events 验签失败：${verification}`);
      throw new UnauthorizedException(verification);
    }

    const parsed = ItemcodeInboundEventSchema.safeParse(body);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new BadRequestException(
        `${issue?.path.join('.') ?? 'body'}: ${issue?.message ?? '参数错误'}`,
      );
    }

    const result = await this.inbox.receive(parsed.data);
    if (result.status === 'dead_letter') {
      // 4xx 让一物一码发件箱放进死信，不无限重试（拆分方案 §4.4）
      throw new BadRequestException(result.reason);
    }
    return {
      received: true,
      ...(result.status === 'duplicate' ? { duplicate: true } : {}),
      outcome: result.outcome,
    };
  }
}

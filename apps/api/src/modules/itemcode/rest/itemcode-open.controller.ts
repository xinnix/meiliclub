import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { Body, Controller, Headers, HttpCode, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { ClaimRevokedEventSchema } from '@meiliclub/shared';
import { Public } from '../../auth/decorators/decorators';
import { SettingsService } from '../../settings/settings.service';
import { ItemcodeClaimService } from '../services/itemcode-claim.service';
import { verifySignedHeaders } from '../services/itemcode-signing';

/**
 * 一物一码 → 商城 反向通知入站端点（契约 claim.revoked）。
 *
 * 路径 = MALL_NOTIFY_ENDPOINTS.claimRevoked（'/api/itemcode/open/claim-revoked'，
 * 全局前缀 api + 本控制器路由）。契约文件是路径的真理源，守护断言见
 * itemcode-open.controller.spec。
 *
 * 签名协议与出站一致、同一套凭据，由商城验签（定制方案 §6.1 反向实现）。
 * rawBody 由 main.ts 的 json verify 中间件捕获——验签必须用请求体原文。
 * 业务幂等由收件箱 eventId 唯一索引承担：processed/duplicate/unmatched 均
 * 返回 200（unmatched 是终态错误，让中台继续重试没有意义）；只有验签失败
 * 返回 401、未捕获异常返回 500（触发中台退避重试）。
 */
@Injectable()
@Controller('itemcode/open')
export class ItemcodeOpenController {
  private readonly logger = new Logger(ItemcodeOpenController.name);

  constructor(
    private readonly settings: SettingsService,
    private readonly claim: ItemcodeClaimService,
  ) {}

  /** 中台退货撤销通知（定制方案 §6.2 claim.revoked） */
  @Public()
  @Post('claim-revoked')
  @HttpCode(200)
  async claimRevoked(
    @Req() req: Request,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Body() body: unknown,
  ): Promise<{ received: boolean }> {
    const rawBody = (req as any).rawBody as string | undefined;
    if (!rawBody) {
      this.logger.error('claim-revoked 通知缺少 rawBody（验签不可用）');
      throw new UnauthorizedException('缺少请求体');
    }

    const appId = this.settings.get('ITEMCODE_APP_ID') as string;
    const secret = this.settings.get('ITEMCODE_APP_SECRET') as string;
    if (!appId || !secret) {
      throw new UnauthorizedException('入站通道未配置凭据');
    }
    const verification = verifySignedHeaders({ secret, appId, headers, rawBody });
    if (verification) {
      this.logger.warn(`claim-revoked 验签失败：${verification}`);
      throw new UnauthorizedException(verification);
    }

    const parsed = ClaimRevokedEventSchema.safeParse(body);
    if (!parsed.success) {
      // 验签合法但载荷不符合契约——记录后按已接收处理（避免重试风暴），人工跟日志
      this.logger.error(
        `claim-revoked 载荷不符合契约：${parsed.error.issues
          .slice(0, 3)
          .map((i) => `${i.path.join('.')}: ${i.message}`)
          .join('; ')}`,
      );
      return { received: true };
    }

    const result = await this.claim.handleClaimRevokedEvent(parsed.data);
    this.logger.log(
      `claim.revoked 处理完成：eventId=${parsed.data.eventId} claimId=${parsed.data.claimId} → ${result}`,
    );
    return { received: true };
  }
}

import {
  BadRequestException,
  Body,
  Controller,
  Post,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  StaffSessionService,
  StaffTicketExchangeException,
} from '../services/staff-session.service';

/**
 * 员工票换会话（拆分方案 §3：POST /api/staff/auth/exchange）。
 *
 * 不挂任何守卫（自身验票）；必须 @Res() 直写裸形状 {token, expireAt, staff}——
 * 全局 TransformInterceptor 会把普通返回包成 {success, data}，
 * 而 staffapp mall.ts 按裸形状消费（契约冻结，见 shared StaffExchangeResponseSchema）。
 * 401 形状 {message, errorCode}：errorCode 表见 shared STAFF_TICKET_ERROR_CODES，
 * 供员工端区分重试/降级与运维诊断（2026-12-11 生产加固）。
 */
@Controller('staff/auth')
export class StaffAuthController {
  constructor(private readonly staffSession: StaffSessionService) {}

  @Post('exchange')
  async exchange(@Body() body: { ticket?: unknown }, @Res() res: Response): Promise<void> {
    if (typeof body?.ticket !== 'string' || body.ticket.length === 0) {
      throw new BadRequestException('缺少 ticket');
    }
    try {
      const result = await this.staffSession.exchange(body.ticket);
      res.json(result);
    } catch (e) {
      // 静默降级协议：401 带可读 message（staffapp MallSilentError 按 HTTP 状态降级，不弹窗）；
      // errorCode 结构化码用于日志/诊断，message 文案不变
      if (e instanceof UnauthorizedException) {
        const errorCode = e instanceof StaffTicketExchangeException ? e.errorCode : null;
        res.status(401).json({ message: e.message, errorCode });
        return;
      }
      throw e;
    }
  }
}

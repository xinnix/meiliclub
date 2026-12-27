import {
  BadGatewayException,
  BadRequestException,
  Body,
  Controller,
  Headers,
  HttpCode,
  Logger,
  Post,
  Req,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import {
  SETUP_WIZARD_SIGNAL_WECOM_SESSION_KEY,
  StaffWecomSessionRequestSchema,
  StaffWecomSessionResponseSchema,
  type StaffWecomSessionResponse,
} from '@meiliclub/shared';
import { Public } from '../../auth/decorators/decorators';
import { PrismaService } from '../../../prisma/prisma.service';
import { SettingsService } from '../../settings/settings.service';
import { verifySignedHeaders } from '../../itemcode/services/itemcode-signing';
import {
  WecomApiError,
  WecomApiService,
  WecomNotConfiguredError,
} from '../../wecom/services/wecom-api.service';

/**
 * 规范化手机号（口径同 person-master-backfill.normalizePhone）：
 * trim、去空格/连字符、去 +86/0086/86 前缀，校验 11 位大陆手机号；非法返回 null。
 */
function normalizeMobile(raw: string | null | undefined): string | null {
  if (raw == null) return null;
  let digits = String(raw).trim().replace(/[\s-]/g, '');
  if (!digits) return null;
  if (digits.startsWith('+86')) digits = digits.slice(3);
  else if (digits.startsWith('0086')) digits = digits.slice(4);
  else if (/^861[3-9]\d{9}$/.test(digits)) digits = digits.slice(2);
  if (!/^1[3-9]\d{9}$/.test(digits)) return null;
  return digits;
}

/**
 * 员工端企微登录 code → userid 入站端点（mono → meiliclub）。
 *
 * 验签照 ItemcodeEventsController（/api/open/itemcode/events）先例，不新造验签：
 * - rawBody 由 main.ts 的 json verify 中间件捕获，用请求体原文验签；
 * - 与出站签名同协议、同凭据（ITEMCODE_APP_ID / ITEMCODE_APP_SECRET）；
 * - 企微凭据与 jscode2session 调用收在 meiliclub（WecomApiService，WX_WORK_*）。
 *
 * 全局前缀 api + @Controller('open/staff') + @Post('wecom-session')
 * = /api/open/staff/wecom-session，与 STAFF_WECOM_SESSION_ENDPOINT 一致（守护 spec）。
 * code 一次性、5 分钟有效；不落库、不写日志（仅记 userid）。
 */
@Public()
@Controller('open/staff')
export class StaffWecomSessionController {
  private readonly logger = new Logger(StaffWecomSessionController.name);

  constructor(
    private readonly settings: SettingsService,
    private readonly wecomApi: WecomApiService,
    private readonly prisma: PrismaService,
  ) {}

  @Post('wecom-session')
  @HttpCode(200)
  async exchange(
    @Req() req: Request,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Body() body: unknown,
  ): Promise<StaffWecomSessionResponse> {
    const rawBody = (req as any).rawBody as string | undefined;
    if (!rawBody) {
      this.logger.error('staff wecom-session 缺少 rawBody（验签不可用）');
      throw new UnauthorizedException('缺少请求体');
    }

    const appId = this.settings.get('ITEMCODE_APP_ID') as string;
    const secret = this.settings.get('ITEMCODE_APP_SECRET') as string;
    if (!appId || !secret) throw new UnauthorizedException('入站通道未配置凭据');
    const verification = verifySignedHeaders({ secret, appId, headers, rawBody });
    if (verification) {
      this.logger.warn(`staff wecom-session 验签失败：${verification}`);
      throw new UnauthorizedException(verification);
    }

    const parsed = StaffWecomSessionRequestSchema.safeParse(body);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new BadRequestException(
        `${issue?.path.join('.') ?? 'body'}: ${issue?.message ?? '参数错误'}`,
      );
    }

    try {
      const result = await this.wecomApi.jscode2session(parsed.data.code);
      const response: StaffWecomSessionResponse = StaffWecomSessionResponseSchema.parse(result);
      // 人员主档批 3：best-effort 读企微通讯录手机号随响应返回（失败/无权限/非法一律省略，绝不影响登录）
      const mobile = await this.resolveMemberMobile(response.userid);
      if (mobile) response.mobile = mobile;
      this.logger.log(
        `staff wecom-session 成功 userid=${response.userid}${mobile ? '（含手机号）' : ''}`,
      );
      // 初始化引导双向指示灯信号：仅记最近成功时间戳（SystemSetting 单 key，失败不影响登录）
      void this.recordSetupSignal();
      return response;
    } catch (err) {
      if (err instanceof WecomNotConfiguredError) {
        throw new ServiceUnavailableException({
          code: 'WECOM_NOT_CONFIGURED',
          message: err.message,
        });
      }
      if (err instanceof WecomApiError) {
        throw new BadRequestException({
          code: 'WECOM_LOGIN_FAILED',
          errcode: err.errcode,
          message: `企业微信登录失败：${err.errmsg || err.message} (errcode: ${err.errcode})`,
        });
      }
      this.logger.error(
        `staff wecom-session 上游异常: ${err instanceof Error ? err.message : String(err)}`,
      );
      throw new BadGatewayException({
        code: 'WECOM_UPSTREAM_ERROR',
        message: '企业微信上游请求失败',
      });
    }
  }

  /**
   * best-effort 读取成员手机号并规范化：任何失败（未配置/无权限/上游异常）、
   * 缺失或格式非法都只 warn 并返回 null（响应省略 mobile），不让登录失败或 500。
   */
  private async resolveMemberMobile(userid: string): Promise<string | null> {
    try {
      const raw = await this.wecomApi.getMemberMobile(userid);
      const mobile = normalizeMobile(raw);
      if (!mobile) {
        this.logger.warn(
          `staff wecom-session 成员手机号缺失或格式非法，已省略 mobile userid=${userid}`,
        );
        return null;
      }
      return mobile;
    } catch (err) {
      this.logger.warn(
        `staff wecom-session 读取成员手机号失败，已省略 mobile userid=${userid}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      return null;
    }
  }

  /** 记录最近一次企微 session 成功时间戳（初始化引导双向指示灯；静默失败） */
  private async recordSetupSignal(): Promise<void> {
    try {
      const value = new Date().toISOString();
      const prisma = this.prisma as
        | { systemSetting?: { upsert?: (args: unknown) => Promise<unknown> } }
        | undefined;
      if (!prisma?.systemSetting?.upsert) return;
      await prisma.systemSetting.upsert({
        where: { key: SETUP_WIZARD_SIGNAL_WECOM_SESSION_KEY },
        update: { value, group: 'base', isSecret: false },
        create: {
          key: SETUP_WIZARD_SIGNAL_WECOM_SESSION_KEY,
          value,
          group: 'base',
          isSecret: false,
        },
      });
    } catch (err) {
      this.logger.warn(
        `记录 setup wecom-session 信号失败: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}

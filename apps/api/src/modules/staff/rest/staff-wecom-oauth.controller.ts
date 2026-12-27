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
  StaffWecomOAuthUrlRequestSchema,
  StaffWecomOAuthUrlResponseSchema,
  StaffWecomOAuthUserRequestSchema,
  StaffWecomOAuthUserResponseSchema,
  type StaffWecomOAuthUrlResponse,
  type StaffWecomOAuthUserResponse,
} from '@meiliclub/shared';
import { Public } from '../../auth/decorators/decorators';
import { SettingsService } from '../../settings/settings.service';
import { verifySignedHeaders } from '../../itemcode/services/itemcode-signing';
import {
  WecomApiError,
  WecomApiService,
  WecomNotConfiguredError,
  WecomOAuthConsentRequiredError,
} from '../../wecom/services/wecom-api.service';

/** 企微 OAuth2 错误码 → 可读业务提示（不回显上游原文/敏感参数） */
const WECOM_OAUTH_ERROR_MESSAGES: Record<number, string> = {
  40001: '企业微信授权失败：应用凭据无效（secret 错误或已重置）',
  40013: '企业微信授权失败：企业 CorpID 无效',
  40014: '企业微信授权失败：access_token 无效',
  40029: '授权 code 无效或已使用，请重新发起授权',
  42001: '企业微信授权失败：access_token 已过期，请重试',
  48001: '企业微信授权失败：应用无权限调用该接口（权限不足）',
  60011: '企业微信授权失败：成员不在应用可见范围或接口无权限',
  60020: '企业微信授权失败：可信 IP 校验未通过',
};

function describeWecomOAuthError(err: WecomApiError): string {
  const mapped = WECOM_OAUTH_ERROR_MESSAGES[err.errcode];
  if (mapped) return mapped;
  if (err.errcode > 0) return `企业微信授权失败 (errcode: ${err.errcode})`;
  return err.message;
}

/**
 * 员工端企微 OAuth2 授权（snsapi_privateinfo）入站端点（mono → meiliclub）。
 *
 * 验签/凭据/错误语义完全复用 StaffWecomSessionController（/api/open/staff/wecom-session）：
 * - rawBody 由 main.ts 的 json verify 中间件捕获，用请求体原文验签；
 * - 与出站签名同协议、同凭据（ITEMCODE_APP_ID / ITEMCODE_APP_SECRET）；
 * - 企微凭据与 yqapi 调用收在 meiliclub（WecomApiService，WX_WORK_*）。
 *
 * 全局前缀 api + @Controller('open/staff') + @Post('wecom-oauth-url' | 'wecom-oauth-user')
 * 与契约 STAFF_WECOM_OAUTH_URL_ENDPOINT / STAFF_WECOM_OAUTH_USER_ENDPOINT 一致（守护 spec）。
 * code 一次性、不落库、不写日志（仅记 userid）。
 */
@Public()
@Controller('open/staff')
export class StaffWecomOAuthController {
  private readonly logger = new Logger(StaffWecomOAuthController.name);

  constructor(
    private readonly settings: SettingsService,
    private readonly wecomApi: WecomApiService,
  ) {}

  @Post('wecom-oauth-url')
  @HttpCode(200)
  async oauthUrl(
    @Req() req: Request,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Body() body: unknown,
  ): Promise<StaffWecomOAuthUrlResponse> {
    this.verifyInbound(req, headers, 'wecom-oauth-url');

    const parsed = StaffWecomOAuthUrlRequestSchema.safeParse(body);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new BadRequestException(
        `${issue?.path.join('.') ?? 'body'}: ${issue?.message ?? '参数错误'}`,
      );
    }

    try {
      const url = this.wecomApi.buildOAuthUrl(parsed.data.redirectUri, parsed.data.state);
      return StaffWecomOAuthUrlResponseSchema.parse({ url });
    } catch (err) {
      if (err instanceof WecomNotConfiguredError) {
        throw new ServiceUnavailableException({
          code: 'WECOM_NOT_CONFIGURED',
          message: err.message,
        });
      }
      this.logger.error(
        `staff wecom-oauth-url 异常: ${err instanceof Error ? err.message : String(err)}`,
      );
      throw new BadGatewayException({
        code: 'WECOM_UPSTREAM_ERROR',
        message: '企业微信上游请求失败',
      });
    }
  }

  @Post('wecom-oauth-user')
  @HttpCode(200)
  async oauthUser(
    @Req() req: Request,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Body() body: unknown,
  ): Promise<StaffWecomOAuthUserResponse> {
    this.verifyInbound(req, headers, 'wecom-oauth-user');

    const parsed = StaffWecomOAuthUserRequestSchema.safeParse(body);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new BadRequestException(
        `${issue?.path.join('.') ?? 'body'}: ${issue?.message ?? '参数错误'}`,
      );
    }

    try {
      const result = await this.wecomApi.getOAuthUser(parsed.data.code);
      const response = StaffWecomOAuthUserResponseSchema.parse(result);
      this.logger.log(
        `staff wecom-oauth-user 成功 userid=${response.userid}${response.mobile ? '（含手机号）' : ''}`,
      );
      return response;
    } catch (err) {
      if (err instanceof WecomNotConfiguredError) {
        throw new ServiceUnavailableException({
          code: 'WECOM_NOT_CONFIGURED',
          message: err.message,
        });
      }
      if (err instanceof WecomOAuthConsentRequiredError) {
        throw new BadRequestException({
          code: 'WECOM_OAUTH_CONSENT_REQUIRED',
          message: err.message,
        });
      }
      if (err instanceof WecomApiError) {
        throw new BadRequestException({
          code: 'WECOM_OAUTH_FAILED',
          errcode: err.errcode,
          message: describeWecomOAuthError(err),
        });
      }
      this.logger.error(
        `staff wecom-oauth-user 上游异常: ${err instanceof Error ? err.message : String(err)}`,
      );
      throw new BadGatewayException({
        code: 'WECOM_UPSTREAM_ERROR',
        message: '企业微信上游请求失败',
      });
    }
  }

  /** 验签复用开放通道签名头（与 staff-wecom-session 完全同协议） */
  private verifyInbound(
    req: Request,
    headers: Record<string, string | string[] | undefined>,
    action: string,
  ): void {
    const rawBody = (req as any).rawBody as string | undefined;
    if (!rawBody) {
      this.logger.error(`staff ${action} 缺少 rawBody（验签不可用）`);
      throw new UnauthorizedException('缺少请求体');
    }

    const appId = this.settings.get('ITEMCODE_APP_ID') as string;
    const secret = this.settings.get('ITEMCODE_APP_SECRET') as string;
    if (!appId || !secret) throw new UnauthorizedException('入站通道未配置凭据');
    const verification = verifySignedHeaders({ secret, appId, headers, rawBody });
    if (verification) {
      this.logger.warn(`staff ${action} 验签失败：${verification}`);
      throw new UnauthorizedException(verification);
    }
  }
}

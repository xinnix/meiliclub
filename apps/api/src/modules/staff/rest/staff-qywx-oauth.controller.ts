import { Controller, Get, Logger, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  type StaffBindWecomIdentityRequest,
  type StaffBindWecomIdentityReason,
} from '@meiliclub/shared';
import { Public } from '../../auth/decorators/decorators';
import { SettingsService } from '../../settings/settings.service';
import {
  ItemcodeApiError,
  ItemcodeAuthError,
  ItemcodeConfigError,
  ItemcodeNetworkError,
} from '../../itemcode/services/itemcode-client.service';
import {
  WecomApiError,
  WecomApiService,
  WecomNotConfiguredError,
  WecomOAuthConsentRequiredError,
} from '../../wecom/services/wecom-api.service';
import { StaffMonoClientService } from '../services/staff-mono-client.service';
import { StaffQywxOAuthService } from '../services/staff-qywx-oauth.service';

/** 企微 OAuth2 错误码 → 可读业务提示（不回显上游原文/敏感参数） */
const WECOM_OAUTH_ERROR_MESSAGES: Record<number, string> = {
  40001: '企业微信授权失败：应用凭据无效（secret 错误或已重置）',
  40013: '企业微信授权失败：企业 CorpID 无效',
  40014: '企业微信授权失败：access_token 无效',
  40029: '授权 code 无效或已使用，请返回员工端重新发起授权',
  42001: '企业微信授权失败：access_token 已过期，请重试',
  48001: '企业微信授权失败：应用无权限调用该接口（权限不足）',
  60011: '企业微信授权失败：成员不在应用可见范围或接口无权限',
  60020: '企业微信授权失败：可信 IP 校验未通过',
};

function describeWecomOAuthError(err: WecomApiError): string {
  const mapped = WECOM_OAUTH_ERROR_MESSAGES[err.errcode];
  if (mapped) return mapped;
  if (err.errcode > 0) return `企业微信授权失败（errcode: ${err.errcode}），请联系管理员`;
  return '企业微信授权失败，请稍后重试或联系管理员';
}

/** mono bind_wecom_identity 的 reason → 中文页面文案 */
export const BIND_WECOM_IDENTITY_REASON_MESSAGES: Record<StaffBindWecomIdentityReason, string> = {
  INVALID_INPUT: '提交的身份信息不完整或格式不正确，请联系管理员核对。',
  NO_PERSON_MATCH: '未找到与您的企微身份或手机号匹配的人员档案，请联系管理员核对人员信息。',
  MULTIPLE_PERSON: '匹配到多个人员档案，无法自动绑定，请联系管理员确认真实归属。',
  SHARED_PHONE: '该手机号被多人共用，无法自动绑定，请联系管理员处理。',
  WECOM_BOUND_OTHER: '该企业微信账号已绑定其他人员，请联系管理员处理。',
  STAFF_DISABLED: '对应的员工账号已停用，请联系管理员处理。',
  CONFLICT: '人员绑定信息存在冲突，请联系管理员处理。',
};
const DEFAULT_BIND_REASON_MESSAGE = '企微身份绑定失败，请联系管理员处理。';

const STATE_FAILURE_MESSAGES = {
  STATE_EXPIRED: '授权链接已过期，请返回员工端重新发起授权。',
  STATE_REPLAYED: '授权链接已使用，请返回员工端重新发起授权。',
  STATE_INVALID: '授权链接无效，请返回员工端重新发起授权。',
} as const;

/** HTML 转义（所有拼入页面的动态文案统一经此处理，防 XSS） */
export function escapeHtml(input: string): string {
  const map: Record<string, string> = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  };
  return String(input).replace(/[&<>"']/g, (c) => map[c] ?? c);
}

function pageStyle(): string {
  return `
  *{box-sizing:border-box}
  body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#f5f6f8;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;color:#1f2329}
  .card{width:calc(100% - 48px);max-width:360px;background:#fff;border-radius:16px;padding:32px 24px;text-align:center;box-shadow:0 8px 24px rgba(31,35,41,.08)}
  .icon{width:56px;height:56px;border-radius:50%;margin:0 auto 16px;display:flex;align-items:center;justify-content:center;font-size:28px;font-weight:600;color:#fff}
  .icon.ok{background:#07c160}
  .icon.fail{background:#e34d59}
  h1{font-size:18px;line-height:26px;margin:0 0 8px;font-weight:600}
  p{font-size:14px;line-height:22px;margin:0 0 24px;color:#5c6370;word-break:break-word}
  button{width:100%;height:44px;border:none;border-radius:22px;background:#07c160;color:#fff;font-size:16px;font-weight:500}
  button:active{opacity:.85}
  `;
}

const WX_BACK_SCRIPT = `<script src="https://res.wx.qq.com/open/js/jweixin-1.6.0.js"></script>
<script>
function goBack() {
  try {
    if (window.wx && wx.miniProgram && typeof wx.miniProgram.navigateBack === 'function') {
      wx.miniProgram.navigateBack({ fail: function () { history.back(); } });
      return;
    }
  } catch (e) {}
  history.back();
}
</script>`;

function renderSuccessPage(): string {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1" />
<title>企微授权成功</title>
<style>${pageStyle()}</style>
</head>
<body>
<main class="card">
  <div class="icon ok">✓</div>
  <h1>授权成功</h1>
  <p>授权成功，正在返回员工端登录…</p>
  <button type="button" onclick="goBack()">返回员工端</button>
</main>
${WX_BACK_SCRIPT}
<script>setTimeout(goBack, 800);</script>
</body>
</html>`;
}

function renderFailurePage(message: string): string {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1" />
<title>企微授权未完成</title>
<style>${pageStyle()}</style>
</head>
<body>
<main class="card">
  <div class="icon fail">!</div>
  <h1>授权未完成</h1>
  <p>${escapeHtml(message)}</p>
  <button type="button" onclick="goBack()">返回员工端</button>
</main>
${WX_BACK_SCRIPT}
</body>
</html>`;
}

/**
 * 员工端企微 OAuth2 授权页（公开 H5，免登录；由 staffapp web-view 打开）：
 * - GET /api/staff/qywx-oauth/start：生成一次性签名 state，302 到企微授权页
 *   （redirect_uri = <对外基址>/api/staff/qywx-oauth/callback）
 * - GET /api/staff/qywx-oauth/callback：验 state（签名/过期/一次性 nonce）→
 *   WecomApiService.getOAuthUser 取 userid + 规范化 mobile → 本地匹配
 *   Employee / StoreStaff → StaffMonoClientService.bindWecomIdentity 写回 mono
 *   → 服务端渲染结果页（成功自动 wx.miniProgram.navigateBack 返回员工端；
 *   失败展示中文原因 + 返回按钮，不自动返回）。
 *
 * 对外基址优先级：env/平台参数 STAFF_OAUTH_PUBLIC_URL → PUBLIC_API_URL → 请求 Host 推导。
 * 不暴露 token/内部错误细节；code 不落库不写日志（仅记 userid / reason）。
 */
@Public()
@Controller('staff/qywx-oauth')
export class StaffQywxOAuthController {
  private readonly logger = new Logger(StaffQywxOAuthController.name);

  constructor(
    private readonly settings: SettingsService,
    private readonly wecomApi: WecomApiService,
    private readonly monoClient: StaffMonoClientService,
    private readonly oauthService: StaffQywxOAuthService,
  ) {}

  @Get('start')
  start(@Req() req: Request, @Res() res: Response): void {
    let oauthUrl: string;
    try {
      const base = this.resolvePublicBaseUrl(req);
      const redirectUri = `${base}/api/staff/qywx-oauth/callback`;
      const state = this.oauthService.createState();
      oauthUrl = this.wecomApi.buildOAuthUrl(redirectUri, state);
    } catch (err) {
      if (err instanceof WecomNotConfiguredError) {
        this.logger.warn(`qywx oauth start 未配置: ${err.message}`);
        this.sendHtml(
          res,
          503,
          renderFailurePage('企业微信授权未配置，请联系管理员在平台参数中配置企业微信应用凭据。'),
        );
        return;
      }
      this.logger.error(
        `qywx oauth start 异常: ${err instanceof Error ? err.message : String(err)}`,
      );
      this.sendHtml(res, 500, renderFailurePage('授权页暂时无法访问，请稍后重试。'));
      return;
    }
    res.redirect(302, oauthUrl);
  }

  @Get('callback')
  async callback(
    @Query('code') code: string | undefined,
    @Query('state') state: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    const stateResult = await this.oauthService.verifyAndConsumeState(state);
    if (!stateResult.ok) {
      this.logger.warn(`qywx oauth callback state 校验失败: ${stateResult.reason}`);
      this.sendHtml(
        res,
        400,
        renderFailurePage(STATE_FAILURE_MESSAGES[stateResult.reason ?? 'STATE_INVALID']),
      );
      return;
    }

    const trimmedCode = typeof code === 'string' ? code.trim() : '';
    if (!trimmedCode) {
      this.logger.warn('qywx oauth callback 缺少 code');
      this.sendHtml(res, 400, renderFailurePage('缺少授权参数，请返回员工端重新发起授权。'));
      return;
    }

    let oauthUser: { userid: string; mobile?: string; name?: string };
    try {
      oauthUser = await this.wecomApi.getOAuthUser(trimmedCode);
    } catch (err) {
      this.logger.warn(
        `qywx oauth 换取企微身份失败: ${
          err instanceof WecomApiError
            ? `errcode=${err.errcode}`
            : err instanceof Error
              ? err.name
              : 'unknown'
        }`,
      );
      this.sendHtml(res, 200, renderFailurePage(this.describeWecomError(err)));
      return;
    }

    let match: Awaited<ReturnType<StaffQywxOAuthService['matchLocalIdentity']>>;
    try {
      match = await this.oauthService.matchLocalIdentity(oauthUser.userid, oauthUser.mobile);
    } catch (err) {
      this.logger.error(
        `qywx oauth 本地人员匹配失败 userid=${oauthUser.userid}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      this.sendHtml(res, 200, renderFailurePage('读取人员信息失败，请稍后重试或联系管理员。'));
      return;
    }

    if (!match.mobile) {
      this.logger.warn(`qywx oauth 未取得有效手机号 userid=${oauthUser.userid}`);
      this.sendHtml(
        res,
        200,
        renderFailurePage('未获取到有效手机号，请联系管理员核对企微手机号后重试。'),
      );
      return;
    }

    const body: StaffBindWecomIdentityRequest = {
      wecomUserId: oauthUser.userid,
      mobile: match.mobile,
      ...(match.matchedExpertId != null ? { matchedExpertId: match.matchedExpertId } : {}),
    };

    let bindResult: Awaited<ReturnType<StaffMonoClientService['bindWecomIdentity']>>;
    try {
      bindResult = await this.monoClient.bindWecomIdentity(body);
    } catch (err) {
      this.logger.error(
        `qywx oauth 绑定写回 mono 失败 userid=${oauthUser.userid}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      this.sendHtml(res, 200, renderFailurePage(this.describeMonoError(err)));
      return;
    }

    if (bindResult.ok) {
      this.logger.log(
        `qywx oauth 绑定成功 userid=${oauthUser.userid} matchedExpertId=${
          match.matchedExpertId ?? 'none'
        } personId=${bindResult.personId ?? 'none'}`,
      );
      this.sendHtml(res, 200, renderSuccessPage());
      return;
    }

    const reason = bindResult.reason;
    this.logger.warn(
      `qywx oauth 绑定未完成 userid=${oauthUser.userid} reason=${reason ?? 'UNKNOWN'}`,
    );
    this.sendHtml(
      res,
      200,
      renderFailurePage(
        (reason && BIND_WECOM_IDENTITY_REASON_MESSAGES[reason]) || DEFAULT_BIND_REASON_MESSAGE,
      ),
    );
  }

  /** 对外基址：STAFF_OAUTH_PUBLIC_URL → PUBLIC_API_URL → 请求 Host（含反代头） */
  private resolvePublicBaseUrl(req: Request): string {
    const configured = (
      this.settings.get('STAFF_OAUTH_PUBLIC_URL') ||
      this.settings.get('PUBLIC_API_URL') ||
      ''
    ).trim();
    if (configured) return configured.replace(/\/+$/, '');

    const headers = (req.headers ?? {}) as Record<string, string | string[] | undefined>;
    const firstHeader = (v: string | string[] | undefined): string =>
      (Array.isArray(v) ? v[0] : (v ?? '')).split(',')[0].trim();
    const protoHeader = firstHeader(headers['x-forwarded-proto']);
    const proto =
      protoHeader === 'https' || protoHeader === 'http' ? protoHeader : req.protocol || 'http';
    const host =
      firstHeader(headers['x-forwarded-host']) ||
      firstHeader(headers.host) ||
      (typeof (req as any).get === 'function' ? (req as any).get('host') : '');
    if (!host) {
      throw new Error('无法确定对外基址：请配置 STAFF_OAUTH_PUBLIC_URL 或 PUBLIC_API_URL');
    }
    return `${proto}://${host}`.replace(/\/+$/, '');
  }

  private describeWecomError(err: unknown): string {
    if (err instanceof WecomNotConfiguredError) {
      return '企业微信授权未配置，请联系管理员在平台参数中配置企业微信应用凭据。';
    }
    if (err instanceof WecomOAuthConsentRequiredError) {
      return '未获得手机号授权：请在授权页勾选同意手机号授权后重试。';
    }
    if (err instanceof WecomApiError) return describeWecomOAuthError(err);
    return '企业微信授权失败，请稍后重试或联系管理员。';
  }

  private describeMonoError(err: unknown): string {
    if (err instanceof ItemcodeConfigError) {
      return '员工身份绑定服务暂未配置，请联系管理员。';
    }
    if (
      err instanceof ItemcodeAuthError ||
      (err instanceof ItemcodeApiError && err.status === 403)
    ) {
      return '员工身份绑定服务授权异常，请联系管理员核对中台凭据权限。';
    }
    if (err instanceof ItemcodeNetworkError) {
      return '员工身份绑定服务连接失败，请稍后重试。';
    }
    return '员工身份绑定服务暂时不可用，请稍后重试或联系管理员。';
  }

  private sendHtml(res: Response, status: number, html: string): void {
    res.status(status);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.send(html);
  }
}

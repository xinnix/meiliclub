import { BadRequestException, Controller, Get, Query, Res, UseGuards } from '@nestjs/common';
import { Response } from 'express';
import * as crypto from 'crypto';
import { Public } from '../../auth/decorators/decorators';
import { CurrentMember } from '../decorators/current-member';
import { MemberJwtGuard } from '../guards/member-jwt.guard';
import { SettingsService } from '../../settings/settings.service';
import { SidebarAuthService } from '../services/sidebar-auth.service';

/**
 * 侧边栏企微 OAuth2（Member 身份，静默授权）
 * authorize → 企微授权页(code) → callback → 白名单校验 → 302 带 token 回前端
 */
@Controller('sidebar/oauth')
export class SidebarOauthController {
  constructor(
    private readonly authService: SidebarAuthService,
    private readonly settings: SettingsService,
  ) {}

  /** 跳转企微网页授权（snsapi_base 静默），state 防 CSRF；next 编码进 state 以在回调后还原前端路由 hash（物料页深链） */
  @Public()
  @Get('authorize')
  authorize(@Query('next') next: string | undefined, @Res() res: Response) {
    const callbackUrl = this.settings.get('SIDEBAR_CALLBACK_URL') ?? '';
    if (!callbackUrl) {
      throw new BadRequestException('未配置 SIDEBAR_CALLBACK_URL（OAuth 回调地址）');
    }
    // 只接受 # 开头的站内 hash（拼在回调 URL 的 # 位置，不构成开放重定向）
    const hash = next && next.startsWith('#') ? next : '';
    const state =
      crypto.randomBytes(8).toString('hex') +
      (hash ? `.${Buffer.from(hash).toString('base64url')}` : '');
    return res.redirect(this.authService.buildOAuthUrl(callbackUrl, state));
  }

  /** OAuth 回调：code 换 Member JWT → 302 携 token + 原始 hash 回侧边栏前端（前端 replaceState 清地址栏） */
  @Public()
  @Get('callback')
  async callback(
    @Query('code') code: string,
    @Query('state') state: string | undefined,
    @Res() res: Response,
  ) {
    const { token } = await this.authService.exchangeCodeForMember(code);
    const frontUrl = this.settings.get('SIDEBAR_EXTERNAL_URL') ?? '';
    if (!frontUrl) {
      throw new BadRequestException('未配置 SIDEBAR_EXTERNAL_URL（侧边栏前端地址）');
    }
    let hash = '';
    const [_, encoded] = state?.split('.') ?? [];
    if (encoded) {
      try {
        const decoded = Buffer.from(encoded, 'base64url').toString('utf8');
        if (decoded.startsWith('#')) hash = decoded;
      } catch {
        // state 异常不阻断登录，仅丢失深链
      }
    }
    return res.redirect(`${frontUrl}?token=${encodeURIComponent(token)}${hash}`);
  }

  /** 当前成员身份 */
  @UseGuards(MemberJwtGuard)
  @Get('me')
  me(@CurrentMember() member: { userId: string; corpId: string }) {
    return { member };
  }
}

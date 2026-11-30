import { Body, Controller, Get, Headers, Post, Query, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  AdvisorPluginResultSchema,
  GetAdvisorQuerySchema,
  RotateAdvisorSchema,
} from '@meiliclub/shared';
import { CurrentUser } from '../../auth/decorators/decorators';
import { OptionalUserJwtAuthGuard } from '../../assistant/guards/optional-user-jwt.guard';
import { AdvisorAssignService, type AdvisorSubject } from '../services/advisor-assign.service';

/** 匿名身份标识校验（与 mall assistant 同口径） */
const ANON_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

/**
 * 专属顾问（小程序 REST，user JWT 可选）—— advisor-assignment-plan §3.3
 *
 * 主体锚优先级：user JWT → `x-anon-id` → 临时（不落库）。
 * 宿主（`x-client-host`）：mp-weixin 才允许插件投递，H5 / 企微宿主一律二维码兜底。
 * 限流：GET 60/min、rotate 5/min（端点级覆盖全局 100/min）。
 */
@Controller('employees/advisor')
@UseGuards(OptionalUserJwtAuthGuard)
export class AdvisorController {
  constructor(private readonly advisorService: AdvisorAssignService) {}

  @Get()
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  async get(
    @CurrentUser() user: { id: string; type: string } | undefined,
    @Headers('x-anon-id') anonId?: string,
    @Headers('x-client-host') host?: string,
    @Query('source') source?: string,
  ) {
    const parsed = GetAdvisorQuerySchema.parse({ source: source || undefined });
    const subject = AdvisorController.resolveSubject(user, anonId);
    const result = await this.advisorService.resolve(subject, parsed.source, {
      host,
      anonId: anonId && ANON_ID_RE.test(anonId) ? anonId : undefined,
    });
    return result.view;
  }

  @Post('rotate')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async rotate(
    @CurrentUser() user: { id: string; type: string } | undefined,
    @Body() body: unknown,
    @Headers('x-anon-id') anonId?: string,
    @Headers('x-client-host') host?: string,
  ) {
    const parsed = RotateAdvisorSchema.parse(body ?? {});
    const subject = AdvisorController.resolveSubject(user, anonId);
    if (!subject) {
      // 换人必须有主体（换人配额按主体累计，临时主体无法约束）
      return { error: 'REQUEST_IDENTITY_REQUIRED', message: '请先登录后再更换顾问' };
    }
    const result = await this.advisorService.rotate(subject, parsed.source, { host });
    return result.view;
  }

  /**
   * 「联系我」插件 completemessage 回告：仅作对账审计，不作归属依据
   * （name/headurl 非稳定键，归属走 state 归因 + unionid 反推）
   */
  @Post('plugin-result')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  pluginResult(@Body() body: unknown) {
    // 校验形状后落日志：errcode -3002/-3004/-3005/-3006/-3008 是已知分支
    const parsed = AdvisorPluginResultSchema.safeParse(body);
    if (!parsed.success) return { ok: false };
    return { ok: true, errcode: parsed.data.errcode };
  }

  /**
   * 主体解析（§9.9：OptionalUserJwtAuthGuard 下 @CurrentUser 可能 undefined，
   * 必须按 user?.type 判类型，不能直接 user.id）
   */
  private static resolveSubject(
    user: { id: string; type: string } | undefined,
    anonId?: string,
  ): AdvisorSubject | null {
    if (user?.type === 'user' && user.id) return { type: 'USER', id: user.id };
    if (anonId && ANON_ID_RE.test(anonId)) return { type: 'ANON', id: anonId };
    return null;
  }
}

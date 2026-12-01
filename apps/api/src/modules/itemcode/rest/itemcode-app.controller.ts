import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Post,
  Query,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import { JwtAuthGuard } from '../../../core/guards/jwt.guard';
import { CurrentUser, Public } from '../../auth/decorators/decorators';
import { ItemcodeClaimService } from '../services/itemcode-claim.service';
import { ItemcodeHttpExceptionFilter } from './itemcode-error.filter';

/** zod 校验失败 → 400（points.controller 同款） */
function parseOrBadRequest<T>(schema: z.ZodType<T>, data: unknown): T {
  const result = schema.safeParse(data);
  if (!result.success) {
    const issue = result.error.issues[0];
    const path = issue?.path.join('.');
    throw new BadRequestException(
      path ? `${path}: ${issue.message}` : issue?.message || '参数错误',
    );
  }
  return result.data;
}

const CodeBodySchema = z.object({
  /** 码链接路径末段（密文 base64url，小程序入口页从启动参数解出） */
  code: z.string().min(1),
});

const VerifyBodySchema = CodeBodySchema.extend({
  /** 验真坐标（可选，窜货预警用） */
  latitude: z.number().nullable().optional(),
  longitude: z.number().nullable().optional(),
});

/**
 * 小程序端扫码旅程 REST（itemcode-mall-plan §7.4）。
 *
 * inspect / verify 匿名可访问（验真页允许未登录查看），按 IP 限频防刷出
 * 窜货误报；claim / 轮询 outcome 要求 user JWT（D14：登录并授权手机号）。
 * 中台侧调用与配置错误以结构化错误透出（ItemcodeError 子类 message 已可读）。
 */
@Controller('itemcode/code')
@UseFilters(ItemcodeHttpExceptionFilter)
export class ItemcodeAppController {
  constructor(private readonly claim: ItemcodeClaimService) {}

  /** 查码品牌（入口页品牌路由；只解密不写流水，中台不记验真次数） */
  @Public()
  @Post('inspect')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  inspect(@Body() body: unknown) {
    const { code } = parseOrBadRequest(CodeBodySchema, body);
    return this.claim.inspectCode(code);
  }

  /** 品牌路由：码品牌 = 部署品牌 → self（继续验真领取）；否则 other（提示去品牌小程序） */
  @Public()
  @Get('route')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  route(@Query('code') code: string) {
    if (!code) {
      throw new BadRequestException('缺少 code');
    }
    return this.claim.routeCode(code);
  }

  /** 验真（中台写验真流水并触发窜货预警——限频更紧；附加商城积分数额） */
  @Public()
  @Post('verify')
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  verify(@Body() body: unknown) {
    const { code, latitude, longitude } = parseOrBadRequest(VerifyBodySchema, body);
    return this.claim.verifyForApp(code, { latitude, longitude });
  }

  /** 领取（登录 + 已授权手机号；未绑手机号由服务抛 400 引导） */
  @UseGuards(JwtAuthGuard)
  @Post('claim')
  claimForUser(@CurrentUser('id') userId: string, @Body() body: unknown) {
    const { code } = parseOrBadRequest(CodeBodySchema, body);
    return this.claim.claimForUser(userId, code);
  }

  /** 领取结果轮询（响应为 PENDING 时的「稍后到账」页用） */
  @UseGuards(JwtAuthGuard)
  @Get('claim/outcome')
  claimOutcome(@CurrentUser('id') userId: string, @Query('claimRequestId') claimRequestId: string) {
    if (!claimRequestId) {
      throw new BadRequestException('缺少 claimRequestId');
    }
    return this.claim.getClaimOutcome(userId, claimRequestId);
  }
}

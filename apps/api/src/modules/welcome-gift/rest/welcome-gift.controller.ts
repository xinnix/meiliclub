import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Injectable,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ClaimWelcomeGiftInputSchema } from '@meiliclub/shared';
import { JwtAuthGuard } from '../../../core/guards/jwt.guard';
import { CurrentUser } from '../../auth/decorators/decorators';
import { WelcomeGiftService } from '../services/welcome-gift.service';

/**
 * 可选登录守卫：带有效 user JWT 时解析 req.user，未携带/失效时放行（req.user = null）。
 * 供 GET /api/mall/welcome-gifts/active 支持未登录公开预览与已登录资格判定同口返回。
 */
@Injectable()
class OptionalJwtAuthGuard extends AuthGuard('jwt') {
  handleRequest(_err: unknown, user: any) {
    return user && user.type === 'user' ? user : null;
  }
}

@Controller('mall/welcome-gifts')
export class WelcomeGiftController {
  constructor(private readonly welcomeGiftService: WelcomeGiftService) {}

  /** 获取当前启用新人礼（未登录公开预览；已登录附带 claimStatus / 已领券清单 / boundStoreId） */
  @Get('active')
  @UseGuards(OptionalJwtAuthGuard)
  getActive(
    @CurrentUser() user: { id: string; type?: string } | null,
    @Query('packId') packId?: string,
  ) {
    const userId = user?.type === 'user' ? user.id : null;
    return this.welcomeGiftService.getActivePack(userId, packId?.trim() || undefined);
  }

  /** 一键领取新人礼多券组合（需登录） */
  @Post(':packId/claim')
  @UseGuards(JwtAuthGuard)
  claim(@CurrentUser('id') userId: string, @Param('packId') packId: string, @Body() body: unknown) {
    const parsed = ClaimWelcomeGiftInputSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues[0]?.message || '参数错误');
    }
    return this.welcomeGiftService.claimPack(userId, packId, parsed.data.source);
  }
}

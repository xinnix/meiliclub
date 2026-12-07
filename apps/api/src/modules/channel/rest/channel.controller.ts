import { BadRequestException, Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { ChannelStoreListQuerySchema, RebindChannelBindingSchema } from '@meiliclub/shared';
import { JwtAuthGuard } from '../../../core/guards/jwt.guard';
import { CurrentUser } from '../../auth/decorators/decorators';
import { ChannelService } from '../services/channel.service';
import { ChannelBindingService } from '../services/channel-binding.service';

/** zod 校验失败 → 400，把第一条 issue 转成可读信息（同 points/mall 范式） */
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

/**
 * 渠道绑定（小程序，user JWT）：
 * - 门店列表（选店页）：距离升序 + 在册美容师数 + 名称/地址搜索
 * - 我的绑定：门店 + 美容师 + 换绑剩余次数
 * - 换绑门店：12 个月内最多 2 次
 */
@Controller('channel')
@UseGuards(JwtAuthGuard)
export class ChannelController {
  constructor(
    private readonly channelService: ChannelService,
    private readonly bindingService: ChannelBindingService,
  ) {}

  @Get('stores')
  listStores(@Query() query: Record<string, string>) {
    return this.channelService.listStores(parseOrBadRequest(ChannelStoreListQuerySchema, query));
  }

  @Get('binding')
  getBinding(@CurrentUser('id') userId: string) {
    return this.bindingService.getMine(userId);
  }

  @Post('binding/rebind')
  rebind(@CurrentUser('id') userId: string, @Body() body: unknown) {
    const data = parseOrBadRequest(RebindChannelBindingSchema, body);
    return this.bindingService.rebind(userId, data.storeId);
  }
}

import { Module } from '@nestjs/common';
import { ChannelController } from './rest/channel.controller';
import { ChannelService } from './services/channel.service';
import { ChannelBindingService } from './services/channel-binding.service';
import { ChannelPairingService } from './services/channel-pairing.service';

/**
 * 渠道绑定模块（A-P3 渠道地基）：
 * - 小程序 REST：门店列表 / 我的绑定 / 换绑；
 * - ChannelBindingService：绑定状态机，并被 WecomModule 加好友回调消费（活码 → 美容师绑定）；
 * - ChannelPairingService：美容师 ↔ 企微成员手机号配对与报表。
 * 只依赖全局 PrismaService/EventService，不 import WecomModule（避免与加好友挂接成环）。
 */
@Module({
  controllers: [ChannelController],
  providers: [ChannelService, ChannelBindingService, ChannelPairingService],
  exports: [ChannelBindingService, ChannelPairingService],
})
export class ChannelModule {}

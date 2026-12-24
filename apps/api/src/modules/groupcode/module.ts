import { Module } from '@nestjs/common';
import { WecomModule } from '../wecom/module';
import { StoreGroupCodeService } from './services/store-group-code.service';

/**
 * 门店客户群（群活码）模块。
 * 一店一个企微「客户群-加入群聊」add_join_way 配置；联动 WecomApiService。
 * StoreGroupCodeService 带 @Cron 定时同步，必须单一 Module 声明（多模块重复 providers 会多次触发）。
 */
@Module({
  imports: [WecomModule],
  providers: [StoreGroupCodeService],
  exports: [StoreGroupCodeService],
})
export class GroupcodeModule {}

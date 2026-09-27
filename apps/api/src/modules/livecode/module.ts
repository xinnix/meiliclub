import { Module } from '@nestjs/common';
import { WecomModule } from '../wecom/module';
import { LiveCodeService } from './services/livecode.service';

/**
 * 企微「联系我」活码管理模块（F8 站外获客）。
 * 创建/编辑/启停用联动企微 add/update/del_contact_way，依赖 WecomModule 的 WecomApiService。
 */
@Module({
  imports: [WecomModule],
  providers: [LiveCodeService],
  exports: [LiveCodeService],
})
export class LivecodeModule {}

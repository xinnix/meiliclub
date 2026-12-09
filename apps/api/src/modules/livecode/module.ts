import { Module } from '@nestjs/common';
import { WecomModule } from '../wecom/module';
import { LiveCodeService } from './services/livecode.service';
import { StoreLiveCodeBatchService } from './services/store-livecode-batch.service';

/**
 * 企微「联系我」活码管理模块（F8 站外获客）。
 * 创建/编辑/启停用联动企微 add/update/del_contact_way，依赖 WecomModule 的 WecomApiService。
 * StoreLiveCodeBatchService：门店活码批量生成绑定（区域码强化）。
 */
@Module({
  imports: [WecomModule],
  providers: [LiveCodeService, StoreLiveCodeBatchService],
  exports: [LiveCodeService, StoreLiveCodeBatchService],
})
export class LivecodeModule {}

import { Module } from '@nestjs/common';
import { AreaCodeService } from './services/area-code.service';
import { AreaCodePublicController } from './rest/area-code-public.controller';

/**
 * 区域码模块（扫码就近匹配门店）。
 * 区域码为本地生成（非企微码），不依赖 WecomModule；公开 REST 供 H5 落地页同域 fetch。
 */
@Module({
  controllers: [AreaCodePublicController],
  providers: [AreaCodeService],
  exports: [AreaCodeService],
})
export class AreacodeModule {}

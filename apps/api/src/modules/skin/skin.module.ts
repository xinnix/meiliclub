import { Module } from '@nestjs/common';
import { FileStorageService } from '../../shared/services/file-storage.service';
import { VisionModule } from '../vision/module';
import { SkinController } from './skin.controller';
import { SkinService } from './skin.service';
import { ServiceCatalogService } from './service-catalog.service';
import { ServiceCatalogController } from './rest/service-catalog.controller';

/**
 * 测肤域（定制方案 §7.3）：顾客自助软测肤，管线移植自开颜，入口身份为小程序登录用户。
 * EventService/SettingsService/Prisma 全局；FileStorageService 按先例自行 re-provide；
 * VisionModule 提供视觉提取（单次声明，A-P3 仪器导入复用）。
 */
@Module({
  imports: [VisionModule],
  controllers: [SkinController, ServiceCatalogController],
  providers: [SkinService, ServiceCatalogService, FileStorageService],
})
export class SkinModule {}

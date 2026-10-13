import {
  BadRequestException,
  Controller,
  ForbiddenException,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { JwtAuthGuard } from '../../../core/guards/jwt.guard';
import { CurrentUser } from '../../auth/decorators/decorators';
import { ExternalOrderService } from '../services/external-order.service';

interface AdminRequestUser {
  id: string;
  permissions?: string[];
  roles?: { slug?: string }[];
}

/**
 * 公域订单导入 REST（admin JWT）。
 * Excel 是一次性消费数据（解析完即弃），故 multipart 直传内存解析，
 * 不复用图片专用的 upload 模块。
 */
@Controller('external-orders')
@UseGuards(JwtAuthGuard)
export class ExternalOrderAdminController {
  constructor(private readonly externalOrderService: ExternalOrderService) {}

  @Post('import')
  @UseInterceptors(FileInterceptor('file'))
  async import(@UploadedFile() file: any, @CurrentUser() user: AdminRequestUser) {
    const allowed =
      user.roles?.some((r) => r?.slug === 'super_admin') ||
      user.permissions?.includes('externalOrder:import');
    if (!allowed) throw new ForbiddenException('缺少导入公域订单权限');

    if (!file?.buffer?.length) throw new BadRequestException('请上传抖店导出的订单 Excel 文件');
    if (file.size > 10 * 1024 * 1024) throw new BadRequestException('文件不能超过 10MB');
    if (!/\.xlsx$/i.test(file.originalname || '')) {
      throw new BadRequestException('仅支持抖店后台导出的 .xlsx 订单报表');
    }

    const report = await this.externalOrderService.importDouyinOrders(file.buffer, user.id);
    return { success: true, data: report };
  }
}

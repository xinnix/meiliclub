import {
  Body,
  Controller,
  Get,
  Post,
  Put,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { StaffJwtGuard } from '../../staff/guards/staff-jwt.guard';
import { Staff } from '../../staff/staff.tokens';
import { MerchantService } from '../services/merchant.service';
import { FileStorageService } from '../../../shared/services/file-storage.service';
import { ValidationException } from '../../../core/exceptions';
import type { StaffIdentity } from '../../staff/staff.tokens';

/** 进件证照图片规则：与素材库图片同口径（5MB，白名单 MIME） */
const IMAGE_MIMES = ['image/jpeg', 'image/png', 'image/bmp', 'image/webp'];
const MAX_SIZE = 5 * 1024 * 1024;

/**
 * staffapp 商户进件端点（/api/staff/merchants/**，StaffJwtGuard）。
 * staffapp mall.ts 的 mallRequest() 按 {success, data} 包裹形状消费（全局
 * TransformInterceptor 产物），无契约冻结约束——一期新增端点。
 */
@Controller('staff/merchants')
@UseGuards(StaffJwtGuard)
export class StaffMerchantController {
  constructor(
    private readonly merchantService: MerchantService,
    private readonly fileStorage: FileStorageService,
  ) {}

  /** 首页视图：可进件主体 + 商户/申请单状态 */
  @Get('my')
  async my(@Staff() staff: StaffIdentity) {
    return this.merchantService.getMyOverview(staff);
  }

  /** 保存/更新草稿表单（敏感字段服务端加密落库） */
  @Put('my/form')
  async saveForm(@Staff() staff: StaffIdentity, @Body() body: { form?: unknown }) {
    return this.merchantService.saveMyForm(staff, body?.form);
  }

  /** 提交草稿到微信（媒体转传 + 敏感字段加密 + apply4sub） */
  @Post('my/submit')
  async submit(@Staff() staff: StaffIdentity) {
    return this.merchantService.submitMyForm(staff);
  }

  /** 申请单详情（脱敏）：状态 + 驳回原因 + 汇款验证 + 签约链接 */
  @Get('my/applyment')
  async detail(@Staff() staff: StaffIdentity) {
    return this.merchantService.getMyApplyment(staff);
  }

  /** 触发查单同步（前端轮询兜底：回调丢失时手动刷新状态） */
  @Post('my/sync')
  async sync(@Staff() staff: StaffIdentity) {
    return this.merchantService.staffSync(staff);
  }

  /** 证照图片上传（营业执照/身份证/门店照/小程序截图），落 merchant-apply/ 目录 */
  @Post('media')
  @UseInterceptors(FileInterceptor('file'))
  async uploadMedia(@UploadedFile() file: any) {
    if (!file?.buffer) throw new ValidationException('未接收到文件');
    if (!IMAGE_MIMES.includes(file.mimetype)) {
      throw new ValidationException('仅支持 JPG、PNG、BMP、WEBP 格式的图片');
    }
    if (file.size > MAX_SIZE) {
      throw new ValidationException('图片大小不能超过 5MB');
    }
    const result = await this.fileStorage.upload(file, 'merchant-apply');
    // 相对存储键（merchant-apply/xxx.jpg）：服务端转传微信媒体接口时读回字节用
    const urlPath = result.url.replace(/^https?:\/\/[^/]+/i, '');
    return { url: result.url, path: urlPath.replace(/^\//, ''), fileName: result.fileName };
  }
}

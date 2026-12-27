import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { StaffJwtGuard } from '../guards/staff-jwt.guard';
import { Staff } from '../staff.tokens';
import type { StaffIdentity } from '../staff.tokens';
import { StaffSettlementService } from '../services/staff-settlement.service';
import { FileStorageService } from '../../../shared/services/file-storage.service';
import { ValidationException } from '../../../core/exceptions';
import { detectWebImageFormat } from '../../../shared/utils/image-format';
import {
  StaffSettlementBatchListQuerySchema,
  StaffSettlementLedgerListQuerySchema,
} from '@meiliclub/shared';

/** 发票图片规则：JPG/PNG/WEBP，≤5MB，按真实字节魔数校验 */
const INVOICE_IMAGE_MIMES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_INVOICE_IMAGE_SIZE = 5 * 1024 * 1024;

/**
 * 员工端分账批次 / 发票端点（/api/staff/settlement/**，StaffJwtGuard）：
 * - GET  /batches                   批次列表 + 待结/在批/已结汇总（按身份范围）
 * - GET  /batches/:id               批次详情（含明细与流水信息）
 * - POST /batches/:id/invoice       经销商/店长向本人 DRAFT 批次提交发票 → INVOICED
 * - POST /invoice-media             发票图片上传（multipart file，落 uploads/settlement-invoices/）
 * - GET  /ledgers                   订单级分账明细列表（按身份范围 + 份额状态筛选 + 汇总）
 * - GET  /ledger/:id                单条流水只读详情（原 item 121 入口保留）
 * 范围校验在 StaffSettlementService（HQ/DEALER/STORE/SELF-expert，不走后台权限）。
 */
@Controller('staff/settlement')
@UseGuards(StaffJwtGuard)
export class StaffSettlementController {
  constructor(
    private readonly staffSettlement: StaffSettlementService,
    private readonly fileStorage: FileStorageService,
  ) {}

  @Get('batches')
  listBatches(@Staff() staff: StaffIdentity, @Query() query: Record<string, any>) {
    const parsed = StaffSettlementBatchListQuerySchema.safeParse(query ?? {});
    if (!parsed.success) {
      throw new ValidationException(parsed.error.issues?.[0]?.message ?? '批次列表查询参数不合法');
    }
    return this.staffSettlement.listBatchesForStaff(staff, parsed.data);
  }

  @Get('batches/:id')
  getBatch(@Staff() staff: StaffIdentity, @Param('id') id: string) {
    return this.staffSettlement.getBatchForStaff(staff, id);
  }

  @Post('batches/:id/invoice')
  submitInvoice(@Staff() staff: StaffIdentity, @Param('id') id: string, @Body() body: unknown) {
    return this.staffSettlement.submitBatchInvoiceForStaff(staff, id, body);
  }

  /** 发票图片上传：multipart file，jpg/png/webp、≤5MB、魔数校验 */
  @Post('invoice-media')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 6 * 1024 * 1024, files: 1 } }))
  async uploadInvoiceMedia(@UploadedFile() file: any) {
    if (!file?.buffer) throw new ValidationException('未接收到文件');
    if (!INVOICE_IMAGE_MIMES.includes(file.mimetype)) {
      throw new ValidationException('仅支持 JPG、PNG、WEBP 格式的图片');
    }
    if (file.size > MAX_INVOICE_IMAGE_SIZE) {
      throw new ValidationException('图片大小不能超过 5MB');
    }
    const detected = detectWebImageFormat(file.buffer);
    if (detected === 'unknown') {
      throw new ValidationException('图片内容校验失败：仅支持 JPG、PNG、WEBP 格式的图片');
    }
    const result = await this.fileStorage.upload(file, 'settlement-invoices');
    return { url: result.url };
  }

  @Get('ledgers')
  listLedgers(@Staff() staff: StaffIdentity, @Query() query: Record<string, any>) {
    const parsed = StaffSettlementLedgerListQuerySchema.safeParse(query ?? {});
    if (!parsed.success) {
      throw new ValidationException(
        parsed.error.issues?.[0]?.message ?? '分账明细列表查询参数不合法',
      );
    }
    return this.staffSettlement.listLedgersForStaff(staff, parsed.data);
  }

  @Get('ledger/:id')
  getLedgerDetail(@Staff() staff: StaffIdentity, @Param('id') id: string) {
    return this.staffSettlement.getLedgerDetailForStaff(staff, id);
  }
}

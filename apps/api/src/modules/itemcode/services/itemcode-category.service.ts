import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { BaseService } from '../../../common/base.service';

/**
 * 产品类别（商城自建，非一物一码同步）：配积分倍率，同步产品归类后按 售价 × 倍率 算扫码积分。
 * 删除类别时产品行的 categoryId 由 FK SetNull 自动清空（回落默认倍率）。
 */
@Injectable()
export class ItemcodeCategoryService extends BaseService<'itemcodeCategory'> {
  constructor(prisma: PrismaService) {
    super(prisma, 'itemcodeCategory');
  }
}

import { Injectable } from '@nestjs/common';
import { BaseService } from '../../../common/base.service';
import { BusinessException } from '../../../core/exceptions';
import { PrismaService } from '../../../prisma/prisma.service';
import type { CreateMomentDraftPayload, UpdateMomentDraftPayload } from '@wesale/shared';

/** 仅这两种状态可编辑/删除/再次下发（已提交企微的内容不可变更） */
const EDITABLE_STATUSES = ['DRAFT', 'FAILED'];

/**
 * 朋友圈草稿 CRUD（backlog Phase 3 #4：内容辅助，不自动发）
 * 软删手动实现（prisma soft-delete 扩展不覆盖 MomentDraft，对齐 coupon 先例）
 */
@Injectable()
export class MomentDraftService extends BaseService<'momentDraft'> {
  constructor(prisma: PrismaService) {
    super(prisma, 'momentDraft');
  }

  private assertEditable(status: string) {
    if (!EDITABLE_STATUSES.includes(status)) {
      throw new BusinessException({
        message: '该草稿已提交企微，仅草稿或失败状态可编辑/删除',
        errorCode: 'MOMENT_DRAFT_LOCKED',
      });
    }
  }

  async createDraft(data: CreateMomentDraftPayload, adminId?: string) {
    return this.prisma.momentDraft.create({
      data: {
        title: data.title,
        content: data.content ?? '',
        images: data.images ?? [],
        purpose: data.purpose ?? null,
        productId: data.productId ?? null,
        receiverUserids: data.receiverUserids ?? [],
        createdById: adminId,
        updatedById: adminId,
      },
    });
  }

  async updateDraft(id: string, data: UpdateMomentDraftPayload, adminId?: string) {
    const draft = await this.prisma.momentDraft.findFirst({ where: { id, deletedAt: null } });
    if (!draft) {
      throw new BusinessException({
        message: '朋友圈草稿不存在',
        errorCode: 'MOMENT_DRAFT_NOT_FOUND',
      });
    }
    this.assertEditable(draft.status);
    return this.prisma.momentDraft.update({
      where: { id },
      data: { ...data, updatedById: adminId },
    });
  }

  /** 软删（保留下发审计记录） */
  async deleteDraft(id: string, adminId?: string) {
    const draft = await this.prisma.momentDraft.findFirst({ where: { id, deletedAt: null } });
    if (!draft) {
      throw new BusinessException({
        message: '朋友圈草稿不存在',
        errorCode: 'MOMENT_DRAFT_NOT_FOUND',
      });
    }
    this.assertEditable(draft.status);
    await this.prisma.momentDraft.update({
      where: { id },
      data: { deletedAt: new Date(), updatedById: adminId },
    });
    return { id };
  }
}

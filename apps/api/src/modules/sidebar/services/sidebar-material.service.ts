import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { SettingsService } from '../../settings/settings.service';
import { assembleFileUrl, resolveServerUrl } from '../../../shared/utils/file-url';
import type { ContentCarouselOutput } from '@wesale/shared';

interface MemberCtx {
  userId: string;
  corpId: string;
}

/**
 * 侧边栏物料页数据面（F10 P3）：派给当前成员的公域内容物料（小红书卡片组）。
 * 与客户维度 TaskPanel 不同维度（vision §4.1 两维度不合并）：物料不绑客户上下文。
 * 可见性 = ContentTask.EXPORTED 且 assigneeId = 当前成员 Employee（派发即派单，无主物料不可见）。
 */
@Injectable()
export class SidebarMaterialService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
  ) {}

  /** 派给我的物料列表（EXPORTED，近 20 条） */
  async listMaterials(member: MemberCtx) {
    const employeeId = await this.resolveMemberEmployeeId(member);
    if (!employeeId) return [];
    const tasks = await this.prisma.contentTask.findMany({
      where: {
        assigneeId: employeeId,
        status: 'EXPORTED',
        deletedAt: null,
        channel: { not: 'WECOM_MOMENT' },
      },
      orderBy: { updatedAt: 'desc' },
      take: 20,
      select: {
        id: true,
        title: true,
        channel: true,
        contentType: true,
        updatedAt: true,
        generatedAssetIds: true,
      },
    });
    return tasks.map((t) => ({
      id: t.id,
      title: t.title,
      channel: t.channel,
      contentType: t.contentType,
      imageCount: t.generatedAssetIds?.length ?? 0,
      updatedAt: t.updatedAt,
    }));
  }

  /** 物料详情：卡片文案（ContentCarouselOutput）+ 按序合成图 URL（拼 SERVER_URL 公网可加载） */
  async getMaterial(id: string, member: MemberCtx) {
    const employeeId = await this.resolveMemberEmployeeId(member);
    const task = await this.prisma.contentTask.findFirst({ where: { id, deletedAt: null } });
    // 派单可见性：非本人派发物料按不存在处理（不泄露 403 语义，同 resolveOwnedTask 先例）
    if (!task || task.status !== 'EXPORTED' || !employeeId || task.assigneeId !== employeeId) {
      throw new NotFoundException('物料不存在');
    }

    const ids = task.generatedAssetIds ?? [];
    const assets = ids.length
      ? await this.prisma.contentAsset.findMany({
          where: { id: { in: ids }, deletedAt: null },
          select: { id: true, assetUrl: true, caption: true },
        })
      : [];
    const byId = new Map(assets.map((a) => [a.id, a]));
    const serverUrl = resolveServerUrl(this.settings);
    const images = ids
      .map((assetId) => byId.get(assetId))
      .filter((a): a is (typeof assets)[number] => !!a)
      .map((a) => ({
        id: a.id,
        url: assembleFileUrl(a.assetUrl, serverUrl),
        caption: a.caption,
      }));

    const output = (task.output ?? null) as Partial<ContentCarouselOutput> | null;
    return {
      id: task.id,
      title: task.title,
      channel: task.channel,
      contentType: task.contentType,
      titleOptions: output?.titleOptions ?? [],
      body: output?.body ?? '',
      hashtags: output?.hashtags ?? [],
      publishNotes: output?.publishNotes ?? '',
      aiGenerated: output?.aiGenerated === true,
      disclaimer: output?.disclaimer ?? null,
      images,
    };
  }

  /** 企微成员 → Employee（同 SidebarTaskService.resolveMemberEmployeeId）；非顾问白名单返回 null */
  private async resolveMemberEmployeeId(member: MemberCtx): Promise<string | null> {
    const employee = await this.prisma.employee.findUnique({
      where: { wecomUserid: member.userId },
      select: { id: true },
    });
    return employee?.id ?? null;
  }
}

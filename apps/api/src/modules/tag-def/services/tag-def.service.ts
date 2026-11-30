import { Injectable, Logger } from '@nestjs/common';
import { TAG_NAME_MAX } from '@meiliclub/shared';
import { PrismaService } from '../../../prisma/prisma.service';

/**
 * 客户标签词表（TagDef，受控运营轴字典层）。
 * 存储不变：Contact.tags Json 仍是打标事实 SSOT；本服务只管「哪些词可用/待审」。
 * 消费方：CustomerProfileModule（画像 prompt 词表 + 出参过滤 + 建议落库）、
 * CustomerModule（分群编译枚举注入）、wecom contact-tag router（手动打标自动注册）。
 * 词表只增不减：不提供 ACTIVE 词删除/改名（改名必致 Contact.tags 历史漂移）。
 */
@Injectable()
export class TagDefService {
  private readonly logger = new Logger(TagDefService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** ACTIVE 词表（新收录优先），受词数与字符双预算截断——注入 prompt / 分群编译单源 */
  async listActiveForPrompt(limit: number, maxChars: number): Promise<string[]> {
    const rows = await this.prisma.tagDef.findMany({
      where: { status: 'ACTIVE' },
      orderBy: { createdAt: 'desc' },
      take: limit,
      select: { name: true },
    });
    const out: string[] = [];
    let chars = 0;
    for (const { name } of rows) {
      if (chars + name.length > maxChars) break;
      out.push(name);
      chars += name.length;
    }
    return out;
  }

  /** 运营手动建词（ACTIVE）；重名 ACTIVE 报错、重名 PENDING 提示走审批 */
  async createManual(name: string, note?: string, adminId?: string) {
    const trimmed = name.trim().slice(0, TAG_NAME_MAX);
    if (!trimmed) throw new Error('标签名不能为空');
    const existing = await this.prisma.tagDef.findUnique({ where: { name: trimmed } });
    if (existing) {
      throw new Error(
        existing.status === 'ACTIVE'
          ? `标签「${trimmed}」已在词表中`
          : `标签「${trimmed}」已在待审队列，请走批准流程`,
      );
    }
    return this.prisma.tagDef.create({
      data: { name: trimmed, note: note?.trim() || null, origin: 'MANUAL', createdById: adminId },
    });
  }

  /** 待审词批准 → ACTIVE */
  async approve(id: string, adminId?: string) {
    const row = await this.prisma.tagDef.updateMany({
      where: { id, status: 'PENDING' },
      data: { status: 'ACTIVE', origin: 'MANUAL', createdById: adminId },
    });
    if (row.count === 0) throw new Error('待审词不存在或已处理');
    return { approved: row.count };
  }

  /** 待审词拒绝（直接删除：未分发到任何客户，无追溯问题） */
  async reject(id: string) {
    const row = await this.prisma.tagDef.deleteMany({ where: { id, status: 'PENDING' } });
    if (row.count === 0) throw new Error('待审词不存在或已处理');
    return { rejected: row.count };
  }

  /**
   * 画像 suggestedTags 落待审队列：排除已在词表（vocab）与本次已选（tags）的词，
   * 其余 createMany skipDuplicates（已 ACTIVE/PENDING 静默跳过，不刷新）。
   * 副产品失败不影响画像主流程（对齐记忆合并容错语义）。
   */
  async registerSuggestions(candidates: string[], vocab: string[], chosenTags: string[] = []) {
    const seen = new Set([...vocab, ...chosenTags]);
    const names = [...new Set(candidates.map((n) => n.trim()).filter(Boolean))].filter(
      (n) => !seen.has(n),
    );
    if (names.length === 0) return { suggested: 0 };
    try {
      const res = await this.prisma.tagDef.createMany({
        data: names.map((name) => ({ name, status: 'PENDING', origin: 'AI' })),
        skipDuplicates: true,
      });
      return { suggested: res.count };
    } catch (err) {
      this.logger.warn(`registerSuggestions 失败（不影响画像）: ${String(err)}`);
      return { suggested: 0 };
    }
  }

  /** 手动打标/存量收录自动注册 ACTIVE 词（skipDuplicates，尽力而为不阻塞打标） */
  async ensureActive(names: string[], adminId?: string) {
    const unique = [...new Set(names.map((n) => n.trim().slice(0, TAG_NAME_MAX)).filter(Boolean))];
    if (unique.length === 0) return;
    try {
      await this.prisma.tagDef.createMany({
        data: unique.map((name) => ({
          name,
          status: 'ACTIVE',
          origin: 'MANUAL',
          createdById: adminId,
        })),
        skipDuplicates: true,
      });
    } catch (err) {
      this.logger.warn(`ensureActive 失败（不阻塞打标）: ${String(err)}`);
    }
  }

  /** 全量词表名（存量自由词「孤儿」判定的差集基准） */
  async listAllNames(): Promise<Set<string>> {
    const rows = await this.prisma.tagDef.findMany({ select: { name: true } });
    return new Set(rows.map((r) => r.name));
  }
}

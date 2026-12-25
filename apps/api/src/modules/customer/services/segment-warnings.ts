import { hasSegmentConditionType, type CustomerSegmentSpec } from '@meiliclub/shared';
import type { PrismaService } from '../../../prisma/prisma.service';

/**
 * 分群预览/编译共用的数据质量 warning（确定性、可操作）：
 * - 性别筛选：Contact.gender 存量默认 0（未知），回填脚本未跑时结果可能严重偏少
 *   （scripts/gender-backfill.ts 头部已说明「不回填则性别筛选上线即空结果」）
 */
export async function buildSegmentWarnings(
  prisma: PrismaService,
  spec: CustomerSegmentSpec,
): Promise<string[]> {
  const warnings: string[] = [];
  if (!hasSegmentConditionType(spec, 'gender')) return warnings;
  try {
    const rows = await prisma.$queryRaw<{ total: number; known: number }[]>`
      SELECT
        COUNT(*)::int AS "total",
        COUNT(*) FILTER (WHERE gender <> 0)::int AS "known"
      FROM contacts
      WHERE status <> 'ARCHIVED'
    `;
    const total = rows[0]?.total ?? 0;
    const known = rows[0]?.known ?? 0;
    if (total > 0 && known === 0) {
      warnings.push(
        `性别筛选可能漏人：存量客户性别均未回填（0/${total}），请先运行性别回填脚本 scripts/gender-backfill.ts`,
      );
    } else if (total >= 10 && known / total < 0.2) {
      warnings.push(
        `性别筛选可能漏人：仅 ${known}/${total} 个客户有性别信息，建议先回填存量性别（scripts/gender-backfill.ts）`,
      );
    }
  } catch {
    // 数据质量统计失败不阻塞分群预览/编译
  }
  return warnings;
}

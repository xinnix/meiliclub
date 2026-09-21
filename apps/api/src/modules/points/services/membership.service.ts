import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';

export interface MembershipLevelView {
  id: string;
  name: string;
  icon: string | null;
  benefits: string[];
}

export interface NextLevelView {
  name: string;
  minPaidAmountFen: number;
}

/**
 * 会员等级解析：按累计消费（Contact.paidAmountFen）匹配。
 * isActive 的等级按门槛降序，取第一个 threshold <= paidAmountFen；
 * 无命中返回 null（前端显示"普通会员"）。等级数量级 <10，实时查表即可。
 */
@Injectable()
export class MembershipService {
  constructor(private readonly prisma: PrismaService) {}

  async resolveLevel(paidAmountFen: number): Promise<{
    level: MembershipLevelView | null;
    nextLevel: NextLevelView | null;
  }> {
    const levels = await this.prisma.membershipLevel.findMany({
      where: { isActive: true },
      orderBy: { minPaidAmountFen: 'desc' },
    });

    const toView = (l: (typeof levels)[number]): MembershipLevelView => ({
      id: l.id,
      name: l.name,
      icon: l.icon,
      benefits: Array.isArray(l.benefits) ? (l.benefits as string[]) : [],
    });

    const level = levels.find((l) => l.minPaidAmountFen <= paidAmountFen);
    const higher = levels.filter((l) => l.minPaidAmountFen > paidAmountFen);
    // 下一等级取门槛最低的未达标等级
    const next = higher.length ? higher[higher.length - 1] : null;

    return {
      level: level ? toView(level) : null,
      nextLevel: next ? { name: next.name, minPaidAmountFen: next.minPaidAmountFen } : null,
    };
  }
}

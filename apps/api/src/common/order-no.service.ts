import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

/** 订单号日期部分之后的随机串长度（32 进制字符，去除了易混淆的 I/O/0/1） */
const ORDER_NO_RANDOM_LEN = 6;
const ORDER_NO_RETRY_LIMIT = 3;

/**
 * 订单号生成（全局服务）。
 * 从 OrderService 抽出：积分兑换建单（PointsModule）也需要生成订单号，
 * 而 PointsModule 不能反向依赖 ProductModule（会成环）。
 */
@Injectable()
export class OrderNoService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * 生成订单号：WS + yyyyMMdd + 6 位随机大写字母数字。
   * 随机化避免并发计数撞号，唯一冲突时重试。
   */
  async generate(): Promise<string> {
    const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

    for (let attempt = 0; attempt < ORDER_NO_RETRY_LIMIT; attempt++) {
      let rand = '';
      for (let i = 0; i < ORDER_NO_RANDOM_LEN; i++) {
        rand += chars[Math.floor(Math.random() * chars.length)];
      }
      const orderNo = `WS${dateStr}${rand}`;
      const exists = await this.prisma.order.findUnique({ where: { orderNo } });
      if (!exists) {
        return orderNo;
      }
    }
    throw new Error('订单号生成冲突，请重试');
  }
}

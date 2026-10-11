import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { SettingsService } from '../../settings/settings.service';
import { WecomApiService } from './wecom-api.service';

/**
 * OneID 归并：unionid 桥接企微 Contact 与小程序 User。
 *
 * 数据通道：
 * - 企微好友：externalcontact/get 返回 external_contact.unionid
 * - KF 访客（未加好友）：kf/customer/batchget 返回 unionid
 *
 * 归并规则（与 mall.claimOrder / 兑换卡核销一致）：
 * - 仅空写：contact.userId 为 null 才写，OneID 1:1 不覆盖既有关联
 * - unionid 写入幂等（变化时回写，企微侧联系人 unionid 稳定）
 */
@Injectable()
export class OneidMergeService {
  private readonly logger = new Logger(OneidMergeService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly wecomApi: WecomApiService,
  ) {}

  /**
   * 归并核心：unionid 写入 Contact + 按 User.unionid 反写 userId（仅空写）。
   * @returns 归并后的 userId（本次新归并或既有），无匹配 User 时 null
   */
  async applyMerge(contactId: string, unionId: string | null | undefined): Promise<string | null> {
    if (!unionId) return null;

    const contact = await this.prisma.contact.findUnique({
      where: { id: contactId },
      select: { id: true, unionId: true, userId: true },
    });
    if (!contact) return null;

    if (contact.unionId !== unionId) {
      await this.prisma.contact.update({ where: { id: contactId }, data: { unionId } });
    }

    // 已归并：OneID 1:1，不重算不覆盖
    if (contact.userId) return contact.userId;

    const user = await this.prisma.user.findUnique({
      where: { unionid: unionId },
      select: { id: true },
    });
    if (!user) return null;

    // 仅空写（并发安全，仿 mall.claimOrder）
    await this.prisma.contact.updateMany({
      where: { id: contactId, userId: null },
      data: { userId: user.id },
    });
    this.logger.log(`OneID 归并: contact=${contactId} ← user=${user.id} (unionid 匹配)`);
    return user.id;
  }

  /**
   * 企微好友通道：externalcontact/get 拉 unionid → 找 Contact → applyMerge。
   * 供加好友事件（fire-and-forget）使用，失败由调用方降级。
   */
  async syncExternalContact(corpId: string, externalUserId: string): Promise<void> {
    const unionId = await this.fetchExternalUnionId(corpId, externalUserId);
    if (!unionId) return;

    const contact = await this.prisma.contact.findFirst({
      where: { OR: [{ externalUserId }, { openId: externalUserId }] },
      select: { id: true },
    });
    if (!contact) return;

    await this.applyMerge(contact.id, unionId);
  }

  /**
   * KF 访客兜底通道：kf/customer/batchget 拉 unionid。
   * 访客未加好友时 externalcontact/get 报 84061，此接口仍可拿 unionid。
   * 供 sidebar 打开画像时按需调用（contact.unionId 缺失才调，拿到即落库缓存）。
   */
  async fetchKfUnionId(corpId: string, externalUserId: string): Promise<string | null> {
    const secret = this.settings.get('WX_WORK_SIDEBAR_SECRET') ?? '';
    if (!secret || !corpId) return null;

    try {
      const token = await this.wecomApi.getAccessToken(corpId, secret);
      const data = await this.wecomApi.getKfCustomers(token, [externalUserId]);
      return data?.customer_list?.[0]?.unionid ?? null;
    } catch (err: any) {
      this.logger.warn(`KF 访客 unionid 获取失败（降级跳过）: ${externalUserId} ${err.message}`);
      return null;
    }
  }

  /** 企微好友 unionid（externalcontact/get），失败/未配置降级 null */
  private async fetchExternalUnionId(
    corpId: string,
    externalUserId: string,
  ): Promise<string | null> {
    const secret = this.settings.get('WX_WORK_SIDEBAR_SECRET') ?? '';
    if (!secret || !corpId) return null;

    try {
      const token = await this.wecomApi.getAccessToken(corpId, secret);
      const data = await this.wecomApi.getExternalContact(token, externalUserId);
      return data?.external_contact?.unionid ?? null;
    } catch (err: any) {
      this.logger.warn(`企微好友 unionid 获取失败（降级跳过）: ${externalUserId} ${err.message}`);
      return null;
    }
  }
}

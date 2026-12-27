import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { SettingsService } from '../../settings/settings.service';
import { ChannelBindingService } from '../../channel/services/channel-binding.service';
import { WecomApiService } from './wecom-api.service';

/**
 * OneID 归并：unionid / 手机号双通道桥接企微 Contact 与小程序 User。
 *
 * 数据通道：
 * - 企微好友：externalcontact/get 返回 external_contact.unionid
 * - KF 访客（未加好友）：kf/customer/batchget 返回 unionid（侧边栏按需单查 + KF sync 批量兜底）
 * - 手机号：getPhoneNumber 实名授权后按 User.phone 匹配 Contact.phone；
 *   Contact.phone 喂入来源 = externalcontact/get 的 phone（缺省 remark_phone）仅空写落库
 *   （加好友建档 + 侧边栏画像同步两路径，B1 补桥——否则未归并的企微好友永远无手机号可匹配）
 *
 * 归并规则（与 mall.claimOrder / 兑换卡核销一致）：
 * - 仅空写：contact.userId 为 null 才写，OneID 1:1 不覆盖既有关联
 * - unionid/phone 写入幂等（变化时回写，企微侧联系人 unionid 稳定）
 * - 换绑不回溯：phone 匹配只在绑定时点发生，后续换绑不解除不重扫（防误合并）
 */
@Injectable()
export class OneidMergeService {
  private readonly logger = new Logger(OneidMergeService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly wecomApi: WecomApiService,
    private readonly channelBinding: ChannelBindingService,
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
   * 手机号归并通道（getPhoneNumber 实名授权后触发，fire-and-forget）：
   * ① phone 匹配：Contact.phone 相同且未归并 → 仅空写反写 userId
   * ② 已关联回填：该 User 已关联的 Contact，phone 为空则补写（只填空不覆盖）
   * ③ 登录补绑重放（G2）：本次新归并的 Contact 若是企微好友（externalUserId +
   *    owner 企微 id 齐全），逐个重放 applyWecomAdd 补绑门店/美容师——先加好友、
   *    后登录商城的顾客由此绑上；幂等由 applyWecomAdd 既有语义保证
   *    （同美容师早退 / 门店回填 guard），逐个 try/catch 绝不阻断归并与登录。
   * @returns 新归并的 Contact 数（③ 不改变返回值语义）
   */
  async mergeByPhone(userId: string, phone: string | null | undefined): Promise<number> {
    if (!userId || !phone) return 0;

    // G2：归并前快照本次将归并的 contacts（updateMany 仅空写，快照即结果集）
    const toMerge = await this.prisma.contact.findMany({
      where: { phone, userId: null },
      select: {
        id: true,
        externalUserId: true,
        ownerEmployeeId: true,
        owner: { select: { wecomUserid: true } },
      },
    });

    // ① phone 匹配（仅空写；手机号经微信实名验证，仍只信绑定时点）
    const matched = await this.prisma.contact.updateMany({
      where: { phone, userId: null },
      data: { userId },
    });

    // ② 已关联 Contact 补写 phone（只填空，不覆盖既有值）
    await this.prisma.contact.updateMany({
      where: { userId, phone: null },
      data: { phone },
    });

    if (matched.count > 0) {
      this.logger.log(`OneID 手机号归并: user=${userId} 新归并 ${matched.count} 个 Contact`);

      // ③ 登录补绑重放（G2）：externalUserId + owner.wecomUserid 齐全者才可挂接
      await this.replayWecomAdd(toMerge);
    }
    return matched.count;
  }

  /**
   * 登录补绑重放（G2）：本次新归并的 Contact 若是企微好友（externalUserId +
   * owner.wecomUserid 齐全），逐个重放 applyWecomAdd 补绑门店/美容师。
   * 幂等由 applyWecomAdd 既有语义保证（同美容师早退 / 门店回填 guard），
   * 逐个 try/catch 绝不阻断归并与登录。
   */
  private async replayWecomAdd(
    contacts: {
      id: string;
      externalUserId: string | null;
      owner?: { wecomUserid: string | null } | null;
    }[],
  ): Promise<void> {
    for (const contact of contacts) {
      const wecomUserid = contact.owner?.wecomUserid;
      if (!contact.externalUserId || !wecomUserid) continue;
      try {
        await this.channelBinding.applyWecomAdd({
          externalUserId: contact.externalUserId,
          ownerWecomUserid: wecomUserid,
        });
      } catch (err: any) {
        this.logger.warn(
          `登录补绑重放失败（跳过，不影响归并）: contact=${contact.id} ${err?.message}`,
        );
      }
    }
  }

  /**
   * unionid 反向归并通道（小程序登录侧补写 unionid 后触发，fire-and-forget）：
   * ① 按 unionid 匹配：未归并的 Contact 批量反写 userId（仅空写，OneID 1:1）
   * ② 登录补绑重放（G2）：本次新归并的 Contact 若是企微好友（externalUserId +
   *    owner 企微 id 齐全），逐个重放 applyWecomAdd 补绑门店/美容师——先扫活码加好友、
   *    后首次登录小程序的顾客由此绑上；幂等由 applyWecomAdd 既有语义保证。
   * 与 applyMerge（Contact→User 方向）互补，三端口（企微好友/KF 访客/小程序登录）任意进入顺序均归并到同一人。
   * @returns 本次新归并的 Contact 数（② 不改变返回值语义）
   */
  async mergeContactsByUnionid(
    userId: string,
    unionId: string | null | undefined,
  ): Promise<number> {
    if (!userId || !unionId) return 0;

    // G2：归并前快照本次将归并的 contacts（updateMany 仅空写，快照即结果集）
    const toMerge = await this.prisma.contact.findMany({
      where: { unionId, userId: null },
      select: {
        id: true,
        externalUserId: true,
        ownerEmployeeId: true,
        owner: { select: { wecomUserid: true } },
      },
    });

    // ① 仅空写（并发安全，同 mergeByPhone）：userId 已设的 Contact 不覆盖
    const matched = await this.prisma.contact.updateMany({
      where: { unionId, userId: null },
      data: { userId },
    });

    if (matched.count > 0) {
      this.logger.log(`OneID unionid 归并: user=${userId} 新归并 ${matched.count} 个 Contact`);
      // ② 登录补绑重放（G2）
      await this.replayWecomAdd(toMerge);
    }
    return matched.count;
  }

  /**
   * KF sync 批量兜底通道（fire-and-forget，AI 自动接待主场景）：
   * 批内 unionId 缺失的联系人一次 batchget 拉 unionid → 逐个 applyMerge。
   * 限流三重：只查 unionId IS NULL + 进程内 24h 冷却（取不到的不反复打）+ 单批上限 50。
   * 单实例部署下进程内冷却即够；多实例化时冷却失效最坏是多几次 API 调用，不影响正确性。
   * @returns 本次新写入 unionid 的 Contact 数
   */
  async syncKfBatchUnionId(externalUserIds: string[]): Promise<number> {
    const corpId = this.settings.get('WX_WORK_CORP_ID') ?? '';
    const secret = this.settings.get('WX_WORK_SIDEBAR_SECRET') ?? '';
    if (!corpId || !secret || externalUserIds.length === 0) return 0;

    const candidates = await this.prisma.contact.findMany({
      where: { openId: { in: externalUserIds }, unionId: null },
      select: { id: true, openId: true },
      take: 50,
    });
    const todo = candidates.filter((c) => this.kfUnionIdCooldownOk(c.openId));
    if (todo.length === 0) return 0;

    try {
      const token = await this.wecomApi.getAccessToken(corpId, secret);
      const data = await this.wecomApi.getKfCustomers(
        token,
        todo.map((c) => c.openId),
      );
      const unionidByOpenId = new Map<string, string>();
      for (const item of data?.customer_list ?? []) {
        if (item?.external_userid && item?.unionid) {
          unionidByOpenId.set(item.external_userid, item.unionid);
        }
      }

      // 请求过的全部进冷却（无论是否取到），防对拿不到 unionid 的访客反复调用
      for (const c of todo) this.kfUnionIdCooldownSet(c.openId);

      let merged = 0;
      for (const c of todo) {
        const unionid = unionidByOpenId.get(c.openId);
        if (unionid && (await this.applyMerge(c.id, unionid))) merged++;
      }
      return merged;
    } catch (err: any) {
      this.logger.warn(`KF sync 批量 unionid 获取失败（降级跳过）: ${err?.message}`);
      return 0;
    }
  }

  // ── KF 批量通道进程内冷却（24h）──────────────────────────────
  private readonly kfCooldownUntil = new Map<string, number>();
  private static readonly KF_COOLDOWN_MS = 24 * 60 * 60 * 1000;

  private kfUnionIdCooldownOk(openId: string): boolean {
    const until = this.kfCooldownUntil.get(openId);
    return !until || until < Date.now();
  }

  private kfUnionIdCooldownSet(openId: string): void {
    // 防无限增长：超 5000 条全量清（冷却场景下重建成本可忽略）
    if (this.kfCooldownUntil.size > 5000) this.kfCooldownUntil.clear();
    this.kfCooldownUntil.set(openId, Date.now() + OneidMergeService.KF_COOLDOWN_MS);
  }

  /**
   * 企微好友通道：externalcontact/get 拉 nick/avatar/gender + unionid + phone → 找 Contact
   * → 补档案字段 + phone + applyMerge。供加好友事件（fire-and-forget）使用，失败由调用方降级。
   * B1 补桥：phone（缺省 remark_phone）仅空写落 Contact.phone——手机号副通道的数据来源，
   * unionid 取不到（开放平台未绑定）时 phone 仍独立落库。
   * 昵称/头像/性别同样在加好友回调顺手落库（员工端绑定通知卡片展示顾客真实昵称/头像的数据来源）。
   */
  async syncExternalContact(corpId: string, externalUserId: string): Promise<void> {
    const detail = await this.fetchExternalDetail(corpId, externalUserId);
    if (!detail.unionId && !detail.phone && !detail.name && !detail.avatarUrl && !detail.gender) {
      return;
    }

    const contact = await this.prisma.contact.findFirst({
      where: { OR: [{ externalUserId }, { openId: externalUserId }] },
      select: { id: true },
    });
    if (!contact) return;

    await this.backfillContactProfile(contact.id, detail);
    await this.backfillContactPhone(contact.id, detail.phone);
    await this.applyMerge(contact.id, detail.unionId);
  }

  /**
   * Contact 昵称/头像/性别 仅空写回填（加好友回调 externalcontact/get 顺手落库）：
   * - nickname / avatarUrl：为空（null 或空串）才写，不覆盖人工维护或既有值；
   * - gender：Contact 默认 0（未知），仅当企微返回 1 男 / 2 女 且库内仍为 0 时写入。
   * 失败由调用方降级（不阻断绑定/归并）。
   */
  async backfillContactProfile(
    contactId: string,
    profile: { name?: string | null; avatarUrl?: string | null; gender?: number | null },
  ): Promise<void> {
    const tasks: Promise<unknown>[] = [];
    const name = typeof profile.name === 'string' ? profile.name.trim() : '';
    if (name) {
      tasks.push(
        this.prisma.contact.updateMany({
          where: { id: contactId, OR: [{ nickname: null }, { nickname: '' }] },
          data: { nickname: name },
        }),
      );
    }
    const avatarUrl = typeof profile.avatarUrl === 'string' ? profile.avatarUrl.trim() : '';
    if (avatarUrl) {
      tasks.push(
        this.prisma.contact.updateMany({
          where: { id: contactId, OR: [{ avatarUrl: null }, { avatarUrl: '' }] },
          data: { avatarUrl },
        }),
      );
    }
    if (profile.gender === 1 || profile.gender === 2) {
      tasks.push(
        this.prisma.contact.updateMany({
          where: { id: contactId, gender: 0 },
          data: { gender: profile.gender },
        }),
      );
    }
    if (tasks.length) await Promise.all(tasks);
  }

  /**
   * Contact.phone 仅空写（B1 补桥共用落库点）：phone 为空不动作；
   * where 带 phone:null 保证已有值不覆盖（与 mergeByPhone ② 同款只填空语义）。
   * 供 syncExternalContact（加好友建档/回流 add）与侧边栏画像同步两条 externalcontact/get 路径复用。
   */
  async backfillContactPhone(contactId: string, phone: string | null | undefined): Promise<void> {
    if (!phone) return;
    await this.prisma.contact.updateMany({
      where: { id: contactId, phone: null },
      data: { phone },
    });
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

  /** 企微好友详情（externalcontact/get）：昵称/头像/性别 + unionid + phone，失败/未配置降级全 null */
  private async fetchExternalDetail(
    corpId: string,
    externalUserId: string,
  ): Promise<{
    unionId: string | null;
    phone: string | null;
    name: string | null;
    avatarUrl: string | null;
    gender: number | null;
  }> {
    const empty = { unionId: null, phone: null, name: null, avatarUrl: null, gender: null };
    const secret = this.settings.get('WX_WORK_SIDEBAR_SECRET') ?? '';
    if (!secret || !corpId) return empty;

    try {
      const token = await this.wecomApi.getAccessToken(corpId, secret);
      const data = await this.wecomApi.getExternalContact(token, externalUserId);
      const info = data?.external_contact;
      return {
        unionId: info?.unionid ?? null,
        phone: info?.phone ?? info?.remark_phone ?? null,
        name: typeof info?.name === 'string' ? info.name : null,
        avatarUrl: typeof info?.avatar === 'string' ? info.avatar : null,
        gender: typeof info?.gender === 'number' ? info.gender : null,
      };
    } catch (err: any) {
      this.logger.warn(`企微好友详情获取失败（降级跳过）: ${externalUserId} ${err.message}`);
      return empty;
    }
  }
}

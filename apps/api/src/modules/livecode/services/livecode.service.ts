import { Injectable, Logger } from '@nestjs/common';
import { BaseService } from '../../../common/base.service';
import { BusinessException } from '../../../core/exceptions';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  CreateLiveCodePayload,
  DEFAULT_WELCOME_TEXT,
  LiveCodeStatus,
  parseWelcomeCardConfig,
  parseWelcomeSceneTemplates,
  UpdateLiveCodeInput,
  WELCOME_MESSAGE_TEXT_KEY,
  WELCOME_SCENE_TEMPLATES_KEY,
  WELCOME_TEMPLATE_SCENES,
  type WelcomeCardConfig,
  type WelcomeSceneTemplates,
} from '@meiliclub/shared';
import { SettingsService } from '../../settings/settings.service';
import { WecomApiService } from '../../wecom/services/wecom-api.service';
import {
  WELCOME_DEFAULT_CARD_KEY,
  WELCOME_SKIN_COVER_URL_KEY,
} from '../../wecom/services/welcome-benefit.service';

/** state 短码前缀 + 随机段长度（lc_ + 6 位 base36 = 9 字节，远小于企微 30 字节限制） */
const STATE_PREFIX = 'lc_';
const STATE_RANDOM_LEN = 6;
const BASE36 = '0123456789abcdefghijklmnopqrstuvwxyz';

/**
 * 企微「联系我」活码管理（F8 站外获客）
 * 管理端 CRUD：创建/编辑联动企微 add/update_contact_way（码面不变），
 * 停用 = del_contact_way（扫码无法添加，失败不落库防"假停用"）。
 * 企微凭证未配置时（本地开发）降级为纯本地记录，qrUrl 留空待生成。
 */
@Injectable()
export class LiveCodeService extends BaseService<'liveCode'> {
  private readonly logger = new Logger(LiveCodeService.name);

  constructor(
    prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly wecomApiService: WecomApiService,
  ) {
    super(prisma, 'liveCode');
  }

  private hasCredential(): boolean {
    return Boolean(
      (this.settings.get('WX_WORK_CORP_ID') ?? '') && (this.settings.get('WX_WORK_SECRET') ?? ''),
    );
  }

  /** seed/mock 行守卫：config_id 非企微真实值（mock_ 前缀），跳过远端调用防 41044 */
  private isMockConfig(configId: string): boolean {
    return configId.startsWith('mock_');
  }

  private async getAccessToken(): Promise<string> {
    const corpId = this.settings.get('WX_WORK_CORP_ID') ?? '';
    const secret = this.settings.get('WX_WORK_SECRET') ?? '';
    return this.wecomApiService.getAccessToken(corpId, secret);
  }

  /** 生成唯一 state 短码（lc_ + 6 位 base36，查重循环） */
  async generateState(): Promise<string> {
    for (let i = 0; i < 10; i++) {
      let rand = '';
      for (let j = 0; j < STATE_RANDOM_LEN; j++) {
        rand += BASE36[Math.floor(Math.random() * BASE36.length)];
      }
      const state = `${STATE_PREFIX}${rand}`;
      const exists = await this.prisma.liveCode.findUnique({ where: { state } });
      if (!exists) return state;
    }
    throw new BusinessException({
      message: 'state 短码生成冲突，请重试',
      errorCode: 'LIVECODE_STATE_CONFLICT',
    });
  }

  /** 从 get_contact_way 响应取二维码 URL（企微实际返回单对象，文档写数组，两种形状都兼容） */
  private extractQrUrl(detail: any): string {
    const cw = detail?.contact_way;
    return (Array.isArray(cw) ? cw[0]?.qr_code : cw?.qr_code) ?? '';
  }

  /** 单人/多人由成员数决定（企微行为：多人随机分配接待） */
  private contactWayType(memberUserids: string[]): number {
    return memberUserids.length > 1 ? 2 : 1;
  }

  /** 创建活码：有凭证则同步生成企微「联系我」并落库，失败回删防孤儿配置 */
  async createWithWecom(data: CreateLiveCodePayload, adminId?: string) {
    const state = data.state ?? (await this.generateState());
    const memberUserids = data.memberUserids ?? [];
    if (data.welcomeCard) await this.assertWelcomeCardValid(data.welcomeCard);

    if (!this.hasCredential()) {
      this.logger.warn('企微凭证未配置，活码仅落库（qrUrl 待生成）');
      return this.model.create({
        data: {
          name: data.name,
          state,
          contactWayConfigId: '',
          qrUrl: '',
          memberUserids,
          autoTags: data.autoTags ?? [],
          welcomeCard: data.welcomeCard ?? null,
          status: 'ACTIVE',
          createdById: adminId,
          updatedById: adminId,
        },
      });
    }

    const accessToken = await this.getAccessToken();
    const created = await this.wecomApiService.addContactWay(accessToken, {
      type: this.contactWayType(memberUserids),
      scene: 2, // 二维码
      user: memberUserids,
      state,
      remark: data.name,
    });
    try {
      const qrUrl = this.extractQrUrl(
        await this.wecomApiService.getContactWay(accessToken, created.config_id),
      );
      return await this.model.create({
        data: {
          name: data.name,
          state,
          contactWayConfigId: created.config_id,
          qrUrl,
          memberUserids,
          autoTags: data.autoTags ?? [],
          welcomeCard: data.welcomeCard ?? null,
          status: 'ACTIVE',
          createdById: adminId,
          updatedById: adminId,
        },
      });
    } catch (err: any) {
      // 创建成功但查询/落库失败 → 回删企微侧配置，避免孤儿「联系我」堆积
      try {
        await this.wecomApiService.delContactWay(accessToken, created.config_id);
      } catch (delErr: any) {
        this.logger.warn(`孤儿活码回删失败 config_id=${created.config_id}: ${delErr.message}`);
      }
      throw err;
    }
  }

  /** 编辑活码：接待成员变更 → update_contact_way（state/configId 不变，码面不变） */
  async updateWithWecom(id: string, data: UpdateLiveCodeInput, adminId?: string) {
    const before = await this.model.findUnique({ where: { id } });
    if (!before) {
      throw new BusinessException({ message: '活码不存在', errorCode: 'LIVECODE_NOT_FOUND' });
    }
    if (data.welcomeCard) await this.assertWelcomeCardValid(data.welcomeCard);

    const membersChanged =
      data.memberUserids !== undefined &&
      JSON.stringify(data.memberUserids) !== JSON.stringify(before.memberUserids);

    if (
      membersChanged &&
      before.contactWayConfigId &&
      !this.isMockConfig(before.contactWayConfigId) &&
      before.status === 'ACTIVE' &&
      this.hasCredential()
    ) {
      const accessToken = await this.getAccessToken();
      // 失败抛错不落库：接待成员没换成但本地显示已换，运营会困惑
      await this.wecomApiService.updateContactWay(accessToken, {
        configId: before.contactWayConfigId,
        type: this.contactWayType(data.memberUserids!),
        scene: 2,
        user: data.memberUserids,
        state: before.state,
      });
    }

    return this.model.update({
      where: { id },
      data: { ...data, updatedById: adminId },
    });
  }

  /** 启停用：停用 = 删企微侧配置（扫码无法添加）；启用 = 重建（码面变化） */
  async setStatus(id: string, status: LiveCodeStatus, adminId?: string) {
    const before = await this.model.findUnique({ where: { id } });
    if (!before) {
      throw new BusinessException({ message: '活码不存在', errorCode: 'LIVECODE_NOT_FOUND' });
    }

    if (!this.hasCredential()) {
      this.logger.warn('企微凭证未配置，启停用仅改本地状态');
      return this.model.update({
        where: { id },
        data: { status, updatedById: adminId },
      });
    }

    const accessToken = await this.getAccessToken();

    if (status === 'DISABLED') {
      if (before.contactWayConfigId && !this.isMockConfig(before.contactWayConfigId)) {
        // 失败抛错不落库：防"以为停了实际没停"
        await this.wecomApiService.delContactWay(accessToken, before.contactWayConfigId);
      } else if (before.contactWayConfigId) {
        this.logger.warn(
          `mock 记录仅本地停用，跳过企微调用 config_id=${before.contactWayConfigId}`,
        );
      }
      return this.model.update({
        where: { id },
        data: { status, updatedById: adminId },
      });
    }

    // 启用：重新生成企微配置（旧码已删，码面会变化）
    const created = await this.wecomApiService.addContactWay(accessToken, {
      type: this.contactWayType(before.memberUserids),
      scene: 2,
      user: before.memberUserids,
      state: before.state,
      remark: before.name,
    });
    try {
      const qrUrl = this.extractQrUrl(
        await this.wecomApiService.getContactWay(accessToken, created.config_id),
      );
      return await this.model.update({
        where: { id },
        data: {
          status,
          contactWayConfigId: created.config_id,
          qrUrl,
          updatedById: adminId,
        },
      });
    } catch (err: any) {
      try {
        await this.wecomApiService.delContactWay(accessToken, created.config_id);
      } catch (delErr: any) {
        this.logger.warn(`启用回滚删除失败 config_id=${created.config_id}: ${delErr.message}`);
      }
      throw err;
    }
  }

  /** 删除活码：尽力删企微侧配置（不阻塞本地删除） */
  async removeWithWecom(id: string) {
    const before = await this.model.findUnique({ where: { id } });
    if (!before) {
      throw new BusinessException({ message: '活码不存在', errorCode: 'LIVECODE_NOT_FOUND' });
    }

    if (
      before.contactWayConfigId &&
      this.hasCredential() &&
      !this.isMockConfig(before.contactWayConfigId)
    ) {
      try {
        const accessToken = await this.getAccessToken();
        await this.wecomApiService.delContactWay(accessToken, before.contactWayConfigId);
      } catch (err: any) {
        this.logger.warn(
          `删除活码时企微侧清理失败 config_id=${before.contactWayConfigId}: ${err.message}`,
        );
      }
    }
    return this.model.delete({ where: { id } });
  }

  // ─── 全局默认欢迎语（SystemSetting；「加好友欢迎语」页面读写）───

  /** 读加好友欢迎语固定文案（未配置返回 null，前端用 defaultText 兜底展示/保存） */
  async getWelcomeMessage(): Promise<{ text: string | null; defaultText: string }> {
    const text = this.settings.get(WELCOME_MESSAGE_TEXT_KEY)?.trim();
    return { text: text || null, defaultText: DEFAULT_WELCOME_TEXT };
  }

  /** 保存加好友欢迎语固定文案（空/null=清除恢复默认模板）；写入后 reload 热生效 */
  async saveWelcomeMessage(input: { text: string | null }): Promise<void> {
    const text = input.text?.trim() || null;
    if (text) {
      await this.prisma.systemSetting.upsert({
        where: { key: WELCOME_MESSAGE_TEXT_KEY },
        update: { value: text, group: 'channel' },
        create: { key: WELCOME_MESSAGE_TEXT_KEY, value: text, isSecret: false, group: 'channel' },
      });
    } else {
      await this.prisma.systemSetting.deleteMany({ where: { key: WELCOME_MESSAGE_TEXT_KEY } });
    }
    await this.settings.reload();
    this.logger.log(`加好友欢迎语文案已更新: ${text ? `${text.length} 字` : '清除（用默认模板）'}`);
  }

  /** 读场景欢迎语模板（SystemSetting WELCOME_SCENE_TEMPLATES；未配置/坏值 → 空对象） */
  async getWelcomeSceneTemplates(): Promise<{ templates: WelcomeSceneTemplates }> {
    return {
      templates: parseWelcomeSceneTemplates(this.settings.get(WELCOME_SCENE_TEMPLATES_KEY)),
    };
  }

  /** 保存场景欢迎语模板（留空的场景不落库 = 跟随全局默认）；校验卡型绑定资源后热生效 */
  async saveWelcomeSceneTemplates(input: { templates: WelcomeSceneTemplates }): Promise<void> {
    const normalized: WelcomeSceneTemplates = {};
    for (const scene of WELCOME_TEMPLATE_SCENES) {
      const tpl = input.templates?.[scene];
      if (!tpl) continue;
      const text = tpl.text?.trim() || null;
      const card = tpl.card ?? null;
      if (!text && !card) continue;
      if (card) await this.assertWelcomeCardValid(card);
      normalized[scene] = { text, card };
    }
    const payload = Object.keys(normalized).length ? JSON.stringify(normalized) : null;
    if (payload) {
      await this.prisma.systemSetting.upsert({
        where: { key: WELCOME_SCENE_TEMPLATES_KEY },
        update: { value: payload, group: 'channel' },
        create: {
          key: WELCOME_SCENE_TEMPLATES_KEY,
          value: payload,
          isSecret: false,
          group: 'channel',
        },
      });
    } else {
      await this.prisma.systemSetting.deleteMany({
        where: { key: WELCOME_SCENE_TEMPLATES_KEY },
      });
    }
    await this.settings.reload();
    this.logger.log(`场景欢迎语模板已更新: ${payload ?? '清除（全部跟随全局默认）'}`);
  }

  /** 读全局默认卡型 + 测肤卡封面；未配置/坏值返回 null（纯文本无卡口径） */
  async getWelcomeDefault(): Promise<{
    card: WelcomeCardConfig | null;
    skinCoverUrl: string | null;
  }> {
    return {
      card: parseWelcomeCardConfig(this.settings.get(WELCOME_DEFAULT_CARD_KEY)),
      skinCoverUrl: this.settings.get(WELCOME_SKIN_COVER_URL_KEY) ?? null,
    };
  }

  /** 保存全局默认卡型与测肤卡封面（null=清除该 key 回到纯文本无卡）；写入后热生效 */
  async saveWelcomeDefault(input: {
    card: WelcomeCardConfig | null;
    skinCoverUrl: string | null;
  }): Promise<void> {
    if (input.card) await this.assertWelcomeCardValid(input.card);
    const coverUrl = input.skinCoverUrl?.trim() || null;
    const upsert = (key: string, value: string) =>
      this.prisma.systemSetting.upsert({
        where: { key },
        update: { value, group: 'channel' },
        create: { key, value, isSecret: false, group: 'channel' },
      });
    const remove = (key: string) => this.prisma.systemSetting.deleteMany({ where: { key } });

    const ops = [
      input.card
        ? upsert(WELCOME_DEFAULT_CARD_KEY, JSON.stringify(input.card))
        : remove(WELCOME_DEFAULT_CARD_KEY),
      coverUrl ? upsert(WELCOME_SKIN_COVER_URL_KEY, coverUrl) : remove(WELCOME_SKIN_COVER_URL_KEY),
    ];
    await this.prisma.$transaction(ops);
    await this.settings.reload();
    this.logger.log(
      `全局默认欢迎语已更新: card=${input.card ? JSON.stringify(input.card) : 'null'} skinCoverUrl=${coverUrl ? '已配置' : 'null'}`,
    );
  }

  /**
   * 保存时校验卡型绑定资源存在：
   * - PRODUCT：绑定的商品存在（发放时再校验 ACTIVE，下架静默降级纯文本）
   * - COUPON：绑定的兑换卡模板存在（发放时再校验 ACTIVE/商品在售/上限）
   */
  private async assertWelcomeCardValid(card: WelcomeCardConfig): Promise<void> {
    if (card.kind === 'PRODUCT') {
      if (!card.productId) {
        throw new BusinessException({
          message: '商品卡必须选择商品',
          errorCode: 'LIVECODE_WELCOME_PRODUCT_NOT_FOUND',
        });
      }
      const product = await this.prisma.product.findUnique({
        where: { id: card.productId },
        select: { id: true },
      });
      if (!product) {
        throw new BusinessException({
          message: '欢迎商品卡绑定的商品不存在',
          errorCode: 'LIVECODE_WELCOME_PRODUCT_NOT_FOUND',
        });
      }
      return;
    }
    if (card.kind === 'WELCOME_GIFT') {
      if (card.welcomeGiftPackId) {
        const pack = await this.prisma.welcomeGiftPack.findUnique({
          where: { id: card.welcomeGiftPackId },
          select: { id: true },
        });
        if (!pack) {
          throw new BusinessException({
            message: '绑定的新人礼活动不存在',
            errorCode: 'LIVECODE_WELCOME_GIFT_NOT_FOUND',
          });
        }
      }
      return;
    }
    if (card.kind === 'COUPON') {
      if (!card.couponTemplateId) {
        throw new BusinessException({
          message: '券卡必须选择兑换卡模板',
          errorCode: 'LIVECODE_WELCOME_TEMPLATE_NOT_FOUND',
        });
      }
      const template = await this.prisma.couponTemplate.findUnique({
        where: { id: card.couponTemplateId },
        select: { id: true, kind: true },
      });
      if (!template) {
        throw new BusinessException({
          message: '欢迎券卡绑定的兑换卡模板不存在',
          errorCode: 'LIVECODE_WELCOME_TEMPLATE_NOT_FOUND',
        });
      }
      if (template.kind !== 'REDEEM') {
        throw new BusinessException({
          message: '旧单券卡仅支持选择兑换卡（REDEEM）模板，多券组合请改用「新人礼卡片」',
          errorCode: 'LIVECODE_WELCOME_TEMPLATE_INVALID_KIND',
        });
      }
    }
  }

  /** 按归因统计添加人数（Contact.utmSource = 活码 state）并附到每行 */
  async attachAddCounts<T extends { state: string }>(
    items: T[],
  ): Promise<(T & { addedCount: number })[]> {
    if (items.length === 0) return [];
    const states = items.map((i) => i.state);
    const groups = await this.prisma.contact.groupBy({
      by: ['utmSource'],
      _count: { _all: true },
      where: { utmSource: { in: states } },
    });
    const countByState = new Map(groups.map((g) => [g.utmSource, g._count._all]));
    return items.map((i) => ({ ...i, addedCount: countByState.get(i.state) ?? 0 }));
  }
}

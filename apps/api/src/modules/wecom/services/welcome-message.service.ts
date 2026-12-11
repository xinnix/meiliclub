import { Injectable, Logger } from '@nestjs/common';
import type { ResolvedAgentLlm } from '../../../shared/services/agent-resolver.service';
import { AgentResolverService } from '../../../shared/services/agent-resolver.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { SettingsService } from '../../settings/settings.service';
import { LlmClientService, type LlmTraceMeta } from '../../../shared/services/llm-client.service';
import type { WelcomeCardKind } from '@meiliclub/shared';
import { WecomApiService } from './wecom-api.service';
import { WelcomeBenefitService, type WelcomeBenefit } from './welcome-benefit.service';

/** 欢迎语上下文变量（fallbackText 模板占位符） */
interface WelcomeVars {
  nickname: string;
  skuNames: string;
  channel: string;
  /** OneID 已归并小程序 User → 老客户（「欢迎回来」口吻） */
  isKnown: boolean;
  /** 新客欢迎福利商品名（活码绑券且已发放时存在，文案自然提及引导点卡片） */
  benefitProduct?: string;
}

const DEFAULT_FALLBACK =
  '您好呀～我是您的专属顾问，很高兴认识你！有任何问题随时找我，小程序里还有新人福利等你领取哦～';

/**
 * OneID 归并等待窗口（ms）：syncExternalContact 与欢迎语并发 fire-and-forget，
 * unionid 桥接（externalcontact/get 往返）通常几百 ms 完成；userId 为空时等一个窗口重查，
 * 让认识的老客户带出小程序昵称。spec 置 0 跳过等待。
 */
export const WELCOME_TIMING = { oneidMergeWaitMs: 800 };

/**
 * 加好友欢迎语（mvp.md 步骤 2 / backlog 缺口 2）：
 * add_external_contact 事件 → 上下文拼装 → LLM 生成 → 企微 send_welcome_msg 发送。
 * 硬约束：事件后 20 秒内、每个 WelcomeCode 仅一次 → LLM 限时 8s，失败降级 fallbackText。
 * 幂等：claim-before-send（Contact.metadata.welcomeSentAt），不依赖 Redis。
 */
@Injectable()
export class WelcomeMessageService {
  private readonly logger = new Logger(WelcomeMessageService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly llmClient: LlmClientService,
    private readonly wecomApi: WecomApiService,
    private readonly agentResolver: AgentResolverService,
    private readonly benefitService: WelcomeBenefitService,
  ) {}

  /** fire-and-forget 调用，内部吞掉一切异常（不阻断归因回调） */
  async sendWelcome(params: {
    corpId: string;
    externalUserId: string;
    welcomeCode: string;
    /** 回调 UserID（添加方成员），透传给福利发放做来源审计 */
    ownerWecomUserid?: string;
  }): Promise<void> {
    try {
      await this.doSend(params);
    } catch (err: any) {
      this.logger.warn(`欢迎语发送失败（降级，不影响归因）: ${err.message}`);
    }
  }

  private async doSend({
    corpId,
    externalUserId,
    welcomeCode,
    ownerWecomUserid,
  }: {
    corpId: string;
    externalUserId: string;
    welcomeCode: string;
    ownerWecomUserid?: string;
  }): Promise<void> {
    // 场景配置经统一 AgentResolver 解析（含关联 LlmConfig 的连接覆盖）；
    // 未 seed / 停用 / DB 异常 → enabled:false → 不发送
    const resolved = await this.agentResolver.resolve('welcome_msg');
    if (!resolved.enabled) return;

    const findContact = () =>
      this.prisma.contact.findUnique({
        where: { openId: externalUserId },
        include: { user: { select: { nickname: true } } },
      });
    let contact = await findContact();
    if (!contact) return;

    // 幂等闸门：已处理过（任意状态）直接跳过
    const meta = { ...((contact.metadata as Record<string, any>) ?? {}) };
    if (meta.welcomeSentAt) return;

    // claim-before-send：先占位再生成（at-most-once；防企微 5s 重试 / 双回调入口重复投递）
    // 同步写回 meta，后续状态回写保留 welcomeSentAt（幂等闸门不能被抹掉）
    Object.assign(meta, {
      welcomeSentAt: new Date().toISOString(),
      welcomeStatus: 'PENDING',
    });
    await this.prisma.contact.update({
      where: { id: contact.id },
      data: { metadata: { ...meta } },
    });

    // OneID 归并竞态：syncExternalContact 还在跑（userId 未反写）时等一个窗口重查
    if (!contact.userId && WELCOME_TIMING.oneidMergeWaitMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, WELCOME_TIMING.oneidMergeWaitMs));
      contact = await findContact();
      if (!contact) return;
    }

    const nickname = contact.user?.nickname?.trim() || contact.nickname?.trim() || '';
    const isKnown = Boolean(contact.userId);

    // 加好友欢迎福利（活码绑定优先，直加走全局默认）：claim 之后发放 → 随欢迎语 at-most-once；
    // 发放资格与小程序绑定状态无关（isKnown 只影响欢迎语文案口吻）
    const benefit = await this.benefitService.issueForContact({
      corpId,
      contactId: contact.id,
      meta,
      ownerWecomUserid,
    });

    const vars = await this.collectVars(
      contact.id,
      meta,
      contact.utmSource,
      nickname,
      isKnown,
      benefit,
    );
    const content = await this.generateContent(resolved, vars, contact.id, benefit?.kind ?? 'NONE');

    const secret = this.settings.get('WX_WORK_SIDEBAR_SECRET') ?? '';
    if (!secret) {
      await this.patchStatus(contact.id, meta, 'SKIPPED', 'WX_WORK_SIDEBAR_SECRET 未配置');
      return;
    }

    try {
      const token = await this.wecomApi.getAccessToken(corpId, secret);
      await this.wecomApi.sendWelcomeMsg(token, {
        code: welcomeCode,
        content,
        miniprogram: benefit?.card ?? undefined,
      });
      await this.patchStatus(contact.id, meta, 'SENT');
      this.logger.log(
        `欢迎语已发送: ${externalUserId} (${vars.channel})${benefit ? ' + 福利卡片' : ''}`,
      );
    } catch (err: any) {
      await this.patchStatus(contact.id, meta, 'FAILED', err.message);
      throw err; // 交由 sendWelcome 统一 log.warn
    }
  }

  /** 上下文收集：已购 SKU（PAID/SHIPPED/COMPLETED）+ 渠道名 + 称呼 + 老客标记 + 新客福利 */
  private async collectVars(
    contactId: string,
    meta: Record<string, any>,
    utmSource: string | null | undefined,
    nickname: string,
    isKnown: boolean,
    benefit: WelcomeBenefit | null,
  ): Promise<WelcomeVars> {
    const orders = await this.prisma.order.findMany({
      where: { contactId, status: { in: ['PAID', 'SHIPPED', 'COMPLETED'] } },
      include: { product: { select: { name: true } } },
      orderBy: { paidAt: 'desc' },
      take: 5,
    });
    const skuNames = orders
      .map((o) => o.product?.name)
      .filter((n): n is string => Boolean(n))
      .join('、');

    let channel = utmSource ?? '';
    if (meta.liveCodeId) {
      const liveCode = await this.prisma.liveCode.findUnique({
        where: { id: meta.liveCodeId },
        select: { name: true },
      });
      if (liveCode) channel = liveCode.name;
    }

    return {
      nickname: nickname || '朋友',
      skuNames,
      channel: channel || '直接添加',
      isKnown,
      ...(benefit ? { benefitProduct: benefit.productName } : {}),
    };
  }

  /** LLM 生成（8s 限时）→ fallbackText 变量替换 → 硬编码默认；引导话术按卡型分档 */
  private async generateContent(
    resolved: ResolvedAgentLlm,
    vars: WelcomeVars,
    contactId: string,
    cardKind: WelcomeCardKind,
  ): Promise<string> {
    const systemPrompt =
      resolved.personaPrompt ||
      '你是商家的专属顾问，正在微信上迎接一位添加你的客户。写一条口语化的欢迎语：亲切自然、不超过 60 字、不夸大承诺；老客户用欢迎回来的口吻，新朋友自然打招呼；如提供了客户购买过的产品可自然提及并附一句使用关照；如上下文提示已附卡片或福利，则自然提及并按提示引导客户点击下方卡片；结尾引导客户去小程序看看。只输出欢迎语本身，不要任何解释。';
    const userContent = [
      `客户称呼：${vars.nickname}`,
      `客户关系：${vars.isKnown ? '老客户（此前在小程序互动或购买过，欢迎回来）' : '新朋友（初次添加）'}`,
      vars.skuNames ? `购买过的产品：${vars.skuNames}` : '暂无购买记录，不要提及具体产品',
      `来源渠道：${vars.channel}`,
      this.benefitInstruction(cardKind, vars.benefitProduct),
    ].join('\n');

    const connection = { apiUrl: resolved.apiUrl, apiKey: resolved.apiKey };
    if (this.llmClient.isConfigured(connection)) {
      try {
        const content = await this.llmClient.chat({
          systemPrompt,
          userContent,
          // 512：deepseek-flash 偶发推理吃满小额度导致 content 为空（empty_content），放宽保 content
          maxTokens: 512,
          timeoutMs: 8_000,
          model: resolved.model,
          temperature: resolved.temperature ?? undefined,
          ...connection,
          trace: {
            sceneKey: 'welcome_msg',
            llmConfigId: resolved.llmConfigId,
            refType: 'contact',
            refId: contactId,
          },
        });
        const trimmed = content.trim();
        if (trimmed) return trimmed;
      } catch (err: any) {
        this.logger.warn(`欢迎语 LLM 生成失败，降级兜底模板: ${err.message}`);
      }
    } else {
      this.logger.warn('LLM 未配置，欢迎语使用兜底模板');
    }
    const base = this.renderFallback(resolved.fallbackText || DEFAULT_FALLBACK, vars);
    const appendix = this.cardAppendix(cardKind, vars.benefitProduct);
    return appendix ? `${base} ${appendix}` : base;
  }

  /** LLM 上下文的卡型引导指令（fallback 模板保持场景级一份，卡型分档只在这里与追加句） */
  private benefitInstruction(kind: WelcomeCardKind, productName?: string): string {
    switch (kind) {
      case 'COUPON':
        return productName
          ? `已发放专属福利：「${productName}」，欢迎语中自然提及，引导点击卡片领取，不要编造其他福利内容`
          : '未发放福利，不要提及任何优惠或福利';
      case 'PRODUCT':
        return `已附商品卡片：「${productName}」，欢迎语中自然提及，结尾引导客户点击下方卡片看看这件${productName}，不要编造优惠或福利`;
      case 'SKIN':
        return '已附测肤卡片，结尾自然引导客户点击下方卡片免费测测你的肤质，不要编造优惠或福利';
      default:
        return '未附带卡片或福利，不要提及任何优惠或福利，也不要引导点击卡片';
    }
  }

  /** 兜底模板的卡型追加句（NONE 不追加） */
  private cardAppendix(kind: WelcomeCardKind, productName?: string): string {
    switch (kind) {
      case 'COUPON':
        return productName ? '点击下方卡片即可领取您的专属好礼～' : '';
      case 'PRODUCT':
        return `点击下方卡片看看这件${productName ?? '好物'}～`;
      case 'SKIN':
        return '点击下方卡片免费测测你的肤质～';
      default:
        return '';
    }
  }

  /** {{var}} 占位替换；未知变量替换为空串 */
  private renderFallback(template: string, vars: WelcomeVars): string {
    return template.replace(/\{\{(\w+)\}\}/g, (_, key: string) =>
      key in vars ? String(vars[key as keyof WelcomeVars]) : '',
    );
  }

  /** metadata 状态回写；sendWelcomeMsg 已失败时容错（不再抛） */
  private async patchStatus(
    contactId: string,
    meta: Record<string, any>,
    status: 'SENT' | 'FAILED' | 'SKIPPED',
    error?: string,
  ): Promise<void> {
    try {
      await this.prisma.contact.update({
        where: { id: contactId },
        data: {
          metadata: {
            ...meta,
            welcomeStatus: status,
            ...(error ? { welcomeError: error.slice(0, 200) } : {}),
          },
        },
      });
    } catch (err: any) {
      this.logger.warn(`欢迎语状态回写失败: ${err.message}`);
    }
  }
}

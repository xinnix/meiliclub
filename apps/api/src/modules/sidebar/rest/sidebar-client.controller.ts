import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { CurrentMember } from '../decorators/current-member';
import { MemberJwtGuard } from '../guards/member-jwt.guard';
import { ContactMemoryService } from '../../contact-memory/services/contact-memory.service';
import { COPILOT_STRATEGIES, CopilotGenerateService } from '../services/copilot-generate.service';
import { COPILOT_GEARS, GEAR_TO_STRATEGY, type CopilotGear } from '../services/copilot-llm.service';
import { SendEventInput, SendEventService } from '../services/send-event.service';
import { SidebarAuthService } from '../services/sidebar-auth.service';
import { SidebarProductsService } from '../services/sidebar-products.service';
import { SidebarCouponService } from '../services/sidebar-coupon.service';
import { SidebarProfileService } from '../services/sidebar-profile.service';
import { SidebarTaskService } from '../services/sidebar-task.service';
import { SidebarMaterialService } from '../services/sidebar-material.service';
import { SidebarRecommendService } from '../services/sidebar-recommend.service';
import { MarketingRunService } from '../../marketing/services/marketing-run.service';
import { PrismaService } from '../../../prisma/prisma.service';

/**
 * 侧边栏客户数据（Member 数据面：画像 + AI 生成 + 发送上报 + 产品卡片 + JS-SDK 签名）
 * 全部走 MemberJwtGuard，与 Admin/User 身份面彻底隔离
 */
@Controller('sidebar')
@UseGuards(MemberJwtGuard)
export class SidebarClientController {
  constructor(
    private readonly profileService: SidebarProfileService,
    private readonly authService: SidebarAuthService,
    private readonly copilotGenerateService: CopilotGenerateService,
    private readonly sendEventService: SendEventService,
    private readonly productsService: SidebarProductsService,
    private readonly couponService: SidebarCouponService,
    private readonly taskService: SidebarTaskService,
    private readonly materialService: SidebarMaterialService,
    private readonly recommendService: SidebarRecommendService,
    private readonly contactMemory: ContactMemoryService,
    private readonly marketingRunService: MarketingRunService,
    private readonly prisma: PrismaService,
  ) {}

  /** 客户画像聚合（标签/积分/订单历史/最近 KF 会话摘要） */
  @Get('profile')
  profile(
    @Query('externalUserId') externalUserId: string,
    @CurrentMember() member: { userId: string; corpId: string },
  ) {
    if (!externalUserId) throw new BadRequestException('缺少 externalUserId');
    return this.profileService.getProfile(externalUserId, member);
  }

  /**
   * 意图分析（非流式 JSON）：意图分类 + 心理三维；同一客户+成员 120s Redis 节流。
   * 粘贴对话在此落库（资产化）；generationId 在此铸造，strategy 端点回传做归因锚点。
   * force / 带 pastedConversation ⇒ 跳过缓存强制重跑。
   */
  @Post('intent')
  async analyzeIntent(
    @Body()
    body: { externalUserId?: string; pastedConversation?: string; force?: boolean },
    @CurrentMember() member: { userId: string; corpId: string },
  ) {
    if (!body?.externalUserId) throw new BadRequestException('缺少 externalUserId');
    // 响应摊平：前端/dev mock 都按 {category, psychology, generationId, cached} 读。
    // 之前直接透传 service 的 { analysis, ... } 嵌套形状 ⇒ r.psychology 永远 undefined，
    // 结论引擎的心理三条规则（焦虑/信任/价敏）在真实后端上从未生效过。
    const { analysis, generationId, cached } = await this.copilotGenerateService.analyzeIntent(
      body.externalUserId,
      member,
      { pastedConversation: body.pastedConversation, force: body.force },
    );
    return { ...analysis, generationId, cached };
  }

  /**
   * 单策略话术生成（SSE）：事件 strategy{strategy,delta} 增量 → done{generationId,references}。
   * generationId 必须来自 /sidebar/intent 响应（归因锚点，仅格式校验不查库）；
   * 可选 pastedConversation 的落库/意图回填只发生在 intent 端点。
   * tone：理性↔感性滑杆 0-100（可选，仅 A/B 策略注入风格倾向；非法值忽略）
   */
  @Post('strategy')
  async streamStrategy(
    @Body()
    body: {
      externalUserId?: string;
      strategy?: string;
      gear?: string;
      generationId?: string;
      tone?: number;
    },
    @CurrentMember() member: { userId: string; corpId: string },
    @Req() req: Request,
    @Res() res: Response,
  ) {
    if (!body?.externalUserId) throw new BadRequestException('缺少 externalUserId');
    if (!COPILOT_STRATEGIES.includes(body.strategy as never)) {
      throw new BadRequestException('非法 strategy');
    }
    if (!body.generationId || !/^gen_[0-9a-f]{16}$/.test(body.generationId)) {
      throw new BadRequestException('缺少或非法 generationId（需先调用 /sidebar/intent）');
    }
    // 档位（可选）：新客户端传 gear 走档位 persona；不传则走 legacy（strategy + tone）
    const gear: CopilotGear | undefined =
      typeof body.gear === 'string' && COPILOT_GEARS.includes(body.gear as CopilotGear)
        ? (body.gear as CopilotGear)
        : undefined;
    if (body.gear !== undefined && !gear) throw new BadRequestException('非法 gear');
    // gear 与 strategy 必须同表（前端两者都传，防止归因与 persona 相背）
    if (gear && GEAR_TO_STRATEGY[gear] !== body.strategy) {
      throw new BadRequestException(`gear ${gear} 与 strategy ${body.strategy} 不一致`);
    }
    // 滑杆值（legacy）：非法/缺省不报错（降级为无 tone 的基础风格），合法则 clamp 进 [0,100]
    const tone =
      typeof body.tone === 'number' && Number.isFinite(body.tone)
        ? Math.min(100, Math.max(0, Math.round(body.tone)))
        : undefined;

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    // 客户端断开 → 取消上游 LLM 请求
    const controller = new AbortController();
    req.on('close', () => controller.abort());

    try {
      // 生成事件跟踪（北极星精确口径分母）：话术 delta 计字，任一 error 即不完整
      let talkChars = 0;
      let snapshot = '';
      let failed = false;
      for await (const event of this.copilotGenerateService.streamStrategyOnce(
        body.externalUserId,
        member,
        body.strategy,
        body.generationId,
        controller.signal,
        tone,
        gear,
      )) {
        res.write(`data: ${JSON.stringify(event)}\n\n`);
        if (event.type === 'strategy' && event.delta) {
          talkChars += event.delta.length;
          snapshot += event.delta;
        } else if (event.type === 'error') {
          failed = true;
        }
      }
      this.recordCopilotGeneration(
        body.externalUserId,
        member,
        body.strategy,
        body.generationId,
        failed ? 0 : talkChars,
        snapshot,
      );
    } catch (err: any) {
      res.write(`data: ${JSON.stringify({ type: 'error', message: err.message })}\n\n`);
    }
    res.end();
  }

  /**
   * 合并生成（SSE）：一个按钮跑完「读数 + 判断 + 话术」。
   * 事件序：intent{category,psychology,generationId} → stage×2 → brief delta ⇄ strategy delta → done。
   * 与 /strategy 的区别：generationId 在本端点内铸造（/intent 不再前置调用）；
   * pastedConversation 的资产化与意图回填仍走 analyzeIntent 内部路径。
   * strategy 白名单校验、缺省 AUTO（打法由模型自主决定）；旧客户端传来的 gear 忽略。
   * 旧 /strategy 保留给「换一版」（同一 generationId 重跑，不重算意图）。
   */
  @Post('assist')
  async streamAssist(
    @Body()
    body: {
      externalUserId?: string;
      strategy?: string;
      pastedConversation?: string;
    },
    @CurrentMember() member: { userId: string; corpId: string },
    @Req() req: Request,
    @Res() res: Response,
  ) {
    if (!body?.externalUserId) throw new BadRequestException('缺少 externalUserId');
    // 策略白名单校验，缺省 AUTO；白名单校验后的值即归因值（SendEvent.strategy）
    if (body.strategy !== undefined && !COPILOT_STRATEGIES.includes(body.strategy as never)) {
      throw new BadRequestException('非法 strategy');
    }
    const strategy = body.strategy ?? 'AUTO';

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    const controller = new AbortController();
    req.on('close', () => controller.abort());

    // 生成事件跟踪：generationId 由 intent 事件回传；strategy delta = 话术半
    let generationId: string | undefined;
    let talkChars = 0;
    let snapshot = '';
    let failed = false;
    try {
      for await (const event of this.copilotGenerateService.streamAssist(
        body.externalUserId,
        member,
        strategy,
        controller.signal,
        { pastedConversation: body.pastedConversation },
      )) {
        res.write(`data: ${JSON.stringify(event)}\n\n`);
        if (event.type === 'intent') generationId = event.generationId;
        else if (event.type === 'strategy' && event.delta) {
          talkChars += event.delta.length;
          snapshot += event.delta;
        } else if (event.type === 'error') failed = true;
      }
      this.recordCopilotGeneration(
        body.externalUserId,
        member,
        strategy,
        generationId,
        failed ? 0 : talkChars,
        snapshot,
      );
    } catch (err: any) {
      res.write(`data: ${JSON.stringify({ type: 'error', message: err.message })}\n\n`);
    }
    res.end();
  }

  /**
   * 生成事件落库（best-effort，不阻塞响应收尾）：话术半有实际产出才算一次生成
   * （中途断开/上游报错不计——销售没拿到完整话术，不算精确口径分母）。
   */
  private recordCopilotGeneration(
    externalUserId: string,
    member: { userId: string; corpId: string },
    strategy: string,
    generationId: string | undefined,
    talkChars: number,
    snapshot: string,
  ) {
    if (talkChars <= 0) return;
    void this.sendEventService
      .recordGeneration(
        {
          externalUserId,
          generationId,
          strategy,
          source: 'COPILOT',
          contentSnapshot: snapshot,
        },
        member,
      )
      .catch(() => {});
  }

  /** 旧版 /analyze 废弃 shim：sidebar 随 api 镜像同发，仅防旧 HTML 缓存残留调用时报 404 无提示 */
  @Post('analyze')
  analyzeLegacy(@Res() res: Response) {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();
    res.write(
      `data: ${JSON.stringify({ type: 'error', message: '页面已更新，请刷新后重试' })}\n\n`,
    );
    res.end();
  }

  /** 更新客户画像（原「生成标签」入口升级）：粘贴对话 → 强制重生成画像段落 + 标签副产品 */
  @Post('profile/update')
  updateProfile(
    @Body() body: { externalUserId?: string; pastedConversation?: string },
    @CurrentMember() member: { userId: string; corpId: string },
  ) {
    if (!body?.externalUserId) throw new BadRequestException('缺少 externalUserId');
    return this.copilotGenerateService.updateProfile(
      body.externalUserId,
      member,
      body.pastedConversation,
    );
  }

  /** 发送事件上报（采纳率 + 合规审计） */
  @Post('send/record')
  sendRecord(
    @Body() body: SendEventInput,
    @CurrentMember() member: { userId: string; corpId: string },
  ) {
    if (!body?.externalUserId || !body?.msgType) {
      throw new BadRequestException('缺少 externalUserId / msgType');
    }
    return this.sendEventService.record(body, member);
  }

  /** 成员工作统计（顶栏状态条静息态）：AI 起草条数 + 递出协助次数 */
  @Get('stats')
  stats(@CurrentMember() member: { userId: string; corpId: string }) {
    return this.sendEventService.memberStats(member);
  }

  /** 在售商品列表（侧边栏选产品卡片用） */
  @Get('products')
  products() {
    return this.productsService.listProducts();
  }

  /** 画像驱动的产品/兑换卡推荐（纯规则引擎，零 LLM；P1 红线：只展示，发送仍人工确认） */
  @Get('recommendations')
  recommendations(
    @Query('externalUserId') externalUserId: string,
    @CurrentMember() member: { userId: string; corpId: string },
  ) {
    if (!externalUserId) throw new BadRequestException('缺少 externalUserId');
    return this.recommendService.recommendFor(externalUserId, member);
  }

  /** 组装某商品的小程序卡片发送参数（appid/title/imgUrl/page） */
  @Get('products/:id/card')
  productCard(@Param('id') id: string) {
    return this.productsService.getProductCard(id);
  }

  /** 可发兑换卡种列表（M4） */
  @Get('coupon-templates')
  couponTemplates() {
    return this.couponService.listTemplates();
  }

  /**
   * 待跟进任务列表（销售任务引擎：到期 PENDING，派单任务仅归属销售可见）。
   * externalUserId 传 = 限定该客户（交接深链页）；不传 = 当前成员跨客户全局待办（侧边栏置顶区）。
   */
  @Get('tasks')
  tasks(
    @Query('externalUserId') externalUserId: string | undefined,
    @CurrentMember() member: { userId: string; corpId: string },
  ) {
    return this.taskService.listTasks(externalUserId || undefined, member);
  }

  /** 生成复购跟进话术（缓存到任务；force=true 换一条；归属校验改为派单可见性，跨客户可操作） */
  @Post('tasks/:id/followup')
  taskFollowup(
    @Param('id') id: string,
    @Body() body: { externalUserId?: string; force?: boolean },
    @CurrentMember() member: { userId: string; corpId: string },
  ) {
    return this.taskService.generateFollowup(id, member, body?.force);
  }

  /** 任务完成（sent）/忽略（dismissed） */
  @Post('tasks/:id/complete')
  taskComplete(
    @Param('id') id: string,
    @Body() body: { action?: 'sent' | 'dismissed' },
    @CurrentMember() member: { userId: string; corpId: string },
  ) {
    if (!body?.action) throw new BadRequestException('缺少 action');
    return this.taskService.complete(id, body.action, member);
  }

  /** 派给我的公域物料列表（F10 P3：EXPORTED + assigneeId = 当前成员；内容维度，不绑客户） */
  @Get('materials')
  materials(@CurrentMember() member: { userId: string; corpId: string }) {
    return this.materialService.listMaterials(member);
  }

  /** 物料详情：卡片文案 + 按序合成图 URL（非本人派发按不存在处理） */
  @Get('materials/:id')
  materialDetail(
    @Param('id') id: string,
    @CurrentMember() member: { userId: string; corpId: string },
  ) {
    return this.materialService.getMaterial(id, member);
  }

  /** 定向发放兑换卡，返回小程序卡片发送参数（runId 传 = 营销引擎建议发放，采纳后回写 CONFIRMED） */
  @Post('coupons/issue')
  issueCoupon(
    @Body() body: { templateId?: string; externalUserId?: string; runId?: string },
    @CurrentMember() member: { userId: string; corpId: string },
  ) {
    if (!body?.templateId || !body?.externalUserId) {
      throw new BadRequestException('缺少 templateId / externalUserId');
    }
    return this.couponService.issue(
      body.templateId,
      body.externalUserId,
      member,
      body.runId || undefined,
    );
  }

  /** 忽略营销建议（F13：MarketingRun SUGGESTED → DISMISSED） */
  @Post('marketing/runs/:id/dismiss')
  dismissMarketingRun(
    @Param('id') id: string,
    @CurrentMember() member: { userId: string; corpId: string },
  ) {
    return this.marketingRunService.dismiss(id, member.userId);
  }

  /** JS-SDK 签名（侧边栏 ww.config 前置） */
  @Post('jsapi-config')
  jsapiConfig(@Body('url') url: string) {
    if (!url) throw new BadRequestException('缺少 url');
    return this.authService.getJsapiConfig(url);
  }

  // ─── 客户记忆（ContactMemory，vision §8 可查改删） ────────────────

  private static readonly MEMORY_TYPES = [
    'PREFERENCE',
    'TABOO',
    'CYCLE',
    'HISTORY',
    'CONTEXT',
    'AUTHORIZATION',
  ];

  /** externalUserId → contactId（unique 优先，openId 同体系回退，对齐 getProfile） */
  private async resolveContactId(externalUserId: string): Promise<string> {
    const contact =
      (await this.prisma.contact.findUnique({ where: { externalUserId } })) ??
      (await this.prisma.contact.findFirst({ where: { openId: externalUserId } }));
    if (!contact) throw new NotFoundException('客户档案不存在');
    return contact.id;
  }

  /** 跨客户写防护：memoryId 必须归属当前解析出的客户 */
  private async assertMemoryInScope(memoryId: string, contactId: string): Promise<void> {
    const row = await this.prisma.contactMemory.findUnique({ where: { id: memoryId } });
    if (!row || row.contactId !== contactId) {
      throw new NotFoundException('记忆不存在');
    }
  }

  /** 新建/编辑记忆（人工条目自动上锁，免疫 AI 覆盖） */
  @Post('memories/save')
  async saveMemory(
    @Body()
    body: {
      externalUserId?: string;
      memoryId?: string;
      type?: string;
      subject?: string;
      content?: string;
    },
    @CurrentMember() member: { userId: string; corpId: string },
  ) {
    if (!body?.externalUserId || !body?.type || !body?.subject?.trim() || !body?.content?.trim()) {
      throw new BadRequestException('缺少 externalUserId / type / subject / content');
    }
    if (!SidebarClientController.MEMORY_TYPES.includes(body.type)) {
      throw new BadRequestException('非法记忆类型');
    }
    const contactId = await this.resolveContactId(body.externalUserId);
    if (body.memoryId) await this.assertMemoryInScope(body.memoryId, contactId);
    return this.contactMemory.upsertManual(
      {
        contactId,
        id: body.memoryId,
        type: body.type as never,
        subject: body.subject.trim().slice(0, 12),
        content: body.content.trim().slice(0, 200),
      },
      { type: 'sidebar', ref: member.userId },
    );
  }

  /** 待确认 → 已确认 */
  @Post('memories/:id/confirm')
  async confirmMemory(@Param('id') id: string, @Body() body: { externalUserId?: string }) {
    if (!body?.externalUserId) throw new BadRequestException('缺少 externalUserId');
    const contactId = await this.resolveContactId(body.externalUserId);
    await this.assertMemoryInScope(id, contactId);
    return this.contactMemory.confirm(id);
  }

  /** 删除记忆（软墓碑 RETIRED） */
  @Post('memories/:id/delete')
  async deleteMemory(@Param('id') id: string, @Body() body: { externalUserId?: string }) {
    if (!body?.externalUserId) throw new BadRequestException('缺少 externalUserId');
    const contactId = await this.resolveContactId(body.externalUserId);
    await this.assertMemoryInScope(id, contactId);
    return this.contactMemory.remove(id);
  }
}

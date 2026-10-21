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
import { CopilotGenerateService } from '../services/copilot-generate.service';
import { SendEventInput, SendEventService } from '../services/send-event.service';
import { SidebarAuthService } from '../services/sidebar-auth.service';
import { SidebarProductsService } from '../services/sidebar-products.service';
import { SidebarCouponService } from '../services/sidebar-coupon.service';
import { SidebarProfileService } from '../services/sidebar-profile.service';
import { SidebarTaskService } from '../services/sidebar-task.service';
import { SidebarMaterialService } from '../services/sidebar-material.service';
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
    private readonly contactMemory: ContactMemoryService,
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
   * AI 生成（SSE）：意图识别 + 3 策略并行流式话术
   * 事件：intent → strategy(A/B/C) 增量 → done
   * 可选 pastedConversation：销售粘贴的实时对话（私聊记录企微不开放，人工粘贴替代）
   */
  @Post('analyze')
  async analyze(
    @Body() body: { externalUserId?: string; pastedConversation?: string },
    @CurrentMember() member: { userId: string; corpId: string },
    @Req() req: Request,
    @Res() res: Response,
  ) {
    if (!body?.externalUserId) throw new BadRequestException('缺少 externalUserId');

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    // 客户端断开 → 取消上游 LLM 请求
    const controller = new AbortController();
    req.on('close', () => controller.abort());

    try {
      for await (const event of this.copilotGenerateService.generateStream(
        body.externalUserId,
        member,
        controller.signal,
        body.pastedConversation,
      )) {
        res.write(`data: ${JSON.stringify(event)}\n\n`);
      }
    } catch (err: any) {
      res.write(`data: ${JSON.stringify({ type: 'error', message: err.message })}\n\n`);
    }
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

  /** 在售商品列表（侧边栏选产品卡片用） */
  @Get('products')
  products() {
    return this.productsService.listProducts();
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

  /** 待跟进任务列表（销售任务引擎：到期 PENDING，派单任务仅归属销售可见） */
  @Get('tasks')
  tasks(
    @Query('externalUserId') externalUserId: string,
    @CurrentMember() member: { userId: string; corpId: string },
  ) {
    if (!externalUserId) throw new BadRequestException('缺少 externalUserId');
    return this.taskService.listTasks(externalUserId, member);
  }

  /** 生成复购跟进话术（缓存到任务；force=true 换一条） */
  @Post('tasks/:id/followup')
  taskFollowup(
    @Param('id') id: string,
    @Body() body: { externalUserId?: string; force?: boolean },
    @CurrentMember() member: { userId: string; corpId: string },
  ) {
    if (!body?.externalUserId) throw new BadRequestException('缺少 externalUserId');
    return this.taskService.generateFollowup(id, body.externalUserId, member, body.force);
  }

  /** 任务完成（sent）/忽略（dismissed） */
  @Post('tasks/:id/complete')
  taskComplete(
    @Param('id') id: string,
    @Body() body: { externalUserId?: string; action?: 'sent' | 'dismissed' },
    @CurrentMember() member: { userId: string; corpId: string },
  ) {
    if (!body?.externalUserId || !body?.action) {
      throw new BadRequestException('缺少 externalUserId / action');
    }
    return this.taskService.complete(id, body.externalUserId, body.action, member);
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

  /** 定向发放兑换卡，返回小程序卡片发送参数 */
  @Post('coupons/issue')
  issueCoupon(
    @Body() body: { templateId?: string; externalUserId?: string },
    @CurrentMember() member: { userId: string; corpId: string },
  ) {
    if (!body?.templateId || !body?.externalUserId) {
      throw new BadRequestException('缺少 templateId / externalUserId');
    }
    return this.couponService.issue(body.templateId, body.externalUserId, member);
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

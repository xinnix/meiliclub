import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../../prisma/prisma.service';
import { WecomApiService } from './wecom-api.service';

export interface ResolveContactWayOptions {
  /** 渠道前缀：kf_（客服名片引导）/ emp_（小程序销售顾问页），归因互不串扰 */
  statePrefix: string;
  /** add_contact_way 的备注 */
  remark?: string;
}

/**
 * 企微「联系我」单人活码解析（LiveCode 复用）
 * 按成员 + state 前缀查活跃活码，无则调企微创建并落库缓存
 */
@Injectable()
export class ContactWayService {
  private readonly logger = new Logger(ContactWayService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    private readonly wecomApiService: WecomApiService,
  ) {}

  async resolveForMember(
    memberUserid: string,
    opts: ResolveContactWayOptions,
  ): Promise<{ qrUrl: string; state: string; configId: string }> {
    const { statePrefix, remark } = opts;

    // 查活跃活码（接待成员含该 userid，且 state 为该渠道前缀）
    const existing = await this.prisma.liveCode.findFirst({
      where: {
        status: 'ACTIVE',
        memberUserids: { array_contains: [memberUserid] },
        state: { startsWith: statePrefix },
      },
      orderBy: { createdAt: 'desc' },
    });
    if (existing?.qrUrl) {
      return {
        qrUrl: existing.qrUrl,
        state: existing.state,
        configId: existing.contactWayConfigId,
      };
    }

    // 无活跃活码 → 调企微创建单人活码
    // 注意：add_contact_way 只返回 config_id，二维码需再调 get_contact_way 查询
    const state = `${statePrefix}${memberUserid.slice(0, 20)}`;
    const corpId = this.configService.get<string>('WX_WORK_CORP_ID', '');
    const secret = this.configService.get<string>('WX_WORK_SECRET', '');
    const accessToken = await this.wecomApiService.getAccessToken(corpId, secret);
    const created = await this.wecomApiService.addContactWay(accessToken, {
      type: 1, // 单人
      scene: 2, // 二维码
      user: [memberUserid],
      state,
      remark: remark ?? '「联系我」活码（自动创建）',
    });
    try {
      const detail = await this.wecomApiService.getContactWay(accessToken, created.config_id);
      // 企微实际返回 contact_way 为单个对象（文档写的是数组），两种形状都兼容
      const cw = detail?.contact_way;
      const qrUrl = Array.isArray(cw) ? cw[0]?.qr_code : cw?.qr_code;
      if (!qrUrl) throw new Error(`未获取到二维码 URL: ${JSON.stringify(detail).slice(0, 120)}`);

      await this.prisma.liveCode.create({
        data: {
          name: `${statePrefix === 'emp_' ? '小程序顾问' : '客服名片'}-${memberUserid}`,
          state,
          contactWayConfigId: created.config_id,
          qrUrl,
          memberUserids: [memberUserid],
          autoTags: [],
          status: 'ACTIVE',
        },
      });

      return { qrUrl, state, configId: created.config_id };
    } catch (err) {
      // 创建成功但查询/落库失败 → 回删企微侧配置，避免孤儿「联系我」堆积
      try {
        await this.wecomApiService.delContactWay(accessToken, created.config_id);
      } catch (delErr: any) {
        this.logger.warn(`孤儿活码回删失败 config_id=${created.config_id}: ${delErr.message}`);
      }
      throw err;
    }
  }
}

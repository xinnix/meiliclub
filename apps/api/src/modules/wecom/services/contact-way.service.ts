import { createHash } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { SettingsService } from '../../settings/settings.service';
import { WecomApiService } from './wecom-api.service';

export interface ResolveContactWayOptions {
  /** 渠道前缀：kf_（客服名片引导）/ emp_（小程序顾问页二维码）/ ap_（顾问插件 config_id），归因互不串扰 */
  statePrefix: string;
  /** add_contact_way 的备注 */
  remark?: string;
  /**
   * 活码场景：1=在小程序中联系（小程序「联系我」插件 plugid，无二维码）/ 2=通过二维码联系（默认）。
   * scene=1 时企微不返回 qr_code，故返回的 qrUrl 恒为 null，属正常路径而非失败。
   */
  scene?: 1 | 2;
}

export interface ResolvedContactWay {
  /** scene=2 为二维码 URL；scene=1 恒为 null（企微不返回 qr_code） */
  qrUrl: string | null;
  state: string;
  configId: string;
}

/**
 * 企微「联系我」单人活码解析（LiveCode 复用）
 * 按成员 + state 前缀 + scene 查活跃活码，无则调企微创建并落库缓存。
 *
 * 两种互补形态（advisor-assignment-plan §2.4）：
 * - scene=2 二维码型（emp_ / kf_ 前缀）：拿到 qr_code，小程序长按识别添加，归因可靠；
 * - scene=1 小程序内联系型（ap_ 前缀）：只拿到 config_id，作为小程序「联系我」插件的 plugid，
 *   点击直接拉起加好友半屏；企微环境/H5 不支持插件，必须保留二维码兜底。
 */
@Injectable()
export class ContactWayService {
  private readonly logger = new Logger(ContactWayService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly wecomApiService: WecomApiService,
  ) {}

  async resolveForMember(
    memberUserid: string,
    opts: ResolveContactWayOptions,
  ): Promise<ResolvedContactWay> {
    const { statePrefix, remark } = opts;
    const scene = opts.scene ?? 2;

    // 查活跃活码（接待成员含该 userid，state 为该渠道前缀，scene 一致）
    // scene 必须参与过滤：emp_/ap_ 前缀虽已分叉，scene 双保险防历史数据串码
    const existing = await this.prisma.liveCode.findFirst({
      where: {
        status: 'ACTIVE',
        scene,
        memberUserids: { array_contains: [memberUserid] },
        state: { startsWith: statePrefix },
      },
      orderBy: { createdAt: 'desc' },
    });
    // scene=1 的 qrUrl 恒为 null，不能像 scene=2 那样用 `existing?.qrUrl` 判断存在性，
    // 否则每次 resolve 都会重复创建 config_id（§9.10 坑 10）
    if (existing) {
      return {
        qrUrl: existing.qrUrl,
        state: existing.state,
        configId: existing.contactWayConfigId,
      };
    }

    // 无活跃活码 → 调企微创建单人活码
    // 注意：scene=2 的 add_contact_way 只返回 config_id，二维码需再调 get_contact_way 查询；
    //       scene=1 不返回 qr_code（官方文档明示 qr_code 仅在 scene=2 时返回），跳过查询
    const state = ContactWayService.buildState(statePrefix, memberUserid, scene);
    const corpId = this.settings.get('WX_WORK_CORP_ID') ?? '';
    const secret = this.settings.get('WX_WORK_SECRET') ?? '';
    const accessToken = await this.wecomApiService.getAccessToken(corpId, secret);
    const created = await this.wecomApiService.addContactWay(accessToken, {
      type: 1, // 单人
      scene,
      user: [memberUserid],
      state,
      remark: remark ?? '「联系我」活码（自动创建）',
      skipVerify: true, // 免验证添加：显式传参防复发，不依赖企微历史默认语义
    });

    try {
      let qrUrl: string | null = null;
      if (scene === 2) {
        const detail = await this.wecomApiService.getContactWay(accessToken, created.config_id);
        // 企微实际返回 contact_way 为单个对象（文档写的是数组），两种形状都兼容
        const cw = detail?.contact_way;
        qrUrl = (Array.isArray(cw) ? cw[0]?.qr_code : cw?.qr_code) ?? null;
        if (!qrUrl) throw new Error(`未获取到二维码 URL: ${JSON.stringify(detail).slice(0, 120)}`);
      }

      await this.prisma.liveCode.create({
        data: {
          name: ContactWayService.buildName(statePrefix, memberUserid),
          state,
          contactWayConfigId: created.config_id,
          qrUrl,
          scene,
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

  /**
   * state 短码（企微限制 ≤30 字节，超长 userid 会撞码）。
   * scene=2 沿用 `前缀 + userid.slice(0,20)`（既有行为，不改避免已投放二维码归因漂移）；
   * scene=1 定死 `前缀 + sha1(userid).slice(0,12)`，前缀 ap_ 共 15 字节（advisor-assignment-plan §9.5）。
   */
  private static buildState(statePrefix: string, memberUserid: string, scene: 1 | 2): string {
    if (scene === 1) {
      const digest = createHash('sha1').update(memberUserid).digest('hex').slice(0, 12);
      return `${statePrefix}${digest}`;
    }
    return `${statePrefix}${memberUserid.slice(0, 20)}`;
  }

  /** 活码名称（人类可读标识；state 为短码/哈希，不可反查） */
  private static buildName(statePrefix: string, memberUserid: string): string {
    const labelMap: Record<string, string> = {
      emp_: '小程序顾问',
      kf_: '客服名片',
      ap_: '小程序顾问插件',
    };
    return `${labelMap[statePrefix] ?? '联系我'}-${memberUserid}`;
  }
}

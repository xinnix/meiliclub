import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { type CreateStoreGroupCodeInput, type UpdateStoreGroupCodeInput } from '@meiliclub/shared';
import { BaseService } from '../../../common/base.service';
import { BusinessException } from '../../../core/exceptions';
import { PrismaService } from '../../../prisma/prisma.service';
import { SettingsService } from '../../settings/settings.service';
import { WecomApiService } from '../../wecom/services/wecom-api.service';

/** state 短码前缀 + 随机段长度（gc_ + 6 位 base36 = 9 字节，远小于企微 30 字节限制） */
const STATE_PREFIX = 'gc_';
const STATE_RANDOM_LEN = 6;
const BASE36 = '0123456789abcdefghijklmnopqrstuvwxyz';

/** groupchat/list owner_filter.userid_list 单次上限（超 100 人企微报 81017） */
const OWNER_BATCH_SIZE = 100;
/** 分页拉取群列表的页数安全上限（防 next_cursor 死循环） */
const LIST_MAX_PAGES = 20;
/** groupchat/get 并发上限（避免打爆企微频控） */
const DETAIL_CONCURRENCY = 5;
const SEED_CHAT_MIN = 1;
const SEED_CHAT_MAX = 5;
const ROOM_BASE_NAME_MAX_CHARS = 40;

export interface ParsedGroupChat {
  chatId: string;
  name: string;
  ownerUserid: string | null;
  memberCount: number;
  customerCount: number;
  createTime: number | null;
}

export interface StoreStaffSummary {
  activeStaffCount: number;
  boundStaffCount: number;
  unboundStaffCount: number;
  userids: string[];
  members: Array<{ name: string; wecomUserid: string }>;
}

/** 列表/详情统一派生统计：只统计 NORMAL 态群 */
export function summarizeGroupChats(
  chats: Array<{
    status?: string | null;
    memberCount?: number | null;
    customerCount?: number | null;
  }>,
): { chatCount: number; totalMembers: number; totalCustomers: number } {
  const active = chats.filter((c) => (c.status ?? 'NORMAL') === 'NORMAL');
  return {
    chatCount: active.length,
    totalMembers: active.reduce((sum, c) => sum + (c.memberCount ?? 0), 0),
    totalCustomers: active.reduce((sum, c) => sum + (c.customerCount ?? 0), 0),
  };
}

/** 从 add_join_way / get_join_way 响应取二维码 URL（get_join_way 返回 join_way.qr_code） */
export function extractJoinWayQr(detail: any): string {
  return detail?.join_way?.qr_code ?? '';
}

/**
 * 判断群名是否是本配置自动建群的群：
 * 启发式（待真机验证）：groupchat/list 按门店员工（群主）拉到、且群名以 roomBaseName 开头、
 * 剩余部分包含数字序号（如「滨江店福利群2」「滨江店福利群 2」）。
 * 企微自动建群的实际命名规则（序号连接符/是否截断）尚未真机验证，上线后按实际群名收窄。
 */
export function isAutoRoomChatName(
  name: string | null | undefined,
  roomBaseName: string | null,
): boolean {
  if (!name || !roomBaseName) return false;
  if (!name.startsWith(roomBaseName)) return false;
  const rest = name.slice(roomBaseName.length);
  return rest.length > 0 && /\d/.test(rest);
}

/** 从 groupchat/get 响应解析群级信息（外部客户数 = type=2 的成员数；总数 = member_list.length） */
export function parseGroupChatDetail(detail: any): ParsedGroupChat | null {
  const gc = detail?.group_chat;
  if (!gc?.chat_id) return null;
  const members = Array.isArray(gc.member_list) ? gc.member_list : [];
  return {
    chatId: gc.chat_id,
    name: gc.name ?? '',
    ownerUserid: gc.owner ?? null,
    memberCount: members.length,
    customerCount: members.filter((m: any) => Number(m?.type) === 2).length,
    createTime: gc.create_time ?? null,
  };
}

/** 默认群名前缀：{门店名}福利群（≤40 字符，超长截断） */
export function buildDefaultRoomBaseName(storeName: string): string {
  const suffix = '福利群';
  const chars = Array.from(storeName ?? '');
  const max = ROOM_BASE_NAME_MAX_CHARS - Array.from(suffix).length;
  return `${chars.slice(0, Math.max(0, max)).join('')}${suffix}`;
}

/** 默认配置名：{门店名}客户群 */
export function buildDefaultConfigName(storeName: string): string {
  return `${Array.from(storeName ?? '')
    .slice(0, 47)
    .join('')}客户群`;
}

/** 限并发执行 map */
async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const idx = next++;
      results[idx] = await fn(items[idx]);
    }
  });
  await Promise.all(workers);
  return results;
}

/**
 * 门店客户群（群活码）管理：
 * - 一店一个企微「客户群-加入群聊」add_join_way（scene=2 二维码）
 * - 满员自动建群：auto_create_room=1，room_base_name/room_base_id
 * - 只存群级信息（群名/群主/人数/状态），不落群成员绑定
 */
@Injectable()
export class StoreGroupCodeService extends BaseService<'storeGroupCode'> {
  private readonly logger = new Logger(StoreGroupCodeService.name);

  constructor(
    prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly wecomApiService: WecomApiService,
  ) {
    super(prisma, 'storeGroupCode');
  }

  private hasCredential(): boolean {
    return Boolean(
      (this.settings.get('WX_WORK_CORP_ID') ?? '') && (this.settings.get('WX_WORK_SECRET') ?? ''),
    );
  }

  /** seed/mock 行守卫：config_id 非企微真实值（mock_ 前缀），跳过远端调用 */
  private isMockConfig(configId: string): boolean {
    return configId.startsWith('mock_');
  }

  private async getAccessToken(): Promise<string> {
    const corpId = this.settings.get('WX_WORK_CORP_ID') ?? '';
    const secret = this.settings.get('WX_WORK_SECRET') ?? '';
    return this.wecomApiService.getAccessToken(corpId, secret);
  }

  private assertWecomCredential(): void {
    if (!this.hasCredential()) {
      throw new BusinessException({
        message:
          '企业微信未配置：请在「平台参数 → 企业微信」配置 WX_WORK_CORP_ID 与 WX_WORK_SECRET',
        errorCode: 'GROUPCODE_WECOM_NOT_CONFIGURED',
      });
    }
  }

  /** 生成唯一 state 短码（gc_ + 6 位 base36，查重循环） */
  async generateState(): Promise<string> {
    for (let i = 0; i < 10; i++) {
      let rand = '';
      for (let j = 0; j < STATE_RANDOM_LEN; j++) {
        rand += BASE36[Math.floor(Math.random() * BASE36.length)];
      }
      const state = `${STATE_PREFIX}${rand}`;
      const exists = await this.prisma.storeGroupCode.findUnique({ where: { state } });
      if (!exists) return state;
    }
    throw new BusinessException({
      message: 'state 短码生成冲突，请重试',
      errorCode: 'GROUPCODE_STATE_CONFLICT',
    });
  }

  private seedChatIdsOf(record: { seedChatIds: unknown }): string[] {
    return Array.isArray(record.seedChatIds)
      ? (record.seedChatIds as unknown[]).filter((v): v is string => typeof v === 'string')
      : [];
  }

  private normalizeSeedChatIds(seedChatIds: string[]): string[] {
    const ids = (seedChatIds ?? []).map((s) => s.trim()).filter(Boolean);
    if (ids.length < SEED_CHAT_MIN || ids.length > SEED_CHAT_MAX) {
      throw new BusinessException({
        message: `种子群数量须为 ${SEED_CHAT_MIN}~${SEED_CHAT_MAX} 个`,
        errorCode: 'GROUPCODE_SEED_CHAT_INVALID',
      });
    }
    if (new Set(ids).size !== ids.length) {
      throw new BusinessException({
        message: '种子群不能重复',
        errorCode: 'GROUPCODE_SEED_CHAT_DUPLICATE',
      });
    }
    return ids;
  }

  /** 门店在职员工企微 userid（StoreStaff where storeId + isActive，employee.wecomUserid 非空） */
  async loadStoreStaff(storeId: string): Promise<StoreStaffSummary> {
    const staff = await this.prisma.storeStaff.findMany({
      where: { storeId, isActive: true },
      select: {
        id: true,
        name: true,
        employee: { select: { name: true, wecomUserid: true } },
      },
      orderBy: { name: 'asc' },
    });
    const bound = staff.filter((s) => Boolean(s.employee?.wecomUserid));
    const members: Array<{ name: string; wecomUserid: string }> = [];
    const seenUserids = new Set<string>();
    for (const s of bound) {
      const userid = s.employee!.wecomUserid!;
      if (seenUserids.has(userid)) continue;
      seenUserids.add(userid);
      members.push({ name: s.employee?.name ?? s.name, wecomUserid: userid });
    }
    return {
      activeStaffCount: staff.length,
      boundStaffCount: bound.length,
      unboundStaffCount: staff.length - bound.length,
      userids: Array.from(seenUserids),
      members,
    };
  }

  /** 按门店在职员工群主拉群聊列表（分批 ≤100 + cursor 分页，去重） */
  private async listOwnerChatIds(accessToken: string, userids: string[]): Promise<string[]> {
    const seen = new Set<string>();
    for (let i = 0; i < userids.length; i += OWNER_BATCH_SIZE) {
      const batch = userids.slice(i, i + OWNER_BATCH_SIZE);
      let cursor: string | undefined;
      for (let page = 0; page < LIST_MAX_PAGES; page++) {
        const res = await this.wecomApiService.listGroupChats(accessToken, {
          limit: 1000,
          ownerUserids: batch,
          cursor,
        });
        for (const item of res?.group_chat_list ?? []) {
          if (item?.chat_id) seen.add(item.chat_id);
        }
        cursor = res?.next_cursor || undefined;
        if (!cursor) break;
      }
    }
    return Array.from(seen);
  }

  /** 并发限流批量拉群详情（单个失败记日志跳过，不阻断整轮） */
  private async fetchDetails(
    accessToken: string,
    chatIds: string[],
  ): Promise<Map<string, ParsedGroupChat>> {
    const out = new Map<string, ParsedGroupChat>();
    const parsed = await mapWithConcurrency(chatIds, DETAIL_CONCURRENCY, async (chatId) => {
      try {
        const detail = await this.wecomApiService.getGroupChat(accessToken, chatId);
        return parseGroupChatDetail(detail);
      } catch (err: any) {
        this.logger.warn(`拉取客户群详情失败 chat_id=${chatId}: ${err?.message ?? err}`);
        return null;
      }
    });
    for (const p of parsed) {
      if (p) out.set(p.chatId, p);
    }
    return out;
  }

  /**
   * 拉取门店可选种子群：
   * 门店在职员工（已绑定企微 userid）→ 分批 groupchat/list → 并发 groupchat/get 详情。
   * 返回员工绑定情况提示（未绑定人数）与候选群列表。
   */
  async listCandidateChats(storeId: string) {
    const store = await this.prisma.store.findUnique({ where: { id: storeId } });
    if (!store || store.deletedAt) {
      throw new BusinessException({
        message: '门店不存在',
        errorCode: 'GROUPCODE_STORE_NOT_FOUND',
      });
    }
    this.assertWecomCredential();
    const staff = await this.loadStoreStaff(storeId);
    if (staff.userids.length === 0) {
      return {
        storeId,
        storeName: store.name,
        staffUserids: staff.userids,
        staffSummary: {
          activeCount: staff.activeStaffCount,
          boundCount: staff.boundStaffCount,
          unboundCount: staff.unboundStaffCount,
        },
        staff: staff.members,
        chats: [],
      };
    }

    const accessToken = await this.getAccessToken();
    const chatIds = await this.listOwnerChatIds(accessToken, staff.userids);
    const details = await this.fetchDetails(accessToken, chatIds);
    const nameByUserid = new Map(staff.members.map((m) => [m.wecomUserid, m.name]));

    const chats = Array.from(details.values())
      .map((c) => ({
        chatId: c.chatId,
        name: c.name,
        owner: c.ownerUserid,
        ownerName: c.ownerUserid ? (nameByUserid.get(c.ownerUserid) ?? c.ownerUserid) : null,
        memberCount: c.memberCount,
        customerCount: c.customerCount,
        createTime: c.createTime,
      }))
      .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));

    return {
      storeId,
      storeName: store.name,
      staffUserids: staff.userids,
      staffSummary: {
        activeCount: staff.activeStaffCount,
        boundCount: staff.boundStaffCount,
        unboundCount: staff.unboundStaffCount,
      },
      staff: staff.members,
      chats,
    };
  }

  /** 拉取 get_join_way 取 qr_code（失败抛错，调用方负责回删孤儿配置） */
  private async fetchJoinWayQr(accessToken: string, configId: string): Promise<string> {
    const detail = await this.wecomApiService.getJoinWay(accessToken, configId);
    const qrUrl = extractJoinWayQr(detail);
    if (!qrUrl) {
      throw new Error(`未获取到群活码二维码 URL: ${JSON.stringify(detail).slice(0, 120)}`);
    }
    return qrUrl;
  }

  private parsedToChatData(p: ParsedGroupChat) {
    return {
      name: p.name,
      ownerUserid: p.ownerUserid,
      memberCount: p.memberCount,
      customerCount: p.customerCount,
      status: 'NORMAL' as const,
      syncedAt: new Date(),
    };
  }

  /** 同步种子群行：新加的插、移除的删、保留的刷新详情（details 中缺失则保持原值） */
  private async syncSeedChats(
    storeGroupCodeId: string,
    seedChatIds: string[],
    details: Map<string, ParsedGroupChat>,
  ): Promise<void> {
    const existing = await this.prisma.storeGroupChat.findMany({
      where: { storeGroupCodeId },
    });
    const existingByChatId = new Map<string, (typeof existing)[number]>(
      existing.map((c) => [c.chatId, c] as const),
    );
    const seedSet = new Set(seedChatIds);

    for (const row of existing) {
      if (row.isSeed && !seedSet.has(row.chatId)) {
        await this.prisma.storeGroupChat.delete({ where: { id: row.id } });
      }
    }

    for (const chatId of seedChatIds) {
      const detail = details.get(chatId);
      const cur = existingByChatId.get(chatId);
      if (cur) {
        await this.prisma.storeGroupChat.update({
          where: { id: cur.id },
          data: { isSeed: true, ...(detail ? this.parsedToChatData(detail) : {}) },
        });
      } else {
        await this.prisma.storeGroupChat.create({
          data: {
            storeGroupCodeId,
            chatId,
            isSeed: true,
            ...(detail
              ? this.parsedToChatData(detail)
              : { status: 'NORMAL' as const, syncedAt: null }),
          },
        });
      }
    }
  }

  /**
   * 创建门店群码：
   * 校验门店/唯一配置/种子群 → add_join_way → get_join_way 取二维码 → 落库（含种子群行）。
   * add_join_way 成功但后续失败 → 尽力 del_join_way 回删防孤儿（对齐 contact-way 做法）。
   */
  async createWithWecom(input: CreateStoreGroupCodeInput, adminId?: string) {
    const store = await this.prisma.store.findUnique({ where: { id: input.storeId } });
    if (!store || store.deletedAt) {
      throw new BusinessException({
        message: '门店不存在',
        errorCode: 'GROUPCODE_STORE_NOT_FOUND',
      });
    }
    const existing = await this.prisma.storeGroupCode.findUnique({
      where: { storeId: input.storeId },
    });
    if (existing) {
      throw new BusinessException({
        message: `门店「${store.name}」已配置客户群码，一店仅支持一个群码`,
        errorCode: 'GROUPCODE_STORE_ALREADY_CONFIGURED',
      });
    }
    const seedChatIds = this.normalizeSeedChatIds(input.seedChatIds);
    this.assertWecomCredential();

    const state = await this.generateState();
    const name = input.name?.trim() || buildDefaultConfigName(store.name);
    const roomBaseName = input.roomBaseName?.trim() || buildDefaultRoomBaseName(store.name);
    const roomBaseId = input.roomBaseId ?? 1;
    const remark = input.remark?.trim() || undefined;

    const accessToken = await this.getAccessToken();
    const created = await this.wecomApiService.addJoinWay(accessToken, {
      scene: 2,
      remark,
      autoCreateRoom: true,
      roomBaseName,
      roomBaseId,
      chatIdList: seedChatIds,
      state,
    });
    if (!created?.config_id) {
      throw new Error('企微 add_join_way 未返回 config_id');
    }

    try {
      const qrUrl = await this.fetchJoinWayQr(accessToken, created.config_id);
      const details = await this.fetchDetails(accessToken, seedChatIds);
      return await this.prisma.storeGroupCode.create({
        data: {
          storeId: input.storeId,
          name,
          state,
          joinWayConfigId: created.config_id,
          qrUrl,
          remark: remark ?? null,
          autoCreateRoom: true,
          roomBaseName,
          roomBaseId,
          seedChatIds,
          status: 'ACTIVE',
          createdById: adminId,
          updatedById: adminId,
          chats: {
            create: seedChatIds.map((chatId) => {
              const p = details.get(chatId);
              return {
                chatId,
                isSeed: true,
                ...(p ? this.parsedToChatData(p) : { status: 'NORMAL' as const, syncedAt: null }),
              };
            }),
          },
        },
        include: { chats: true, store: { select: { id: true, name: true } } },
      });
    } catch (err: any) {
      try {
        await this.wecomApiService.delJoinWay(accessToken, created.config_id);
      } catch (delErr: any) {
        this.logger.warn(
          `孤儿群活码回删失败 config_id=${created.config_id}: ${delErr?.message ?? delErr}`,
        );
      }
      throw err;
    }
  }

  /**
   * 更新门店群码：名称/种子群/群名前缀/起始序号/启停状态。
   * - 企微字段变更 → update_join_way（全量覆盖）→ get_join_way 刷新 qrUrl
   * - 停用 = del_join_way（失败不落库防假停用）；重新启用 = 重新 add_join_way + get_join_way（二维码会变化）
   */
  async updateWithWecom(id: string, input: UpdateStoreGroupCodeInput, adminId?: string) {
    const before = await this.prisma.storeGroupCode.findUnique({ where: { id } });
    if (!before) {
      throw new BusinessException({ message: '门店群码不存在', errorCode: 'GROUPCODE_NOT_FOUND' });
    }

    const beforeSeedIds = this.seedChatIdsOf(before);
    const nextSeedIds =
      input.seedChatIds !== undefined
        ? this.normalizeSeedChatIds(input.seedChatIds)
        : beforeSeedIds;
    const nextName = input.name?.trim() ?? before.name;
    const nextRemark = input.remark !== undefined ? input.remark.trim() || null : before.remark;
    const nextRoomBaseName =
      input.roomBaseName !== undefined ? input.roomBaseName.trim() : before.roomBaseName;
    const nextRoomBaseId = input.roomBaseId ?? before.roomBaseId;
    const nextStatus = input.status ?? before.status;

    const seedChanged = JSON.stringify(nextSeedIds) !== JSON.stringify(beforeSeedIds);
    const wecomFieldsChanged =
      seedChanged ||
      nextRemark !== before.remark ||
      nextRoomBaseName !== before.roomBaseName ||
      nextRoomBaseId !== before.roomBaseId;

    const disabling = nextStatus === 'DISABLED' && before.status === 'ACTIVE';
    const enabling = nextStatus === 'ACTIVE' && before.status === 'DISABLED';

    let nextConfigId = before.joinWayConfigId;
    let nextQrUrl = before.qrUrl;
    const skipRemote = !before.joinWayConfigId || this.isMockConfig(before.joinWayConfigId);

    if (disabling) {
      if (!skipRemote) {
        this.assertWecomCredential();
        const accessToken = await this.getAccessToken();
        // 失败抛错不落库：防「以为停了实际还能扫」
        await this.wecomApiService.delJoinWay(accessToken, before.joinWayConfigId);
      }
    } else if (enabling) {
      this.assertWecomCredential();
      const accessToken = await this.getAccessToken();
      const created = await this.wecomApiService.addJoinWay(accessToken, {
        scene: 2,
        remark: nextRemark ?? undefined,
        autoCreateRoom: true,
        roomBaseName: nextRoomBaseName ?? undefined,
        roomBaseId: nextRoomBaseId,
        chatIdList: nextSeedIds,
        state: before.state,
      });
      if (!created?.config_id) throw new Error('企微 add_join_way 未返回 config_id');
      try {
        nextQrUrl = await this.fetchJoinWayQr(accessToken, created.config_id);
        nextConfigId = created.config_id;
      } catch (err: any) {
        try {
          await this.wecomApiService.delJoinWay(accessToken, created.config_id);
        } catch (delErr: any) {
          this.logger.warn(
            `启用回滚删除失败 config_id=${created.config_id}: ${delErr?.message ?? delErr}`,
          );
        }
        throw err;
      }
    } else if (
      wecomFieldsChanged &&
      before.status === 'ACTIVE' &&
      !skipRemote &&
      this.hasCredential()
    ) {
      const accessToken = await this.getAccessToken();
      // 全量覆盖：未传字段会被企微清空，必须把 state/room_base_* / chat_id_list 全部带上
      await this.wecomApiService.updateJoinWay(accessToken, {
        configId: before.joinWayConfigId,
        scene: 2,
        remark: nextRemark ?? undefined,
        autoCreateRoom: true,
        roomBaseName: nextRoomBaseName ?? undefined,
        roomBaseId: nextRoomBaseId,
        chatIdList: nextSeedIds,
        state: before.state,
      });
      nextQrUrl = await this.fetchJoinWayQr(accessToken, before.joinWayConfigId);
    }

    // 同步种子群行（仅当种子群有新增/移除时；未变则等下轮 sync 刷新人数）
    if (seedChanged || enabling) {
      const details =
        this.hasCredential() && nextStatus === 'ACTIVE'
          ? await this.fetchDetails(await this.getAccessToken(), nextSeedIds)
          : new Map<string, ParsedGroupChat>();
      await this.syncSeedChats(id, nextSeedIds, details);
    }

    return this.prisma.storeGroupCode.update({
      where: { id },
      data: {
        name: nextName,
        remark: nextRemark,
        roomBaseName: nextRoomBaseName,
        roomBaseId: nextRoomBaseId,
        seedChatIds: nextSeedIds,
        status: nextStatus,
        joinWayConfigId: nextConfigId,
        qrUrl: nextQrUrl,
        updatedById: adminId,
      },
      include: { chats: true, store: { select: { id: true, name: true } } },
    });
  }

  async setStatus(id: string, status: 'ACTIVE' | 'DISABLED', adminId?: string) {
    return this.updateWithWecom(id, { status }, adminId);
  }

  /** 删除配置：尽力删企微侧 join_way（已删/不存在不阻断本地删除）；已建好的群不受影响 */
  async remove(id: string) {
    const before = await this.prisma.storeGroupCode.findUnique({ where: { id } });
    if (!before) {
      throw new BusinessException({ message: '门店群码不存在', errorCode: 'GROUPCODE_NOT_FOUND' });
    }
    if (
      before.joinWayConfigId &&
      !this.isMockConfig(before.joinWayConfigId) &&
      this.hasCredential()
    ) {
      try {
        const accessToken = await this.getAccessToken();
        await this.wecomApiService.delJoinWay(accessToken, before.joinWayConfigId);
      } catch (err: any) {
        this.logger.warn(
          `删除门店群码时企微侧清理失败 config_id=${before.joinWayConfigId}: ${err?.message ?? err}`,
        );
      }
    }
    return this.prisma.storeGroupCode.delete({ where: { id } });
  }

  /**
   * 同步单个配置的门店客户群（手动/定时）：
   * 1. 种子群逐个 groupchat/get 刷新（取不到标记 DISMISSED）
   * 2. 按同一门店在职员工（群主）groupchat/list 拉群，群名命中 roomBaseName+序号启发式的归入本配置
   * 3. 之前归入但本轮未命中的自动群标记 DISMISSED（仅当发现流程权威执行时）
   *
   * 待真机验证：自动新建群的群主是否仍为门店员工、群名是否符合 roomBaseName+序号、能否被 groupchat/list 拉到。
   */
  async syncOne(id: string) {
    const before = await this.prisma.storeGroupCode.findUnique({ where: { id } });
    if (!before) {
      throw new BusinessException({ message: '门店群码不存在', errorCode: 'GROUPCODE_NOT_FOUND' });
    }
    this.assertWecomCredential();
    const accessToken = await this.getAccessToken();
    const seedIds = this.seedChatIdsOf(before);
    const existing = (await this.prisma.storeGroupChat.findMany({
      where: { storeGroupCodeId: id },
    })) as Array<{
      id: string;
      chatId: string;
      isSeed: boolean;
      status: string;
      memberCount: number;
      customerCount: number;
    }>;
    const existingByChatId = new Map(existing.map((c) => [c.chatId, c] as const));

    // 1. 种子群详情（失败 → DISMISSED）
    const seedDetails = await this.fetchDetails(accessToken, seedIds);
    for (const chatId of seedIds) {
      const p = seedDetails.get(chatId);
      const cur = existingByChatId.get(chatId);
      if (p) {
        if (cur) {
          await this.prisma.storeGroupChat.update({
            where: { id: cur.id },
            data: { isSeed: true, ...this.parsedToChatData(p) },
          });
        } else {
          await this.prisma.storeGroupChat.create({
            data: {
              storeGroupCodeId: id,
              chatId,
              isSeed: true,
              ...this.parsedToChatData(p),
            },
          });
        }
      } else if (cur) {
        await this.prisma.storeGroupChat.update({
          where: { id: cur.id },
          data: { isSeed: true, status: 'DISMISSED', syncedAt: new Date() },
        });
      } else {
        await this.prisma.storeGroupChat.create({
          data: {
            storeGroupCodeId: id,
            chatId,
            isSeed: true,
            status: 'DISMISSED',
            syncedAt: new Date(),
          },
        });
      }
    }

    // 2. 自动建群启发式发现（仅当有群名前缀 + 门店有绑定员工时执行）
    const staff = await this.loadStoreStaff(before.storeId);
    const discoveryRan = Boolean(before.roomBaseName) && staff.userids.length > 0;
    const discovered = new Map<string, ParsedGroupChat>();
    if (discoveryRan) {
      const seedSet = new Set(seedIds);
      const candidateIds = (await this.listOwnerChatIds(accessToken, staff.userids)).filter(
        (chatId) => !seedSet.has(chatId),
      );
      const candidateDetails = await this.fetchDetails(accessToken, candidateIds);
      for (const p of candidateDetails.values()) {
        if (isAutoRoomChatName(p.name, before.roomBaseName)) {
          discovered.set(p.chatId, p);
        }
      }
    }

    // 3. 归入/刷新发现的自动群；之前归入但本轮未命中的自动群标记 DISMISSED
    for (const p of discovered.values()) {
      const cur = existingByChatId.get(p.chatId);
      if (cur) {
        await this.prisma.storeGroupChat.update({
          where: { id: cur.id },
          data: { isSeed: false, ...this.parsedToChatData(p) },
        });
      } else {
        await this.prisma.storeGroupChat.create({
          data: {
            storeGroupCodeId: id,
            chatId: p.chatId,
            isSeed: false,
            ...this.parsedToChatData(p),
          },
        });
      }
    }
    if (discoveryRan) {
      const seedSet = new Set(seedIds);
      for (const row of existing) {
        if (row.isSeed || seedSet.has(row.chatId)) continue;
        if (!discovered.has(row.chatId) && row.status !== 'DISMISSED') {
          await this.prisma.storeGroupChat.update({
            where: { id: row.id },
            data: { status: 'DISMISSED', syncedAt: new Date() },
          });
        }
      }
    }

    const fresh = (await this.prisma.storeGroupChat.findMany({
      where: { storeGroupCodeId: id },
    })) as Array<{ status: string; memberCount: number; customerCount: number }>;
    const summary = summarizeGroupChats(fresh);
    return {
      synced: fresh.length,
      ...summary,
      dismissedCount: fresh.filter((c) => c.status === 'DISMISSED').length,
    };
  }

  /** 每日低峰（03:30）批量刷新所有启用中配置的群快照，失败只 log 不中断 */
  @Cron('30 3 * * *')
  async syncAll(): Promise<void> {
    if (!this.hasCredential()) {
      this.logger.warn('企微凭证未配置，跳过门店客户群定时同步');
      return;
    }
    const configs = await this.prisma.storeGroupCode.findMany({
      where: { status: 'ACTIVE' },
      select: { id: true, name: true },
    });
    for (const cfg of configs) {
      try {
        await this.syncOne(cfg.id);
      } catch (err: any) {
        this.logger.warn(
          `门店客户群定时同步失败 id=${cfg.id} (${cfg.name}): ${err?.message ?? err}`,
        );
      }
    }
  }
}

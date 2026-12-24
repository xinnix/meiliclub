import { Injectable, Logger } from '@nestjs/common';
import {
  type CreateAcquisitionLinkInput,
  type UpdateAcquisitionLinkInput,
  ACQUISITION_LINK_NAME_MAX_CHARS,
  ACQUISITION_PRIORITY_USERS_MAX,
  ACQUISITION_RANGE_DEPT_COVERAGE_MAX,
  ACQUISITION_RANGE_USERS_MAX,
} from '@meiliclub/shared';
import { BaseService } from '../../../common/base.service';
import { BusinessException } from '../../../core/exceptions';
import { PrismaService } from '../../../prisma/prisma.service';
import { SettingsService } from '../../settings/settings.service';
import { WecomApiService } from '../../wecom/services/wecom-api.service';

/** 归因短码前缀 + 随机段长度（ca_ + 6 位 base36 = 9 字节，兼容回调 State ≤64 字节限制） */
export const ACQUISITION_CHANNEL_PREFIX = 'ca_';
const CHANNEL_RANDOM_LEN = 6;
const BASE36 = '0123456789abcdefghijklmnopqrstuvwxyz';

/** 统计区间上限（企微仅可查最近 180 天，起止相差 ≤30 天） */
const STAT_LOOKBACK_DAYS = 180;
const STAT_MAX_RANGE_DAYS = 30;
const LIST_MAX_PAGES = 50;
const DAY_MS = 24 * 3600 * 1000;

/** 归因 url：在企微原始 url 后拼 ?customer_channel=<短码>（已有 ? 用 &） */
export function buildAttributedUrl(url: string, customerChannel: string): string {
  if (!url) return url;
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}customer_channel=${encodeURIComponent(customerChannel)}`;
}

/** 微信内跳转企微成员名片 scheme */
export function buildWecomProfileScheme(attributedUrl: string): string {
  return `weixin://biz/ww/profile/${encodeURIComponent(attributedUrl)}`;
}

function toStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is string => typeof v === 'string');
}

function toNumberArray(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
}

function uniq<T>(arr: T[]): T[] {
  return Array.from(new Set(arr));
}

/** YYYY-MM-DD 校验 + UTC+8 日边界秒级时间戳 */
export function parseUtc8DayRange(
  startDate: string,
  endDate: string,
  now = new Date(),
): { startTime: number; endTime: number; days: number } {
  const re = /^\d{4}-\d{2}-\d{2}$/;
  if (!re.test(startDate) || !re.test(endDate)) {
    throw new BusinessException({
      message: '日期格式须为 YYYY-MM-DD',
      errorCode: 'ACQUISITION_STAT_DATE_INVALID',
    });
  }
  const startMs = new Date(`${startDate}T00:00:00+08:00`).getTime();
  const endMs = new Date(`${endDate}T23:59:59+08:00`).getTime();
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) {
    throw new BusinessException({
      message: '结束日期不能早于开始日期',
      errorCode: 'ACQUISITION_STAT_DATE_INVALID',
    });
  }
  const dayMs = 86400 * 1000;
  const startDay = Math.floor(
    (new Date(`${startDate}T00:00:00+08:00`).getTime() + 8 * 3600 * 1000) / dayMs,
  );
  const endDay = Math.floor(
    (new Date(`${endDate}T00:00:00+08:00`).getTime() + 8 * 3600 * 1000) / dayMs,
  );
  const days = endDay - startDay + 1;
  if (days > STAT_MAX_RANGE_DAYS) {
    throw new BusinessException({
      message: `统计区间不能超过 ${STAT_MAX_RANGE_DAYS} 天（当前 ${days} 天）`,
      errorCode: 'ACQUISITION_STAT_RANGE_TOO_LONG',
    });
  }
  const nowUtc8Day = Math.floor((now.getTime() + 8 * 3600 * 1000) / dayMs);
  if (startDay < nowUtc8Day - STAT_LOOKBACK_DAYS) {
    throw new BusinessException({
      message: `仅可查询最近 ${STAT_LOOKBACK_DAYS} 天的统计`,
      errorCode: 'ACQUISITION_STAT_TOO_OLD',
    });
  }
  return {
    startTime: Math.floor(startMs / 1000),
    endTime: Math.floor(endMs / 1000),
    days,
  };
}

/** 归一化 expire_date（企微可能返回字符串日期或秒级时间戳） */
function normalizeExpireDate(raw: unknown): string {
  if (raw == null) return '';
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const ms = raw > 1e12 ? raw : raw * 1000;
    return new Date(ms + 8 * 3600 * 1000).toISOString().slice(0, 10);
  }
  const str = String(raw).trim();
  if (/^\d+$/.test(str)) {
    const n = Number(str);
    const ms = n > 1e12 ? n : n * 1000;
    return new Date(ms + 8 * 3600 * 1000).toISOString().slice(0, 10);
  }
  return str;
}

/**
 * 获客助手获客链接管理：
 * - 配置维度 = 活动/渠道（一条链接对应一个活动，不挂门店、不挂顾问）
 * - 本地存链接配置；客户明细/统计按需实时拉企微接口
 * - 归因：attributedUrl 拼 ?customer_channel=ca_xxxxxx，回调 state 命中写 Contact.utmSource
 */
@Injectable()
export class AcquisitionLinkService extends BaseService<'acquisitionLink'> {
  private readonly logger = new Logger(AcquisitionLinkService.name);

  constructor(
    prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly wecomApiService: WecomApiService,
  ) {
    super(prisma, 'acquisitionLink');
  }

  private hasCredential(): boolean {
    return Boolean(
      (this.settings.get('WX_WORK_CORP_ID') ?? '') && (this.settings.get('WX_WORK_SECRET') ?? ''),
    );
  }

  private assertWecomCredential(): void {
    if (!this.hasCredential()) {
      throw new BusinessException({
        message:
          '企业微信未配置：请在「平台参数 → 企业微信」配置 WX_WORK_CORP_ID 与 WX_WORK_SECRET',
        errorCode: 'ACQUISITION_WECOM_NOT_CONFIGURED',
      });
    }
  }

  private async getAccessToken(): Promise<string> {
    const corpId = this.settings.get('WX_WORK_CORP_ID') ?? '';
    const secret = this.settings.get('WX_WORK_SECRET') ?? '';
    return this.wecomApiService.getAccessToken(corpId, secret);
  }

  /** 生成唯一归因短码（ca_ + 6 位 base36，查重循环） */
  async generateCustomerChannel(): Promise<string> {
    for (let i = 0; i < 10; i++) {
      let rand = '';
      for (let j = 0; j < CHANNEL_RANDOM_LEN; j++) {
        rand += BASE36[Math.floor(Math.random() * BASE36.length)];
      }
      const customerChannel = `${ACQUISITION_CHANNEL_PREFIX}${rand}`;
      const exists = await this.prisma.acquisitionLink.findUnique({
        where: { customerChannel },
      });
      if (!exists) return customerChannel;
    }
    throw new BusinessException({
      message: '归因短码生成冲突，请重试',
      errorCode: 'ACQUISITION_CHANNEL_CONFLICT',
    });
  }

  /** 把 DB 行补上归因 url / scheme / 范围摘要 */
  mapRecord(record: any) {
    const rangeUserids = toStringArray(record.rangeUserids);
    const rangeDeptIds = toNumberArray(record.rangeDeptIds);
    const priorityUserids =
      record.priorityUserids == null ? null : toStringArray(record.priorityUserids);
    const attributedUrl = buildAttributedUrl(record.url, record.customerChannel);
    return {
      ...record,
      rangeUserids,
      rangeDeptIds,
      priorityUserids,
      attributedUrl,
      scheme: buildWecomProfileScheme(attributedUrl),
      rangeUserCount: rangeUserids.length,
      rangeDeptCount: rangeDeptIds.length,
      rangeSummary:
        rangeUserids.length || rangeDeptIds.length
          ? `成员 ${rangeUserids.length} 人 + 部门 ${rangeDeptIds.length} 个`
          : '未配置范围',
    };
  }

  /**
   * 范围与优先成员校验：
   * - range 不可同时为空；user_list ≤500；部门按 Employee.wecomDeptId 现有人数估算覆盖 ≤500
   * - range 总覆盖（成员 + 部门估算人数）≤500
   * - 成员 userid 须在 Employee 建档（尽量校验，错误里说明）
   * - priority_type=2 时 priorityUserids 必填且 ≤1000
   */
  async validateRange(input: {
    rangeUserids: string[];
    rangeDeptIds: number[];
    priorityType?: number | null;
    priorityUserids?: string[] | null;
  }): Promise<{ rangeUserids: string[]; rangeDeptIds: number[]; deptCoverage: number }> {
    const rangeUserids = uniq((input.rangeUserids ?? []).map((s) => s.trim()).filter(Boolean));
    const rangeDeptIds = uniq((input.rangeDeptIds ?? []).filter((n) => Number.isInteger(n)));

    if (rangeUserids.length === 0 && rangeDeptIds.length === 0) {
      throw new BusinessException({
        message: '接待范围不能为空：请至少选择 1 名成员或 1 个部门',
        errorCode: 'ACQUISITION_RANGE_EMPTY',
      });
    }
    if (rangeUserids.length > ACQUISITION_RANGE_USERS_MAX) {
      throw new BusinessException({
        message: `接待成员最多 ${ACQUISITION_RANGE_USERS_MAX} 人（当前 ${rangeUserids.length} 人）`,
        errorCode: 'ACQUISITION_RANGE_TOO_LARGE',
      });
    }
    if (rangeDeptIds.length > 0) {
      const depts = await this.prisma.wecomDepartment.findMany({
        where: { deptId: { in: rangeDeptIds } },
        select: { deptId: true },
      });
      const known = new Set(depts.map((d) => d.deptId));
      const unknown = rangeDeptIds.filter((id) => !known.has(id));
      if (unknown.length) {
        throw new BusinessException({
          message: `部门不存在或未同步：${unknown.join(', ')}（请先同步企微部门）`,
          errorCode: 'ACQUISITION_DEPT_NOT_FOUND',
        });
      }
    }
    const deptCoverage =
      rangeDeptIds.length > 0
        ? await this.prisma.employee.count({
            where: { isActive: true, wecomDeptId: { in: rangeDeptIds } },
          })
        : 0;
    if (deptCoverage > ACQUISITION_RANGE_DEPT_COVERAGE_MAX) {
      throw new BusinessException({
        message: `所选部门覆盖约 ${deptCoverage} 名在职员工（按 Employee.wecomDeptId 现有人数估算），超过企微 ${ACQUISITION_RANGE_DEPT_COVERAGE_MAX} 人上限`,
        errorCode: 'ACQUISITION_RANGE_TOO_LARGE',
      });
    }
    if (rangeUserids.length + deptCoverage > ACQUISITION_RANGE_DEPT_COVERAGE_MAX) {
      throw new BusinessException({
        message: `接待范围覆盖约 ${rangeUserids.length + deptCoverage} 人（成员 ${rangeUserids.length} + 部门估算 ${deptCoverage}），超过企微 ${ACQUISITION_RANGE_DEPT_COVERAGE_MAX} 人上限`,
        errorCode: 'ACQUISITION_RANGE_TOO_LARGE',
      });
    }
    if (rangeUserids.length > 0) {
      const employees = await this.prisma.employee.findMany({
        where: { wecomUserid: { in: rangeUserids } },
        select: { wecomUserid: true },
      });
      const known = new Set(employees.map((e) => e.wecomUserid));
      const missing = rangeUserids.filter((u) => !known.has(u));
      if (missing.length) {
        throw new BusinessException({
          message: `成员 userid 未在员工管理建档：${missing.join(', ')}（请从在职员工中选择或先同步企微通讯录）`,
          errorCode: 'ACQUISITION_USER_NOT_FOUND',
        });
      }
    }
    if (input.priorityType != null && input.priorityType !== 1 && input.priorityType !== 2) {
      throw new BusinessException({
        message: 'priority_type 仅支持 1（优先添加）或 2（按比例分配）',
        errorCode: 'ACQUISITION_PRIORITY_INVALID',
      });
    }
    const priorityUserids = uniq(
      (input.priorityUserids ?? []).map((s) => s.trim()).filter(Boolean),
    );
    if (input.priorityType === 2) {
      if (priorityUserids.length === 0) {
        throw new BusinessException({
          message: 'priority_type=2 时须至少指定 1 名优先成员',
          errorCode: 'ACQUISITION_PRIORITY_USERS_EMPTY',
        });
      }
      if (priorityUserids.length > ACQUISITION_PRIORITY_USERS_MAX) {
        throw new BusinessException({
          message: `优先成员最多 ${ACQUISITION_PRIORITY_USERS_MAX} 人（当前 ${priorityUserids.length} 人）`,
          errorCode: 'ACQUISITION_PRIORITY_USERS_TOO_LARGE',
        });
      }
    }
    return { rangeUserids, rangeDeptIds, deptCoverage };
  }

  /** 列表（dataProvider getMany 契约：items/total/page/pageSize/totalPages） */
  async listLinks(input: {
    page?: number;
    pageSize?: number;
    search?: string;
    status?: string;
    where?: Record<string, any>;
    orderBy?: any;
  }) {
    const page = input.page ?? 1;
    const pageSize = input.pageSize ?? 10;
    const where: any = input.where && typeof input.where === 'object' ? { ...input.where } : {};
    const whereSearch = typeof where.search === 'string' ? where.search : where.search?.contains;
    const search = input.search ?? whereSearch;
    delete where.search;
    if (search) {
      where.OR = [
        { linkName: { contains: search, mode: 'insensitive' } },
        { campaignName: { contains: search, mode: 'insensitive' } },
        { customerChannel: { contains: search, mode: 'insensitive' } },
      ];
    }
    const status = input.status ?? (typeof where.status === 'string' ? where.status : undefined);
    if (status) where.status = status;
    else delete where.status;
    // 剥离非 Prisma 过滤键（如 StandardListPage 传来的空过滤）
    for (const key of Object.keys(where)) {
      if (
        !['OR', 'status', 'customerChannel', 'linkId', 'linkName', 'campaignName'].includes(key)
      ) {
        delete where[key];
      }
    }

    const [items, total] = await Promise.all([
      this.prisma.acquisitionLink.findMany({
        where,
        skip: (page - 1) * pageSize,
        take: pageSize,
        orderBy: input.orderBy || [{ createdAt: 'desc' }],
      }),
      this.prisma.acquisitionLink.count({ where }),
    ]);
    return {
      items: items.map((r) => this.mapRecord(r)),
      total,
      page,
      pageSize,
      totalPages: Math.ceil(total / pageSize),
    };
  }

  async getOne(id: string) {
    const record = await this.prisma.acquisitionLink.findUnique({ where: { id } });
    return record ? this.mapRecord(record) : null;
  }

  /** 创建获客链接：校验 → create_link → 落库（失败不留脏行；落库失败尽力回删企微链接） */
  async createLink(input: CreateAcquisitionLinkInput, adminId?: string) {
    const linkName = input.linkName.trim();
    if (Array.from(linkName).length > ACQUISITION_LINK_NAME_MAX_CHARS) {
      throw new BusinessException({
        message: `链接名 ≤${ACQUISITION_LINK_NAME_MAX_CHARS} 个字符`,
        errorCode: 'ACQUISITION_LINK_NAME_TOO_LONG',
      });
    }
    const { rangeUserids, rangeDeptIds } = await this.validateRange({
      rangeUserids: input.rangeUserids ?? [],
      rangeDeptIds: input.rangeDeptIds ?? [],
      priorityType: input.priorityType,
      priorityUserids: input.priorityUserids,
    });
    const priorityType = input.priorityType ?? null;
    const priorityUserids =
      priorityType === 2
        ? uniq((input.priorityUserids ?? []).map((s) => s.trim()).filter(Boolean))
        : priorityType === 1
          ? (input.priorityUserids ?? []).length
            ? uniq((input.priorityUserids ?? []).map((s) => s.trim()).filter(Boolean))
            : null
          : null;

    this.assertWecomCredential();
    const customerChannel = await this.generateCustomerChannel();
    const accessToken = await this.getAccessToken();
    const created = await this.wecomApiService.createAcquisitionLink(accessToken, {
      linkName,
      range: { userList: rangeUserids, departmentList: rangeDeptIds },
      skipVerify: input.skipVerify ?? true,
      markSource: input.markSource ?? true,
      priorityOption: priorityType
        ? {
            priorityType,
            priorityUseridList: priorityUserids ?? undefined,
          }
        : undefined,
    });
    const link = created?.link;
    if (!link?.link_id || !link?.url) {
      throw new Error('企微 create_link 未返回 link_id / url');
    }

    try {
      return await this.prisma.acquisitionLink.create({
        data: {
          linkId: link.link_id,
          linkName: link.link_name || linkName,
          url: link.url,
          customerChannel,
          campaignName: input.campaignName?.trim() || link.link_name || linkName,
          skipVerify: input.skipVerify ?? true,
          markSource: input.markSource ?? true,
          rangeUserids,
          rangeDeptIds,
          priorityType,
          priorityUserids: priorityUserids ?? undefined,
          status: 'ACTIVE',
          createdById: adminId,
          updatedById: adminId,
        },
      });
    } catch (err) {
      try {
        await this.wecomApiService.deleteAcquisitionLink(accessToken, link.link_id);
      } catch (delErr: any) {
        this.logger.warn(
          `落库失败后回删企微获客链接失败 link_id=${link.link_id}: ${delErr?.message ?? delErr}`,
        );
      }
      throw err;
    }
  }

  /** 更新获客链接：range/priority_option 覆盖式传当前完整值；成功后刷新本地与 url */
  async updateLink(id: string, input: UpdateAcquisitionLinkInput, adminId?: string) {
    const before = await this.prisma.acquisitionLink.findUnique({ where: { id } });
    if (!before) {
      throw new BusinessException({
        message: '获客链接不存在',
        errorCode: 'ACQUISITION_LINK_NOT_FOUND',
      });
    }
    if (before.status === 'DELETED') {
      throw new BusinessException({
        message: '获客链接已删除/失效，不能编辑',
        errorCode: 'ACQUISITION_LINK_DELETED',
      });
    }

    const beforeUsers = toStringArray(before.rangeUserids);
    const beforeDepts = toNumberArray(before.rangeDeptIds);
    const nextLinkName = input.linkName?.trim() ?? before.linkName;
    if (Array.from(nextLinkName).length > ACQUISITION_LINK_NAME_MAX_CHARS) {
      throw new BusinessException({
        message: `链接名 ≤${ACQUISITION_LINK_NAME_MAX_CHARS} 个字符`,
        errorCode: 'ACQUISITION_LINK_NAME_TOO_LONG',
      });
    }
    const nextCampaignName =
      input.campaignName !== undefined ? input.campaignName.trim() || null : before.campaignName;
    const nextUsers = input.rangeUserids ?? beforeUsers;
    const nextDepts = input.rangeDeptIds ?? beforeDepts;
    const nextSkipVerify = input.skipVerify ?? before.skipVerify;
    const nextMarkSource = input.markSource ?? before.markSource;
    const nextPriorityType =
      input.priorityType !== undefined ? input.priorityType : before.priorityType;
    const nextPriorityUserids =
      input.priorityUserids !== undefined
        ? input.priorityUserids
        : before.priorityUserids == null
          ? null
          : toStringArray(before.priorityUserids);

    const { rangeUserids, rangeDeptIds } = await this.validateRange({
      rangeUserids: nextUsers,
      rangeDeptIds: nextDepts,
      priorityType: nextPriorityType,
      priorityUserids: nextPriorityUserids,
    });
    const normalizedPriority =
      nextPriorityType === 1 || nextPriorityType === 2
        ? uniq((nextPriorityUserids ?? []).map((s) => s.trim()).filter(Boolean))
        : null;

    const wecomChanged =
      nextLinkName !== before.linkName ||
      JSON.stringify(rangeUserids) !== JSON.stringify(beforeUsers) ||
      JSON.stringify(rangeDeptIds) !== JSON.stringify(beforeDepts) ||
      nextSkipVerify !== before.skipVerify ||
      nextMarkSource !== before.markSource ||
      nextPriorityType !== before.priorityType ||
      JSON.stringify(normalizedPriority) !==
        JSON.stringify(
          before.priorityUserids == null ? null : toStringArray(before.priorityUserids),
        );

    let freshLinkName = nextLinkName;
    let freshUrl = before.url;
    if (wecomChanged) {
      this.assertWecomCredential();
      const accessToken = await this.getAccessToken();
      await this.wecomApiService.updateAcquisitionLink(accessToken, {
        linkId: before.linkId,
        linkName: nextLinkName,
        range: { userList: rangeUserids, departmentList: rangeDeptIds },
        skipVerify: nextSkipVerify,
        markSource: nextMarkSource,
        priorityOption:
          nextPriorityType === 1 || nextPriorityType === 2
            ? {
                priorityType: nextPriorityType,
                priorityUseridList: nextPriorityType === 2 ? (normalizedPriority ?? []) : undefined,
              }
            : undefined,
      });
      try {
        const detail = await this.wecomApiService.getAcquisitionLink(accessToken, before.linkId);
        if (detail?.link?.url) freshUrl = detail.link.url;
        if (detail?.link?.link_name) freshLinkName = detail.link.link_name;
      } catch (err: any) {
        this.logger.warn(
          `更新获客链接后刷新详情失败 link_id=${before.linkId}: ${err?.message ?? err}`,
        );
      }
    }

    return this.prisma.acquisitionLink.update({
      where: { id },
      data: {
        linkName: freshLinkName,
        url: freshUrl,
        campaignName: nextCampaignName,
        rangeUserids,
        rangeDeptIds,
        skipVerify: nextSkipVerify,
        markSource: nextMarkSource,
        priorityType: nextPriorityType ?? null,
        priorityUserids: normalizedPriority ?? null,
        updatedById: adminId,
      },
    });
  }

  /**
   * 删除获客链接：尽力删企微侧（已删/404 不阻断），本地标 DELETED 保留行。
   * 注意：API 删除不会触发企微 delete_link 回调。
   */
  async removeLink(id: string, adminId?: string) {
    const before = await this.prisma.acquisitionLink.findUnique({ where: { id } });
    if (!before) {
      throw new BusinessException({
        message: '获客链接不存在',
        errorCode: 'ACQUISITION_LINK_NOT_FOUND',
      });
    }
    if (before.status === 'DELETED') {
      return before;
    }
    if (this.hasCredential()) {
      try {
        const accessToken = await this.getAccessToken();
        await this.wecomApiService.deleteAcquisitionLink(accessToken, before.linkId);
      } catch (err: any) {
        // 企微侧已删除/不存在（含 errcode 40007/404 等）不阻断本地标记删除
        this.logger.warn(
          `删除获客链接时企微侧返回异常（已删不阻断）link_id=${before.linkId}: ${err?.message ?? err}`,
        );
      }
    }
    return this.prisma.acquisitionLink.update({
      where: { id },
      data: { status: 'DELETED', statusReason: 'API_DELETE', updatedById: adminId },
    });
  }

  /** 客户明细（只读）：实时拉企微客户列表，补员工姓名与 Contact 映射 */
  async customers(input: { id: string; cursor?: string; limit?: number }) {
    const link = await this.prisma.acquisitionLink.findUnique({ where: { id: input.id } });
    if (!link) {
      throw new BusinessException({
        message: '获客链接不存在',
        errorCode: 'ACQUISITION_LINK_NOT_FOUND',
      });
    }
    this.assertWecomCredential();
    const accessToken = await this.getAccessToken();
    const limit = Math.min(Math.max(input.limit ?? 100, 1), 1000);
    const res = await this.wecomApiService.getAcquisitionCustomers(accessToken, {
      linkId: link.linkId,
      limit,
      cursor: input.cursor,
    });
    const rawList = res?.customer_list ?? [];
    const userids = uniq(rawList.map((c) => c.userid).filter((v): v is string => Boolean(v)));
    const externalIds = uniq(
      rawList.map((c) => c.external_userid).filter((v): v is string => Boolean(v)),
    );
    const [employees, contacts] = await Promise.all([
      userids.length
        ? this.prisma.employee.findMany({
            where: { wecomUserid: { in: userids } },
            select: { name: true, wecomUserid: true },
          })
        : Promise.resolve([]),
      externalIds.length
        ? this.prisma.contact.findMany({
            where: { externalUserId: { in: externalIds } },
            select: { id: true, externalUserId: true, nickname: true, utmSource: true },
          })
        : Promise.resolve([]),
    ]);
    const nameByUserid = new Map(employees.map((e) => [e.wecomUserid, e.name]));
    const contactByExt = new Map(
      contacts.filter((c) => c.externalUserId).map((c) => [c.externalUserId as string, c] as const),
    );

    return {
      linkId: link.linkId,
      list: rawList.map((c) => {
        const contact = contactByExt.get(c.external_userid);
        return {
          externalUserid: c.external_userid,
          userid: c.userid || null,
          useridName: c.userid ? (nameByUserid.get(c.userid) ?? null) : null,
          chatStatus: c.chat_status ?? null,
          state: c.state ?? null,
          contactExists: Boolean(contact),
          contactId: contact?.id ?? null,
          contactNickname: contact?.nickname ?? null,
        };
      }),
      nextCursor: res?.next_cursor || null,
    };
  }

  /** 统计（按天，UTC+8 日粒度闭区间秒级时间戳；校验 ≤30 天且近 180 天） */
  async statistic(input: { id: string; startDate: string; endDate: string }) {
    const link = await this.prisma.acquisitionLink.findUnique({ where: { id: input.id } });
    if (!link) {
      throw new BusinessException({
        message: '获客链接不存在',
        errorCode: 'ACQUISITION_LINK_NOT_FOUND',
      });
    }
    const { startTime, endTime } = parseUtc8DayRange(input.startDate, input.endDate);
    this.assertWecomCredential();
    const accessToken = await this.getAccessToken();
    const res = await this.wecomApiService.getAcquisitionStatistic(accessToken, {
      linkId: link.linkId,
      startTime,
      endTime,
    });
    return {
      linkId: link.linkId,
      startDate: input.startDate,
      endDate: input.endDate,
      startTime,
      endTime,
      clickLinkCustomerCnt: res?.click_link_customer_cnt ?? 0,
      newCustomerCnt: res?.new_customer_cnt ?? 0,
    };
  }

  /** 获客助手额度（页面顶部额度卡） */
  async quota() {
    this.assertWecomCredential();
    const accessToken = await this.getAccessToken();
    const res = await this.wecomApiService.getAcquisitionQuota(accessToken);
    const quotaList = Array.isArray(res?.quota_list)
      ? res.quota_list.map((q: any) => ({
          expireDate: normalizeExpireDate(q?.expire_date),
          balance: Number(q?.balance ?? 0),
        }))
      : [];
    return {
      total: Number(res?.total ?? 0),
      balance: Number(res?.balance ?? 0),
      quotaList,
    };
  }

  /**
   * 从企微同步对账：list_link + 逐条 get，更新本地已有链接；本地有效但企微列表已无 → 标 DELETED。
   * 只更新本地已有链接，不自动创建未知远端链接（避免生成无归因短码的脏行）。
   */
  async syncList() {
    this.assertWecomCredential();
    const accessToken = await this.getAccessToken();
    const remoteIds = new Set<string>();
    let cursor: string | undefined;
    for (let page = 0; page < LIST_MAX_PAGES; page++) {
      const res = await this.wecomApiService.listAcquisitionLinks(accessToken, {
        limit: 100,
        cursor,
      });
      for (const id of res?.link_id_list ?? []) remoteIds.add(id);
      cursor = res?.next_cursor || undefined;
      if (!cursor) break;
    }

    const localLinks = await this.prisma.acquisitionLink.findMany();
    const localByLinkId = new Map(localLinks.map((l) => [l.linkId, l] as const));
    let updated = 0;
    let failed = 0;
    let untrackedRemote = 0;

    for (const linkId of remoteIds) {
      const local = localByLinkId.get(linkId);
      if (!local) {
        untrackedRemote++;
        continue;
      }
      try {
        const detail = await this.wecomApiService.getAcquisitionLink(accessToken, linkId);
        const link = detail?.link ?? {};
        const range = detail?.range ?? {};
        const priority = detail?.priority_option ?? null;
        await this.prisma.acquisitionLink.update({
          where: { id: local.id },
          data: {
            linkName: link.link_name || local.linkName,
            url: link.url || local.url,
            skipVerify:
              link.skip_verify !== undefined ? Boolean(link.skip_verify) : local.skipVerify,
            markSource:
              link.mark_source !== undefined ? Boolean(link.mark_source) : local.markSource,
            rangeUserids: toStringArray(range.user_list),
            rangeDeptIds: toNumberArray(range.department_list),
            priorityType: priority?.priority_type ?? null,
            priorityUserids:
              priority?.priority_userid_list != null
                ? toStringArray(priority.priority_userid_list)
                : null,
            status: 'ACTIVE',
            statusReason: null,
          },
        });
        updated++;
      } catch (err: any) {
        failed++;
        this.logger.warn(`同步获客链接详情失败 link_id=${linkId}: ${err?.message ?? err}`);
      }
    }

    let markedDeleted = 0;
    for (const local of localLinks) {
      if (local.status === 'ACTIVE' && !remoteIds.has(local.linkId)) {
        await this.prisma.acquisitionLink.update({
          where: { id: local.id },
          data: { status: 'DELETED', statusReason: 'SYNC_MISSING' },
        });
        markedDeleted++;
      }
    }

    return { remoteCount: remoteIds.size, updated, failed, markedDeleted, untrackedRemote };
  }

  /** 按回调 LinkId 标本地记录 DELETED（link_unavailable / delete_link） */
  async markDeletedByLinkId(linkId: string, reason: string) {
    const link = await this.prisma.acquisitionLink.findUnique({ where: { linkId } });
    if (!link) return null;
    if (link.status === 'DELETED') return link;
    return this.prisma.acquisitionLink.update({
      where: { id: link.id },
      data: { status: 'DELETED', statusReason: reason },
    });
  }
}

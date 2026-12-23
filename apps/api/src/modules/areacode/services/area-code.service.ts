import { Injectable, Logger } from '@nestjs/common';
import QRCode from 'qrcode';
import { BaseService } from '../../../common/base.service';
import { BusinessException } from '../../../core/exceptions';
import { PrismaService } from '../../../prisma/prisma.service';
import { SettingsService } from '../../settings/settings.service';
import { CreateAreaCodeInput, UpdateAreaCodeInput } from '@meiliclub/shared';

/** code 前缀 + 随机段长度（ac_ + 8 位 base36；本地码无企微 ≤30 字节约束，取长些降碰撞） */
const CODE_PREFIX = 'ac_';
const CODE_RANDOM_LEN = 8;
const BASE36 = '0123456789abcdefghijklmnopqrstuvwxyz';
const EARTH_RADIUS_KM = 6371;

/** 落地页基地址最终兜底（平台参数/env 均未配置时；仅本地开发应见到它） */
const SCAN_BASE_URL_FALLBACK = 'http://localhost:3030';

export type AreaCodeKind = 'REGION' | 'LEGACY_GLOBAL';

/** 公开响应的门店形状（含绑定的活码；区域码门店可无坐标） */
export interface AreaCodeStoreCandidate {
  id: string;
  name: string;
  address: string | null;
  phone: string | null;
  latitude: number | null;
  longitude: number | null;
  distanceKm: number | null;
  liveCode: { id: string; name: string; qrUrl: string | null } | null;
}

/** haversine 球面距离（km）。门店量级小，全量内存计算即可，不引入 PostGIS/geo 库 */
export function haversineDistanceKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLon = (lon2 - lon1) * rad;
  const a =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
  return EARTH_RADIUS_KM * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * 区域码管理：本地生成的物料二维码（非企微码）。
 * - 区域码（含门店成员）：扫码进区域落地页，在所含门店中定位推荐/手动选店
 * - 默认全局码（系统保留一张，无门店成员）：全国范围就近匹配，不可删除，可改名/启停
 */
@Injectable()
export class AreaCodeService extends BaseService<'areaCode'> {
  private readonly logger = new Logger(AreaCodeService.name);

  constructor(
    prisma: PrismaService,
    private readonly settings: SettingsService,
  ) {
    super(prisma, 'areaCode');
  }

  /** 生成唯一区域码 code（ac_ + 8 位 base36，查重循环） */
  async generateCode(): Promise<string> {
    for (let i = 0; i < 10; i++) {
      let rand = '';
      for (let j = 0; j < CODE_RANDOM_LEN; j++) {
        rand += BASE36[Math.floor(Math.random() * BASE36.length)];
      }
      const code = `${CODE_PREFIX}${rand}`;
      const exists = await this.prisma.areaCode.findUnique({ where: { code } });
      if (!exists) return code;
    }
    throw new BusinessException({
      message: '区域码生成冲突，请重试',
      errorCode: 'AREACODE_CODE_CONFLICT',
    });
  }

  /** 校验所含门店：须存在、营业中、未软删、绑定启用中的活码 */
  private async validateStoreIds(storeIds: string[]): Promise<string[]> {
    const unique = [...new Set(storeIds)];
    if (unique.length === 0) {
      throw new BusinessException({
        message: '请至少选择一家门店',
        errorCode: 'AREACODE_STORES_REQUIRED',
      });
    }
    const rows = await this.prisma.store.findMany({
      where: {
        id: { in: unique },
        deletedAt: null,
        status: 'ACTIVE',
        liveCodeId: { not: null },
        liveCode: { status: 'ACTIVE' },
      },
      select: { id: true },
    });
    if (rows.length !== unique.length) {
      throw new BusinessException({
        message: '只能选择营业中且已绑定启用中活码的门店，请重新选择',
        errorCode: 'AREACODE_STORE_INVALID',
      });
    }
    return unique;
  }

  private async replaceMembers(tx: any, areaCodeId: string, storeIds: string[]): Promise<void> {
    await tx.areaCodeStore.deleteMany({ where: { areaCodeId } });
    if (storeIds.length > 0) {
      await tx.areaCodeStore.createMany({
        data: storeIds.map((storeId) => ({ areaCodeId, storeId })),
        skipDuplicates: true,
      });
    }
  }

  async createAreaCode(data: CreateAreaCodeInput, adminId?: string) {
    const storeIds = await this.validateStoreIds(data.storeIds);
    const code = await this.generateCode();
    const createData = {
      name: data.name,
      code,
      createdById: adminId,
      updatedById: adminId,
    };
    return this.prisma.$transaction(async (tx: any) => {
      const created = await tx.areaCode.create({ data: createData });
      await this.replaceMembers(tx, created.id, storeIds);
      return created;
    });
  }

  async updateAreaCode(id: string, data: UpdateAreaCodeInput, adminId?: string) {
    const existing = await this.getOneOrThrowLocal(id);
    const updateData: any = { updatedById: adminId };
    if (data.name !== undefined) updateData.name = data.name;
    if (data.status !== undefined) updateData.status = data.status;
    if (data.storeIds === undefined) {
      return this.model.update({ where: { id }, data: updateData });
    }

    // 默认全局码（无门店成员）不可被改为区域码，仅允许改名/启停
    const memberIds = await this.listMemberStoreIds(existing.id);
    if (memberIds.length === 0) {
      throw new BusinessException({
        message: '默认全局码仅支持改名与启停，不能配置所含门店',
        errorCode: 'AREACODE_DEFAULT_GLOBAL_LOCKED',
      });
    }
    const storeIds = await this.validateStoreIds(data.storeIds);
    return this.prisma.$transaction(async (tx: any) => {
      const updated = await tx.areaCode.update({ where: { id }, data: updateData });
      await this.replaceMembers(tx, id, storeIds);
      return updated;
    });
  }

  async setStatus(id: string, status: 'ACTIVE' | 'DISABLED', adminId?: string) {
    await this.getOneOrThrowLocal(id);
    return this.model.update({ where: { id }, data: { status, updatedById: adminId } });
  }

  /** 区域码由成员关系定义；默认全局码（无成员）为系统保留码，禁止删除 */
  private async assertNotDefaultGlobal(id: string): Promise<void> {
    await this.getOneOrThrowLocal(id);
    const memberIds = await this.listMemberStoreIds(id);
    if (memberIds.length === 0) {
      throw new BusinessException({
        message: '默认全局码为系统保留码，不可删除',
        errorCode: 'AREACODE_DEFAULT_GLOBAL_PROTECTED',
      });
    }
  }

  /** 区域码无外部依赖（区别于活码的企微侧配置），直接删；scans/成员关系级联清理 */
  async removeAreaCode(id: string) {
    await this.assertNotDefaultGlobal(id);
    return this.model.delete({ where: { id } });
  }

  /** 批量删除：任一目标是默认全局码即整批拒绝 */
  async removeMany(ids: string[]) {
    const globals = await this.prisma.areaCode.findMany({
      where: { id: { in: ids }, memberStores: { none: {} } },
      select: { id: true },
    });
    if (globals.length > 0) {
      throw new BusinessException({
        message: '默认全局码为系统保留码，不可删除',
        errorCode: 'AREACODE_DEFAULT_GLOBAL_PROTECTED',
      });
    }
    return super.removeMany(ids);
  }

  /** 落地页 URL：PUBLIC_SCAN_BASE_URL（平台参数 → env → 派生自 PUBLIC_API_URL）+ /scan/a/<code>，热生效 */
  landingUrlFor(code: string): string {
    const base = this.settings.get('PUBLIC_SCAN_BASE_URL') || SCAN_BASE_URL_FALLBACK;
    if (/localhost|127\.0\.0\.1/.test(base)) {
      this.logger.warn(
        'PUBLIC_SCAN_BASE_URL 未配置，落地页二维码将指向 localhost——生产环境请在平台参数「基础」组配置',
      );
    }
    return `${base.replace(/\/+$/, '')}/scan/a/${code}`;
  }

  /** 二维码 PNG dataURL（即生成即下载不落库，对齐 material.generateQr 先例） */
  async getQr(code: string): Promise<{ landingUrl: string; dataUrl: string }> {
    const areaCode = await this.prisma.areaCode.findUnique({ where: { code } });
    if (!areaCode) {
      throw new BusinessException({ message: '区域码不存在', errorCode: 'AREACODE_NOT_FOUND' });
    }
    const landingUrl = this.landingUrlFor(code);
    const dataUrl = await QRCode.toDataURL(landingUrl, { width: 512, margin: 2 });
    return { landingUrl, dataUrl };
  }

  /** 区域码成员门店 id 列表（无成员 = 默认全局码） */
  private async listMemberStoreIds(areaCodeId: string): Promise<string[]> {
    const rows = await this.prisma.areaCodeStore.findMany({
      where: { areaCodeId },
      select: { storeId: true },
    });
    return rows.map((r: any) => r.storeId).filter(Boolean);
  }

  /** 参与匹配的门店候选：营业中、未软删、绑定了启用中的活码；legacy 全局匹配额外要求坐标 */
  private async listCandidates(opts?: {
    storeIds?: string[];
    requireCoords?: boolean;
  }): Promise<AreaCodeStoreCandidate[]> {
    const requireCoords = opts?.requireCoords ?? true;
    const where: any = {
      deletedAt: null,
      status: 'ACTIVE',
      liveCodeId: { not: null },
      liveCode: { status: 'ACTIVE' },
    };
    if (requireCoords) {
      where.latitude = { not: null };
      where.longitude = { not: null };
    }
    if (opts?.storeIds !== undefined) {
      where.id = { in: opts.storeIds };
    }
    const stores = await this.prisma.store.findMany({
      where,
      include: {
        liveCode: { select: { id: true, name: true, qrUrl: true, status: true } },
      },
      orderBy: [{ sort: 'asc' }, { createdAt: 'desc' }],
    });
    return stores.map((s) => ({
      id: s.id,
      name: s.name,
      address: s.address,
      phone: s.phone,
      latitude: s.latitude,
      longitude: s.longitude,
      distanceKm: null,
      liveCode: s.liveCode
        ? { id: s.liveCode.id, name: s.liveCode.name, qrUrl: s.liveCode.qrUrl }
        : null,
    }));
  }

  /** 距离排序（有坐标时），返回带 distanceKm 的候选列表 */
  private async sortedCandidates(
    latitude?: number,
    longitude?: number,
    opts?: { storeIds?: string[]; requireCoords?: boolean },
  ): Promise<AreaCodeStoreCandidate[]> {
    const candidates = await this.listCandidates(opts);
    if (latitude === undefined || longitude === undefined) return candidates;
    return candidates
      .map((c) => ({
        ...c,
        distanceKm:
          c.latitude !== null && c.longitude !== null
            ? haversineDistanceKm(latitude, longitude, c.latitude, c.longitude)
            : null,
      }))
      .sort((a, b) => (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity));
  }

  /** 依据区域码查询类型：有门店成员 = REGION；无成员 = 默认全局码 LEGACY_GLOBAL */
  private async resolveScope(areaCode: { id: string }): Promise<{
    kind: AreaCodeKind;
    storeIds: string[];
  }> {
    const storeIds = await this.listMemberStoreIds(areaCode.id);
    return { kind: storeIds.length > 0 ? 'REGION' : 'LEGACY_GLOBAL', storeIds };
  }

  /**
   * 解析扫码门店：
   * - 区域码（有门店成员）：返回区域门店候选（按距离排序）+ 最近推荐；传 storeId 时返回所选门店
   * - 默认全局码（无成员）：全国范围就近匹配
   */
  async resolveNearest(
    code: string,
    opts: { latitude?: number; longitude?: number; storeId?: string } = {},
  ): Promise<{
    areaCode: { id: string; name: string; code: string; kind: AreaCodeKind };
    kind: AreaCodeKind;
    store: AreaCodeStoreCandidate | null;
    stores?: AreaCodeStoreCandidate[];
    recommendedStoreId?: string | null;
    matchSource: 'GEO' | 'REGION' | null;
  }> {
    const areaCode = await this.prisma.areaCode.findUnique({ where: { code } });
    if (!areaCode || areaCode.status !== 'ACTIVE') {
      throw new BusinessException({
        message: '区域码不存在或已停用',
        errorCode: 'AREACODE_NOT_FOUND',
      });
    }
    const base = { id: areaCode.id, name: areaCode.name, code: areaCode.code };
    const scope = await this.resolveScope(areaCode);

    // 区域码：只在该区域所含门店内匹配，扫码先到区域落地页
    if (scope.kind === 'REGION') {
      const candidates = await this.sortedCandidates(opts.latitude, opts.longitude, {
        storeIds: scope.storeIds,
        requireCoords: false,
      });
      const store = opts.storeId ? (candidates.find((c) => c.id === opts.storeId) ?? null) : null;
      const recommendedStoreId =
        opts.latitude !== undefined &&
        opts.longitude !== undefined &&
        candidates.length > 0 &&
        candidates[0].distanceKm !== null
          ? candidates[0].id
          : null;
      return {
        areaCode: { ...base, kind: 'REGION' },
        kind: 'REGION',
        store,
        stores: candidates,
        recommendedStoreId,
        matchSource: store ? 'REGION' : null,
      };
    }

    // 默认全局码：全国范围就近匹配
    const candidates = await this.sortedCandidates(opts.latitude, opts.longitude, {
      requireCoords: true,
    });
    let store: AreaCodeStoreCandidate | null = null;
    if (opts.storeId) {
      store = candidates.find((c) => c.id === opts.storeId) ?? null;
    } else if (
      opts.latitude !== undefined &&
      opts.longitude !== undefined &&
      candidates.length > 0
    ) {
      store = candidates[0];
    }
    return {
      areaCode: { ...base, kind: 'LEGACY_GLOBAL' },
      kind: 'LEGACY_GLOBAL',
      store,
      matchSource: store ? 'GEO' : null,
    };
  }

  /** 手动选店列表（区域码限成员门店；默认全局码沿用全量候选；有坐标带距离排序） */
  async listStores(
    code: string,
    opts: { latitude?: number; longitude?: number } = {},
  ): Promise<{
    areaCode: { id: string; name: string; code: string; kind: AreaCodeKind };
    kind: AreaCodeKind;
    stores: AreaCodeStoreCandidate[];
  }> {
    const areaCode = await this.prisma.areaCode.findUnique({ where: { code } });
    if (!areaCode || areaCode.status !== 'ACTIVE') {
      throw new BusinessException({
        message: '区域码不存在或已停用',
        errorCode: 'AREACODE_NOT_FOUND',
      });
    }
    const { kind, storeIds } = await this.resolveScope(areaCode);
    const base = { id: areaCode.id, name: areaCode.name, code: areaCode.code, kind };
    if (kind === 'REGION') {
      return {
        areaCode: base,
        kind,
        stores: await this.sortedCandidates(opts.latitude, opts.longitude, {
          storeIds,
          requireCoords: false,
        }),
      };
    }
    return {
      areaCode: base,
      kind,
      stores: await this.sortedCandidates(opts.latitude, opts.longitude, { requireCoords: true }),
    };
  }

  /** 扫码日志：每次 resolve 落一条（GEO 定位匹配 / MANUAL 手动选店 / REGION 区域落地页 / FIXED 历史固定码） */
  async recordScan(entry: {
    areaCodeId: string;
    matchedStoreId?: string | null;
    latitude?: number | null;
    longitude?: number | null;
    distanceKm?: number | null;
    source: 'GEO' | 'MANUAL' | 'FIXED' | 'REGION';
    userAgent?: string | null;
  }) {
    try {
      await this.prisma.areaCodeScan.create({
        data: {
          areaCodeId: entry.areaCodeId,
          matchedStoreId: entry.matchedStoreId ?? null,
          latitude: entry.latitude ?? null,
          longitude: entry.longitude ?? null,
          distanceKm: entry.distanceKm ?? null,
          source: entry.source,
          userAgent: entry.userAgent ?? null,
        },
      });
    } catch (err: any) {
      // 埋点失败不阻塞扫码主链路
      this.logger.warn(`区域码扫码日志落库失败 areaCodeId=${entry.areaCodeId}: ${err.message}`);
    }
  }

  private async getOneOrThrowLocal(id: string) {
    const record = await this.model.findUnique({ where: { id } });
    if (!record) {
      throw new BusinessException({ message: '区域码不存在', errorCode: 'AREACODE_NOT_FOUND' });
    }
    return record;
  }
}

import { Injectable, Logger } from '@nestjs/common';
import QRCode from 'qrcode';
import { BaseService } from '../../../common/base.service';
import { BusinessException } from '../../../core/exceptions';
import { PrismaService } from '../../../prisma/prisma.service';
import { CreateAreaCodeInput, UpdateAreaCodeInput } from '@meiliclub/shared';

/** code 前缀 + 随机段长度（ac_ + 8 位 base36；本地码无企微 ≤30 字节约束，取长些降碰撞） */
const CODE_PREFIX = 'ac_';
const CODE_RANDOM_LEN = 8;
const BASE36 = '0123456789abcdefghijklmnopqrstuvwxyz';
const EARTH_RADIUS_KM = 6371;

/** 区域码落地页托管基地址（API 公网域名；容器/测试环境在 env 配置，默认本地 3030） */
const SCAN_BASE_URL = process.env.PUBLIC_SCAN_BASE_URL || 'http://localhost:3030';

/** 公开响应的门店形状（含绑定的活码） */
export interface AreaCodeStoreCandidate {
  id: string;
  name: string;
  address: string | null;
  phone: string | null;
  latitude: number;
  longitude: number;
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
 * 扫码 → API 托管的 H5 落地页（/scan/a/<code>）→ 定位就近匹配「绑定了活码」的门店
 * → 展示门店活码（长按识别走活码自身 state 归因，天然区分门店来源）。
 */
@Injectable()
export class AreaCodeService extends BaseService<'areaCode'> {
  private readonly logger = new Logger(AreaCodeService.name);

  constructor(prisma: PrismaService) {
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

  async createAreaCode(data: CreateAreaCodeInput, adminId?: string) {
    return this.model.create({
      data: {
        ...data,
        code: await this.generateCode(),
        createdById: adminId,
        updatedById: adminId,
      },
    });
  }

  async updateAreaCode(id: string, data: UpdateAreaCodeInput, adminId?: string) {
    await this.getOneOrThrowLocal(id);
    return this.model.update({ where: { id }, data: { ...data, updatedById: adminId } });
  }

  async setStatus(id: string, status: 'ACTIVE' | 'DISABLED', adminId?: string) {
    await this.getOneOrThrowLocal(id);
    return this.model.update({ where: { id }, data: { status, updatedById: adminId } });
  }

  /** 区域码无外部依赖（区别于活码的企微侧配置），直接删；scans 级联清理 */
  async removeAreaCode(id: string) {
    await this.getOneOrThrowLocal(id);
    return this.model.delete({ where: { id } });
  }

  /** 落地页 URL：PUBLIC_SCAN_BASE_URL + /scan/a/<code> */
  landingUrlFor(code: string): string {
    return `${SCAN_BASE_URL.replace(/\/+$/, '')}/scan/a/${code}`;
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

  /** 参与匹配的门店候选：营业中、未软删、有坐标且绑定了启用中的活码（全量取出，千级内存 haversine 无压力） */
  private async listCandidates(): Promise<AreaCodeStoreCandidate[]> {
    const stores = await this.prisma.store.findMany({
      where: {
        deletedAt: null,
        status: 'ACTIVE',
        latitude: { not: null },
        longitude: { not: null },
        liveCodeId: { not: null },
        liveCode: { status: 'ACTIVE' },
      },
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
      latitude: s.latitude!,
      longitude: s.longitude!,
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
  ): Promise<AreaCodeStoreCandidate[]> {
    const candidates = await this.listCandidates();
    if (latitude === undefined || longitude === undefined) return candidates;
    return candidates
      .map((c) => ({
        ...c,
        distanceKm: haversineDistanceKm(latitude, longitude, c.latitude, c.longitude),
      }))
      .sort((a, b) => (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity));
  }

  /**
   * 就近匹配：storeId 指定（手动选店）优先，否则按坐标取最近；无坐标/无候选返回 null
   * @returns store 展示形状（门店卡片 + 活码 qrUrl）
   */
  async resolveNearest(
    code: string,
    opts: { latitude?: number; longitude?: number; storeId?: string } = {},
  ): Promise<{
    areaCode: { id: string; name: string; code: string };
    store: AreaCodeStoreCandidate | null;
  }> {
    const areaCode = await this.prisma.areaCode.findUnique({ where: { code } });
    if (!areaCode || areaCode.status !== 'ACTIVE') {
      throw new BusinessException({
        message: '区域码不存在或已停用',
        errorCode: 'AREACODE_NOT_FOUND',
      });
    }

    const candidates = await this.sortedCandidates(opts.latitude, opts.longitude);
    let store: AreaCodeStoreCandidate | null = null;
    if (opts.storeId) {
      store = candidates.find((c) => c.id === opts.storeId) ?? null;
    } else if (
      opts.latitude !== undefined &&
      opts.longitude !== undefined &&
      candidates.length > 0
    ) {
      // 无坐标时「最近」无从谈起 → 返回 null，由 H5 引导手动选店
      store = candidates[0];
    }
    return { areaCode: { id: areaCode.id, name: areaCode.name, code: areaCode.code }, store };
  }

  /** 手动选店列表（有坐标带距离排序；无坐标按 sort/createdAt 惯例序） */
  async listStores(
    code: string,
    opts: { latitude?: number; longitude?: number } = {},
  ): Promise<{
    areaCode: { id: string; name: string; code: string };
    stores: AreaCodeStoreCandidate[];
  }> {
    const areaCode = await this.prisma.areaCode.findUnique({ where: { code } });
    if (!areaCode || areaCode.status !== 'ACTIVE') {
      throw new BusinessException({
        message: '区域码不存在或已停用',
        errorCode: 'AREACODE_NOT_FOUND',
      });
    }
    return {
      areaCode: { id: areaCode.id, name: areaCode.name, code: areaCode.code },
      stores: await this.sortedCandidates(opts.latitude, opts.longitude),
    };
  }

  /** 扫码日志：每次 resolve 落一条（GEO 定位匹配 / MANUAL 手动选店） */
  async recordScan(entry: {
    areaCodeId: string;
    matchedStoreId?: string | null;
    latitude?: number | null;
    longitude?: number | null;
    distanceKm?: number | null;
    source: 'GEO' | 'MANUAL';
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

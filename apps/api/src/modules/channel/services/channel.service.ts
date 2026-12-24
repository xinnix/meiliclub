import { Injectable } from '@nestjs/common';
import type { ChannelStoreListQuery } from '@meiliclub/shared';
import { PrismaService } from '../../../prisma/prisma.service';

export interface ChannelStoreItem {
  id: string;
  name: string;
  address: string | null;
  phone: string | null;
  latitude: number | null;
  longitude: number | null;
  /** 距查询坐标的球面距离（米）；未传 lat/lng 或门店无坐标时为 null */
  distanceMeters: number | null;
  /** 在册美容师数（StoreStaff.isActive） */
  staffCount: number;
}

const EARTH_RADIUS_METERS = 6371000;

/** haversine 球面距离（米）——门店量级小，服务端内存排序，不引入 PostGIS */
export function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.sqrt(a));
}

/**
 * 门店列表（小程序选店页）：ACTIVE + 未软删；有坐标时按距离升序（无坐标门店排最后）。
 * 一次取全量后内存算距离/排序/分页——门店量级小（数十~数百），分页后再排序会错序。
 */
@Injectable()
export class ChannelService {
  constructor(private readonly prisma: PrismaService) {}

  async listStores(query: ChannelStoreListQuery) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;

    const where: any = { status: 'ACTIVE', deletedAt: null };
    if (query.q) {
      where.OR = [
        { name: { contains: query.q, mode: 'insensitive' } },
        { address: { contains: query.q, mode: 'insensitive' } },
      ];
    }
    // 服务适用门店（P2）：该服务配置了适用门店时只展示适用门店；未配置则保持原列表不限制
    if (query.serviceItemId) {
      const applicableCount = await this.prisma.storeServiceItem.count({
        where: {
          serviceItemId: query.serviceItemId,
          status: 'ACTIVE',
          store: { status: 'ACTIVE', deletedAt: null },
        },
      });
      if (applicableCount > 0) {
        where.serviceLinks = {
          some: { serviceItemId: query.serviceItemId, status: 'ACTIVE' },
        };
      }
    }

    const stores = await this.prisma.store.findMany({
      where,
      select: {
        id: true,
        name: true,
        address: true,
        phone: true,
        latitude: true,
        longitude: true,
        _count: { select: { staff: { where: { isActive: true } } } },
      },
      orderBy: [{ sort: 'asc' }, { createdAt: 'asc' }],
    });

    const hasOrigin = query.lat !== undefined && query.lng !== undefined;
    const items: ChannelStoreItem[] = stores.map((store) => ({
      id: store.id,
      name: store.name,
      address: store.address,
      phone: store.phone,
      latitude: store.latitude,
      longitude: store.longitude,
      distanceMeters:
        hasOrigin && store.latitude != null && store.longitude != null
          ? Math.round(haversineMeters(query.lat!, query.lng!, store.latitude, store.longitude))
          : null,
      staffCount: store._count.staff,
    }));

    if (hasOrigin) {
      // Array.sort 稳定：同距离保序（DB 的 sort 权重作为次级顺序）
      items.sort((a, b) => {
        if (a.distanceMeters == null && b.distanceMeters == null) return 0;
        if (a.distanceMeters == null) return 1;
        if (b.distanceMeters == null) return -1;
        return a.distanceMeters - b.distanceMeters;
      });
    }

    const total = items.length;
    return {
      items: items.slice((page - 1) * pageSize, page * pageSize),
      total,
      page,
      pageSize,
      totalPages: Math.ceil(total / pageSize),
    };
  }
}

import { BadRequestException, Controller, Get, Param, Query, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../auth/decorators/decorators';
import { AreaCodeService } from '../services/area-code.service';

/** 坐标 query 解析：空/缺省 → undefined；非法值 → 400 */
function parseCoord(value: string | undefined, max: number, label: string): number | undefined {
  if (value === undefined || value === '') return undefined;
  const n = Number(value);
  if (!Number.isFinite(n) || Math.abs(n) > max) {
    throw new BadRequestException(`${label} 非法（范围 ±${max}）`);
  }
  return n;
}

function parseSource(value: string | undefined): 'GEO' | 'MANUAL' {
  return value === 'MANUAL' ? 'MANUAL' : 'GEO';
}

/**
 * 区域码扫码落地页公开 REST（H5 落地页 fetch 同源 /api 调用）。
 * 匿名可访问，按 IP 限频防刷扫码量。
 */
@Controller('areacodes/public')
export class AreaCodePublicController {
  constructor(private readonly areaCodeService: AreaCodeService) {}

  /**
   * 就近匹配：带坐标返回最近门店；带 storeId 返回指定门店（手动选店）；
   * 无坐标且无 storeId 返回 store=null（H5 引导手动选店）。每次调用落一条扫码日志。
   */
  @Public()
  @Get(':code/resolve')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async resolve(
    @Param('code') code: string,
    @Query('latitude') latitude?: string,
    @Query('longitude') longitude?: string,
    @Query('storeId') storeId?: string,
    @Query('source') source?: string,
    @Req() req?: any,
  ) {
    const lat = parseCoord(latitude, 90, 'latitude');
    const lng = parseCoord(longitude, 180, 'longitude');
    const result = await this.areaCodeService.resolveNearest(code, {
      latitude: lat,
      longitude: lng,
      storeId: storeId || undefined,
    });
    // 扫码来源：手动选店 MANUAL > 固定码 FIXED > 区域落地页 REGION > 定位 GEO
    const scanSource = storeId
      ? 'MANUAL'
      : result.matchSource === 'FIXED'
        ? 'FIXED'
        : result.kind === 'REGION'
          ? 'REGION'
          : parseSource(source);
    await this.areaCodeService.recordScan({
      areaCodeId: result.areaCode.id,
      matchedStoreId: result.store?.id ?? null,
      latitude: lat ?? null,
      longitude: lng ?? null,
      distanceKm: result.store?.distanceKm ?? null,
      source: scanSource,
      userAgent: req?.headers?.['user-agent'] ?? null,
    });
    return result;
  }

  /** 手动选店列表（定位失败/拒绝时兜底；有坐标带距离排序） */
  @Public()
  @Get(':code/stores')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  stores(
    @Param('code') code: string,
    @Query('latitude') latitude?: string,
    @Query('longitude') longitude?: string,
  ) {
    return this.areaCodeService.listStores(code, {
      latitude: parseCoord(latitude, 90, 'latitude'),
      longitude: parseCoord(longitude, 180, 'longitude'),
    });
  }
}

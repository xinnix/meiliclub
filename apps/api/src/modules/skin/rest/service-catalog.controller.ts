import {
  BadRequestException,
  Controller,
  Get,
  NotFoundException,
  Param,
  Query,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../auth/decorators/decorators';
import { ServiceCatalogService } from '../service-catalog.service';

/** 坐标 query 解析：空/缺省 → undefined；非法值 → 400（同区域码公开接口口径） */
function parseCoord(value: string | undefined, max: number, label: string): number | undefined {
  if (value === undefined || value === '') return undefined;
  const n = Number(value);
  if (!Number.isFinite(n) || Math.abs(n) > max) {
    throw new BadRequestException(`${label} 非法（范围 ±${max}）`);
  }
  return n;
}

/**
 * 用户端服务目录公开 REST（P1 展示层，无 guard：未登录也可浏览服务）。
 * GET /api/services/catalog（分类树 + 服务卡片）与 GET /api/services/:id（详情 + 适用门店）。
 * 静态段 catalog 声明在 :id 之前，避免被参数路由吞掉。
 */
@Controller('services')
export class ServiceCatalogController {
  constructor(private readonly serviceCatalog: ServiceCatalogService) {}

  @Public()
  @Get('catalog')
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  catalog(@Query() query: Record<string, string>) {
    const categoryId =
      typeof query.categoryId === 'string' && query.categoryId.trim()
        ? query.categoryId.trim()
        : undefined;
    const q =
      typeof query.q === 'string' && query.q.trim() ? query.q.trim().slice(0, 100) : undefined;
    return this.serviceCatalog.getCatalog({ categoryId, q });
  }

  @Public()
  @Get(':id')
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  async detail(@Param('id') id: string, @Query('lat') lat?: string, @Query('lng') lng?: string) {
    const latitude = parseCoord(lat, 90, 'lat');
    const longitude = parseCoord(lng, 180, 'lng');
    if ((latitude === undefined) !== (longitude === undefined)) {
      throw new BadRequestException('lat 与 lng 必须同时提供');
    }
    const detail = await this.serviceCatalog.getDetail(
      id,
      latitude !== undefined && longitude !== undefined
        ? { lat: latitude, lng: longitude }
        : undefined,
    );
    if (!detail) throw new NotFoundException('服务项目不存在');
    return detail;
  }
}

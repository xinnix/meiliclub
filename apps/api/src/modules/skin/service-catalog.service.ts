import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { haversineMeters } from '../channel/services/channel.service';

export interface ServiceCatalogQuery {
  categoryId?: string;
  q?: string;
}

export interface ServiceLocOrigin {
  lat: number;
  lng: number;
}

interface CategoryRow {
  id: string;
  name: string;
  parentId: string | null;
  sort: number;
}

/**
 * 纯函数：按二级分类计数聚合两级分类树。
 * parentId=null 为一级；一级的 serviceCount = 直属 + 全部二级计数之和。
 * 孤儿二级（上级已停用/删除）不进入树。
 */
export function buildCategoryTree(
  categories: CategoryRow[],
  countByCategoryId: Map<string, number>,
) {
  const childrenByParent = new Map<string, CategoryRow[]>();
  for (const c of categories) {
    if (!c.parentId) continue;
    const list = childrenByParent.get(c.parentId) ?? [];
    list.push(c);
    childrenByParent.set(c.parentId, list);
  }
  return categories
    .filter((c) => !c.parentId)
    .map((parent) => {
      const children = (childrenByParent.get(parent.id) ?? []).map((child) => ({
        id: child.id,
        name: child.name,
        parentId: parent.id,
        sort: child.sort,
        serviceCount: countByCategoryId.get(child.id) ?? 0,
      }));
      const directCount = countByCategoryId.get(parent.id) ?? 0;
      return {
        id: parent.id,
        name: parent.name,
        parentId: null,
        sort: parent.sort,
        serviceCount: directCount + children.reduce((sum, c) => sum + c.serviceCount, 0),
        children,
      };
    });
}

/** 纯函数：按分类节点解析过滤用的 categoryId 集合（一级包含其全部二级） */
export function resolveCategoryFilterIds(categories: CategoryRow[], categoryId: string): string[] {
  const hasChildren = categories.some((c) => c.parentId === categoryId);
  if (hasChildren) {
    return [categoryId, ...categories.filter((c) => c.parentId === categoryId).map((c) => c.id)];
  }
  return [categoryId];
}

/**
 * 用户端服务目录（P1 展示层）：公开只读，只返回 ACTIVE 且未软删的分类/服务。
 * 门店量级小，距离在内存中算（复用到店券同款 haversine 口径）。
 */
@Injectable()
export class ServiceCatalogService {
  constructor(private readonly prisma: PrismaService) {}

  async getCatalog(query: ServiceCatalogQuery = {}) {
    const [categories, items] = await Promise.all([
      this.prisma.serviceCategory.findMany({
        where: { status: 'ACTIVE', deletedAt: null },
        orderBy: [{ sort: 'asc' }, { createdAt: 'asc' }],
        select: { id: true, name: true, parentId: true, sort: true },
      }) as Promise<CategoryRow[]>,
      this.prisma.skinServiceItem.findMany({
        where: { status: 'ACTIVE', deletedAt: null },
        orderBy: [{ sort: 'asc' }, { createdAt: 'desc' }],
        select: {
          id: true,
          name: true,
          description: true,
          coverImage: true,
          priceFen: true,
          originalPriceFen: true,
          durationMin: true,
          categoryId: true,
          categoryRef: { select: { id: true, name: true, parentId: true } },
        },
      }),
    ]);

    const countByCategoryId = new Map<string, number>();
    for (const item of items) {
      if (!item.categoryId) continue;
      countByCategoryId.set(item.categoryId, (countByCategoryId.get(item.categoryId) ?? 0) + 1);
    }
    const tree = buildCategoryTree(categories, countByCategoryId);

    let filtered = items;
    if (query.categoryId) {
      const allowed = new Set(resolveCategoryFilterIds(categories, query.categoryId));
      filtered = filtered.filter((item) => item.categoryId && allowed.has(item.categoryId));
    }
    const keyword = query.q?.trim().toLowerCase();
    if (keyword) {
      filtered = filtered.filter(
        (item) =>
          item.name.toLowerCase().includes(keyword) ||
          (item.description ?? '').toLowerCase().includes(keyword),
      );
    }

    return {
      categories: tree,
      items: filtered.map((item) => ({
        id: item.id,
        name: item.name,
        coverImage: item.coverImage,
        priceFen: item.priceFen,
        originalPriceFen: item.originalPriceFen,
        durationMin: item.durationMin,
        categoryId: item.categoryId,
        categoryName: item.categoryRef?.name ?? null,
        parentCategoryId: item.categoryRef?.parentId ?? null,
      })),
    };
  }

  async getDetail(id: string, origin?: ServiceLocOrigin) {
    const item = await this.prisma.skinServiceItem.findFirst({
      where: { id, status: 'ACTIVE', deletedAt: null },
      include: {
        categoryRef: {
          select: {
            id: true,
            name: true,
            parentId: true,
            parent: { select: { id: true, name: true } },
          },
        },
        storeLinks: {
          where: { status: 'ACTIVE', store: { status: 'ACTIVE', deletedAt: null } },
          orderBy: [{ sort: 'asc' }, { createdAt: 'asc' }],
          select: {
            store: {
              select: {
                id: true,
                name: true,
                city: true,
                address: true,
                phone: true,
                image: true,
                latitude: true,
                longitude: true,
              },
            },
          },
        },
      },
    });
    if (!item) return null;

    const stores = item.storeLinks.map(({ store }) => ({
      id: store.id,
      name: store.name,
      city: store.city,
      address: store.address,
      phone: store.phone,
      image: store.image,
      latitude: store.latitude,
      longitude: store.longitude,
      distanceMeters:
        origin && store.latitude != null && store.longitude != null
          ? Math.round(haversineMeters(origin.lat, origin.lng, store.latitude, store.longitude))
          : null,
    }));
    if (origin) {
      // 有坐标按距离升序，无坐标门店排最后（保持相对顺序）
      stores.sort((a, b) => {
        if (a.distanceMeters == null && b.distanceMeters == null) return 0;
        if (a.distanceMeters == null) return 1;
        if (b.distanceMeters == null) return -1;
        return a.distanceMeters - b.distanceMeters;
      });
    }

    return {
      id: item.id,
      name: item.name,
      description: item.description,
      durationMin: item.durationMin,
      priceFen: item.priceFen,
      originalPriceFen: item.originalPriceFen,
      coverImage: item.coverImage,
      images: item.images ?? [],
      concerns: (item.concerns as string[] | null) ?? [],
      categoryId: item.categoryId,
      categoryName: item.categoryRef?.name ?? null,
      parentCategoryName: item.categoryRef?.parent?.name ?? null,
      stores,
    };
  }
}

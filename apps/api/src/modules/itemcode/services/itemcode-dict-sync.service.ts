import { Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '@meiliclub/database';
import {
  DICT_TYPES,
  type DealerDict,
  type DictType,
  type ExpertDict,
  type ProductDict,
} from '@meiliclub/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { ItemcodeClientService } from './itemcode-client.service';

export interface SyncOutcome {
  dictType: DictType;
  mode: 'incremental' | 'full';
  /** 跳过原因（未启用/未配置时） */
  skippedReason?: string;
  upserts: number;
  /** 全量校对时置为失效的本地行数 */
  deactivated: number;
  /** 因分页保险丝截断（未拉完） */
  truncated: boolean;
}

/** 源端时间 'YYYY-MM-DD HH:mm:ss' → Date（仅展示/对账用，不参与游标比较） */
function parseSourceTime(s: string): Date {
  return new Date(s.replace(' ', 'T'));
}

/** 源端 status 透传值是否为「启用」（契约钉死：'1' 启用） */
function sourceActive(status: string): boolean {
  return status === '1';
}

/** 契约 DictType（小写，对齐 URL 路径）→ Prisma 枚举（大写） */
const PRISMA_DICT_TYPE: Record<DictType, 'DEALERS' | 'EXPERTS' | 'PRODUCTS'> = {
  dealers: 'DEALERS',
  experts: 'EXPERTS',
  products: 'PRODUCTS',
};

@Injectable()
export class ItemcodeDictSyncService {
  private readonly logger = new Logger(ItemcodeDictSyncService.name);

  /** 单飞守卫：同一 dictType 串行（手动触发与 Cron 可能撞车） */
  private readonly running = new Set<DictType>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly client: ItemcodeClientService,
  ) {}

  private precheck(): string | null {
    if (!this.client.isEnabled()) return '未启用（ITEMCODE_ENABLED）';
    const gaps = this.client.configGaps();
    if (gaps.length > 0) return `缺少配置：${gaps.join(', ')}`;
    return null;
  }

  /** 增量同步：从持久化游标起拉取变更行；游标逐页推进（断点续传） */
  async syncIncremental(dictType: DictType): Promise<SyncOutcome> {
    return this.run(dictType, 'incremental', async (cursorRow) => {
      const outcome: SyncOutcome = {
        dictType,
        mode: 'incremental',
        upserts: 0,
        deactivated: 0,
        truncated: false,
      };
      const cursor = {
        updatedSince: cursorRow?.cursorUpdateTime ?? undefined,
        cursorId: cursorRow?.cursorId ?? undefined,
      };
      for await (const page of this.client.iterateDictPages(dictType, cursor)) {
        outcome.upserts += await this.applyPage(dictType, page.items as never[]);
        await this.advanceCursor(dictType, page.items, page.hasMore);
      }
      return outcome;
    });
  }

  /** 全量校对：全源遍历刷新 + 本地多余行置失效；游标推进到本轮见到的最大位置 */
  async syncFullCheck(dictType: DictType): Promise<SyncOutcome> {
    return this.run(dictType, 'full', async () => {
      const outcome: SyncOutcome = {
        dictType,
        mode: 'full',
        upserts: 0,
        deactivated: 0,
        truncated: false,
      };
      const seenExternalIds: number[] = [];
      for await (const page of this.client.iterateDictPages(dictType)) {
        outcome.upserts += await this.applyPage(dictType, page.items as never[]);
        for (const item of page.items) seenExternalIds.push(item.externalId);
        await this.advanceCursor(dictType, page.items, page.hasMore);
      }
      outcome.deactivated = await this.deactivateMissing(dictType, seenExternalIds);
      return outcome;
    });
  }

  // ============================================
  // 内部
  // ============================================

  private async run(
    dictType: DictType,
    mode: 'incremental' | 'full',
    fn: (
      cursorRow: { cursorUpdateTime: string | null; cursorId: number | null } | null,
    ) => Promise<SyncOutcome>,
  ): Promise<SyncOutcome> {
    const skip = this.precheck();
    if (skip)
      return { dictType, mode, skippedReason: skip, upserts: 0, deactivated: 0, truncated: false };
    if (this.running.has(dictType)) {
      return {
        dictType,
        mode,
        skippedReason: '同类型同步已在进行',
        upserts: 0,
        deactivated: 0,
        truncated: false,
      };
    }
    this.running.add(dictType);
    try {
      const cursorRow = await this.prisma.itemcodeSyncCursor.findUnique({
        where: { dictType: PRISMA_DICT_TYPE[dictType] },
      });
      const outcome = await fn(cursorRow);
      await this.prisma.itemcodeSyncCursor.update({
        where: { dictType: PRISMA_DICT_TYPE[dictType] },
        data: {
          lastStatus: 'OK',
          lastError: null,
          lastCount: outcome.upserts,
          ...(mode === 'incremental'
            ? { lastIncrSyncAt: new Date() }
            : { lastFullCheckAt: new Date() }),
        },
      });
      this.logger.log(
        `一物一码字典同步完成 ${dictType}/${mode}：写入 ${outcome.upserts}，失效 ${outcome.deactivated}`,
      );
      return outcome;
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      await this.prisma.itemcodeSyncCursor
        .update({
          where: { dictType: PRISMA_DICT_TYPE[dictType] },
          data: { lastStatus: 'ERROR', lastError: message.slice(0, 500) },
        })
        .catch(() => undefined);
      this.logger.warn(`一物一码字典同步失败 ${dictType}/${mode}: ${message}`);
      throw e;
    } finally {
      this.running.delete(dictType);
    }
  }

  /** 分发到对应字典的 upsert 实现 */
  private async applyPage(
    dictType: DictType,
    items: Array<DealerDict | ExpertDict | ProductDict>,
  ): Promise<number> {
    switch (dictType) {
      case 'dealers':
        return this.applyDealers(items as DealerDict[]);
      case 'experts':
        return this.applyExperts(items as ExpertDict[]);
      case 'products':
        return this.applyProducts(items as ProductDict[]);
    }
  }

  /**
   * 经销商与门店同源（isStore 拆分）。两段式：先经销商行、后门店行，
   * 保证门店的上级（parentExternalId）多数能在同页内解析；跨页缺口由次日全量校对兜底。
   */
  private async applyDealers(items: DealerDict[]): Promise<number> {
    for (const d of items.filter((i) => !i.isStore)) {
      const data = {
        dealerCode: d.dealerCode,
        name: d.name,
        level: d.level,
        parentExternalId: d.parentExternalId,
        phone: d.phone,
        contact: d.contact,
        province: d.province,
        city: d.city,
        district: d.district,
        isActive: sourceActive(d.status),
        sourceUpdatedAt: parseSourceTime(d.updateTime),
      };
      await this.prisma.dealer.upsert({
        where: { externalId: d.externalId },
        create: { externalId: d.externalId, ...data },
        update: data,
      });
    }
    for (const s of items.filter((i) => i.isStore)) {
      const parent = s.parentExternalId
        ? await this.prisma.dealer.findUnique({ where: { externalId: s.parentExternalId } })
        : null;
      const data = {
        name: s.name,
        phone: s.phone,
        dealerId: parent?.id ?? null,
        latitude: s.latitude,
        longitude: s.longitude,
        // 区域筛选字段：优先取上级地区经销商省市区；人工门店由管理端表单填写
        province: parent?.province ?? null,
        city: parent?.city ?? null,
        district: parent?.district ?? null,
        sourceUpdatedAt: parseSourceTime(s.updateTime),
        // 同步行不动软删/人工字段（address/remark/code/sort），仅刷新受管字段
        deletedAt: null,
      };
      await this.prisma.store.upsert({
        where: { externalId: s.externalId },
        create: { externalId: s.externalId, ...data },
        update: data,
      });
    }
    return items.length;
  }

  private async applyExperts(items: ExpertDict[]): Promise<number> {
    for (const e of items) {
      const store = e.dealerExternalId
        ? await this.prisma.store.findUnique({ where: { externalId: e.dealerExternalId } })
        : null;
      const targetStoreId = store?.id ?? null;
      const incomingActive = sourceActive(e.status);

      // 先查现有行再判定，避免「先写后查」丢旧门店
      const existing = await this.prisma.storeStaff.findUnique({
        where: { externalId: e.externalId },
        select: { id: true, storeId: true, storeExternalId: true, storeName: true, isActive: true },
      });
      const storeChanged =
        existing != null &&
        (existing.storeId !== targetStoreId ||
          existing.storeExternalId !== e.dealerExternalId ||
          existing.storeName !== e.storeName);
      // 在职美容师门店不可变：只有观察到「离职 → 再入职」才放行换店
      const ignoreStoreChange = existing?.isActive === true && incomingActive && storeChanged;
      const rehireWithStoreChange = existing?.isActive === false && incomingActive && storeChanged;

      // 人员主档批 2：字典项带 personExtId 时写入 person_ext_id（旧字典无该字段 → 保持原值不动）
      const personData = e.personExtId != null ? { personExtId: e.personExtId } : {};
      // 组织人员主数据收口 P0：字典项带 wecomUserid 时写入（旧字典无该字段 → 保持原值不动）
      const wecomData = e.wecomUserid ? { wecomUserid: e.wecomUserid } : {};
      const storeData = ignoreStoreChange
        ? {
            storeId: existing.storeId,
            storeExternalId: existing.storeExternalId,
            storeName: existing.storeName,
          }
        : { storeId: targetStoreId, storeExternalId: e.dealerExternalId, storeName: e.storeName };
      const data = {
        salerCode: e.salerCode,
        name: e.name,
        phone: e.phone,
        ...storeData,
        status: e.status,
        isActive: incomingActive,
        sourceUpdatedAt: parseSourceTime(e.updateTime),
        ...personData,
        ...wecomData,
      };

      if (ignoreStoreChange) {
        this.logger.warn(
          `在职美容师门店变更被忽略，需先离职再入职: externalId=${e.externalId} staffId=${existing.id} ` +
            `现有门店(${existing.storeId}/${existing.storeExternalId}/${existing.storeName}) ` +
            `→ 目标门店(${targetStoreId}/${e.dealerExternalId}/${e.storeName})`,
        );
      } else if (rehireWithStoreChange) {
        this.logger.log(
          `美容师离职后再入职换店放行: externalId=${e.externalId} staffId=${existing.id} ` +
            `旧门店(${existing.storeId}/${existing.storeExternalId}) → 新门店(${targetStoreId}/${e.dealerExternalId})`,
        );
      }

      const staff: { id?: string } = await this.prisma.storeStaff.upsert({
        where: { externalId: e.externalId },
        create: { externalId: e.externalId, ...data },
        update: data,
      });
      // 在职跨店被忽略时旧店与绑定仍一致，不清理（否则会误清同店绑定）；
      // 其余路径照常对账清理跨店 ACTIVE 绑定（不变量：美容师必须属于当前门店）
      if (!ignoreStoreChange) {
        await this.clearCrossStoreBindings(staff?.id, targetStoreId);
      }
    }
    return items.length;
  }

  /**
   * 美容师所属门店变更后，清理引用该美容师且门店槽位为其他门店的 ACTIVE 绑定：
   * 置 storeStaffId/staffWecomAddedAt 为 null，保留门店槽位；storeId 为空的绑定不动。
   * 清理失败只告警，不中断字典同步。
   */
  private async clearCrossStoreBindings(
    staffId: string | undefined,
    storeId: string | null,
  ): Promise<void> {
    if (!staffId) return;
    try {
      const where: Prisma.ChannelBindingWhereInput = {
        status: 'ACTIVE',
        storeStaffId: staffId,
        AND: [{ storeId: { not: null } }, ...(storeId ? [{ storeId: { not: storeId } }] : [])],
      };
      const cleaned = await this.prisma.channelBinding.updateMany({
        where,
        data: { storeStaffId: null, staffWecomAddedAt: null },
      });
      if (cleaned.count > 0) {
        this.logger.log(
          `美容师换店清理跨店绑定 ${cleaned.count} 条: staff=${staffId} store=${storeId ?? 'null'}`,
        );
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      this.logger.warn(
        `美容师换店清理跨店绑定失败（不中断同步）: staff=${staffId} store=${storeId ?? 'null'}: ${message}`,
      );
    }
  }

  private async applyProducts(items: ProductDict[]): Promise<number> {
    for (const p of items) {
      const data = {
        catNumber: p.catNumber,
        productno: p.productno,
        name: p.name,
        brandId: p.brandId,
        brandName: p.brandName,
        status: p.status,
        price: p.price,
        buyPoint: p.buyPoint,
        salePoint: p.salePoint,
        isEcommerce: p.isEcommerce,
        mainImage: p.mainImage,
        isActive: sourceActive(p.status),
        sourceUpdatedAt: parseSourceTime(p.updateTime),
      };
      await this.prisma.itemcodeProduct.upsert({
        where: { externalId: p.externalId },
        create: { externalId: p.externalId, ...data },
        update: data,
      });
      await this.linkMallProduct(p);
    }
    return items.length;
  }

  /**
   * 已引入商城的商品随源端联动（弱关联 itemcodeExternalId）：
   * 名称与售价跟随源端（源端是真理源；订单建单有价格快照，改价不影响已建订单）；
   * 封面只在商城尚无图时补源图（运营上图后不被覆盖）；库存/描述等人工配置不跟随；
   * 源端停用 → 上架中的商品自动下架（恢复不自动上架，人工操作）。
   */
  private async linkMallProduct(p: ProductDict): Promise<void> {
    const mall = await this.prisma.product.findFirst({
      where: { itemcodeExternalId: p.externalId, deletedAt: null },
      select: { id: true, status: true, name: true, coverImage: true, priceFen: true },
    });
    if (!mall) return;

    // 源端 price 已是分（中台 ×100 存储），直接落商城 priceFen（单位口径：分）
    const nextPriceFen = p.price != null ? Math.round(p.price) : null;
    const autoArchive = !sourceActive(p.status) && mall.status === 'ACTIVE';
    const data = {
      ...(mall.name !== p.name ? { name: p.name } : {}),
      ...(nextPriceFen != null && mall.priceFen !== nextPriceFen ? { priceFen: nextPriceFen } : {}),
      ...(autoArchive ? { status: 'ARCHIVED' as const } : {}),
    };
    if (Object.keys(data).length > 0) {
      await this.prisma.product.update({ where: { id: mall.id }, data });
    }
    if (!mall.coverImage && p.mainImage) {
      await this.prisma.product.update({
        where: { id: mall.id },
        data: { coverImage: p.mainImage },
      });
    }
  }

  /** 全量校对收尾：源端已不存在的本地生效行置失效（不物理删，铁律 4） */
  private async deactivateMissing(dictType: DictType, seenExternalIds: number[]): Promise<number> {
    // 空数组 = 源端全空 → 全部失效（不传 externalId 过滤）
    const guard = seenExternalIds.length > 0 ? { externalId: { notIn: seenExternalIds } } : {};
    // 门店软删只作用于同步行：externalId 非空 + 不在本轮 seen 集合内
    const storeExtFilter = {
      not: null,
      ...(seenExternalIds.length > 0 ? { notIn: seenExternalIds } : {}),
    };
    switch (dictType) {
      case 'dealers': {
        const [d, s] = await Promise.all([
          this.prisma.dealer.updateMany({
            where: { ...guard, isActive: true },
            data: { isActive: false },
          }),
          this.prisma.store.updateMany({
            where: { externalId: storeExtFilter },
            data: { deletedAt: new Date() },
          }),
        ]);
        return d.count + s.count;
      }
      case 'experts':
        return (
          await this.prisma.storeStaff.updateMany({
            where: { ...guard, isActive: true },
            data: { isActive: false },
          })
        ).count;
      case 'products': {
        // 源端已删的行：字典置失效之外，关联的上架中商城商品一并自动下架（恢复走人工）
        const mallExtFilter = {
          not: null,
          ...(seenExternalIds.length > 0 ? { notIn: seenExternalIds } : {}),
        };
        const [d, m] = await Promise.all([
          this.prisma.itemcodeProduct.updateMany({
            where: { ...guard, isActive: true },
            data: { isActive: false },
          }),
          this.prisma.product.updateMany({
            where: { itemcodeExternalId: mallExtFilter, deletedAt: null, status: 'ACTIVE' },
            data: { status: 'ARCHIVED' },
          }),
        ]);
        return d.count + m.count;
      }
    }
  }

  /** 游标推进：取本页最后一行的 (updateTime, externalId)；逐页持久化（断点续传） */
  private async advanceCursor(
    dictType: DictType,
    items: Array<{ externalId: number; updateTime: string }>,
    hasMore: boolean,
  ): Promise<void> {
    if (items.length === 0) return;
    const last = items[items.length - 1];
    await this.prisma.itemcodeSyncCursor.upsert({
      where: { dictType: PRISMA_DICT_TYPE[dictType] },
      create: {
        dictType: PRISMA_DICT_TYPE[dictType],
        cursorUpdateTime: last.updateTime,
        cursorId: last.externalId,
      },
      update: { cursorUpdateTime: last.updateTime, cursorId: last.externalId },
    });
    void hasMore;
  }

  /** 管理端状态视图：三类字典的游标/最近结果 + 配置就绪情况 */
  async statusView() {
    const cursors = await this.prisma.itemcodeSyncCursor.findMany();
    return {
      enabled: this.client.isEnabled(),
      configGaps: this.client.configGaps(),
      cursors: DICT_TYPES.map((dictType) => {
        const row = cursors.find((c) => c.dictType === PRISMA_DICT_TYPE[dictType]);
        // 命中行的 dictType 是 Prisma 大写枚举，归一回契约小写（前端标签键）
        return row
          ? { ...row, dictType }
          : {
              dictType,
              cursorUpdateTime: null,
              cursorId: null,
              lastIncrSyncAt: null,
              lastFullCheckAt: null,
              lastStatus: 'NEVER' as const,
              lastError: null,
              lastCount: null,
            };
      }),
    };
  }
}

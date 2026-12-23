import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { BusinessException } from '../../../core/exceptions';

/** 部门→门店映射行（管理端「企微部门映射」页） */
export interface DeptMappingRow {
  deptId: number;
  name: string;
  parentId: number | null;
  parentName: string | null;
  /** 企微部门排序值（同级按此升序展示） */
  order: number;
  /** 当前映射的门店（null = 未绑定） */
  store: { id: string; name: string } | null;
  /** 名称自动匹配建议（只建议不裁决；已绑定的部门不再出建议） */
  suggestion: { storeId: string; storeName: string; confidence: 'EXACT' | 'FUZZY' } | null;
  /** 部门下在职成员数（含未绑定部门的，供判断「有没有人」） */
  employeeCount: number;
  syncedAt: Date;
}

/** 名称归一化用的尾部后缀（循环剥离，处理「XX有限公司XX专卖店」叠层） */
const NAME_SUFFIXES = [
  '经销商',
  '专卖店',
  '旗舰店',
  '专营店',
  '直营店',
  '加盟店',
  '有限公司',
  '分公司',
  '门市部',
  '门店',
  '门市',
  '店',
];

/** 去空白 + 循环剥离尾部门店类后缀，得到比对主体名 */
function normalizeName(name: string): string {
  let s = name.replace(/\s+/g, '');
  let changed = true;
  while (changed) {
    changed = false;
    for (const suf of NAME_SUFFIXES) {
      if (s.length > suf.length && s.endsWith(suf)) {
        s = s.slice(0, -suf.length);
        changed = true;
      }
    }
  }
  return s;
}

/**
 * 企微部门 ↔ 门店映射（店级精确，区域码强化）：
 * 映射存部门侧（WecomDepartment.storeId），天然「一部门最多一店、一店可收多部门」。
 * 名称建议只作参考（EXACT=归一化相等 / FUZZY=包含命中），绑定一律人工确认。
 */
@Injectable()
export class WecomDeptMappingService {
  constructor(private readonly prisma: PrismaService) {}

  /** 全量部门映射列表（部门量级千级，一次拉取内存组装） */
  async list(): Promise<DeptMappingRow[]> {
    const [depts, stores, employeeCounts] = await Promise.all([
      this.prisma.wecomDepartment.findMany({ orderBy: [{ parentId: 'asc' }, { order: 'asc' }] }),
      this.prisma.store.findMany({
        where: { deletedAt: null },
        select: { id: true, name: true, externalId: true },
      }),
      this.prisma.employee.groupBy({
        by: ['wecomDeptId'],
        where: { isActive: true, wecomDeptId: { not: null } },
        _count: { _all: true },
      }),
    ]);

    const nameById = new Map(depts.map((d) => [d.deptId, d.name]));
    const countByDept = new Map(
      employeeCounts
        .filter((r) => r.wecomDeptId !== null)
        .map((r) => [r.wecomDeptId as number, r._count._all]),
    );
    const storeById = new Map(stores.map((s) => [s.id, s]));
    const storeNorms = stores.map((s) => ({ store: s, norm: normalizeName(s.name) }));

    return depts.map((dept) => {
      const boundStore = dept.storeId ? (storeById.get(dept.storeId) ?? null) : null;
      const norm = normalizeName(dept.name);
      let suggestion: DeptMappingRow['suggestion'] = null;
      if (!boundStore && norm.length >= 2) {
        // EXACT：归一化后全等
        const exactHit = storeNorms.find((s) => s.norm.length >= 2 && s.norm === norm);
        if (exactHit) {
          suggestion = {
            storeId: exactHit.store.id,
            storeName: exactHit.store.name,
            confidence: 'EXACT',
          };
        } else {
          // FUZZY：归一化后一方包含另一方（含部门名带 externalId 数字串的形态）
          const fuzzyHit = storeNorms.find((s) => {
            if (s.norm.length < 2) return false;
            if (s.norm.includes(norm) || norm.includes(s.norm)) return true;
            return (
              s.store.externalId != null &&
              String(s.store.externalId).length >= 3 &&
              dept.name.includes(String(s.store.externalId))
            );
          });
          if (fuzzyHit) {
            suggestion = {
              storeId: fuzzyHit.store.id,
              storeName: fuzzyHit.store.name,
              confidence: 'FUZZY',
            };
          }
        }
      }
      return {
        deptId: dept.deptId,
        name: dept.name,
        parentId: dept.parentId ?? null,
        parentName: dept.parentId ? (nameById.get(dept.parentId) ?? null) : null,
        order: dept.order,
        store: boundStore ? { id: boundStore.id, name: boundStore.name } : null,
        suggestion,
        employeeCount: countByDept.get(dept.deptId) ?? 0,
        syncedAt: dept.syncedAt,
      };
    });
  }

  /** 绑定部门 → 门店（仅未绑定的部门；改绑走先 unbind 再 bind） */
  async bind(deptId: number, storeId: string): Promise<void> {
    const store = await this.prisma.store.findFirst({
      where: { id: storeId, deletedAt: null },
      select: { id: true },
    });
    if (!store) {
      throw new BusinessException({
        message: '门店不存在或已删除',
        errorCode: 'WECOM_DEPT_MAPPING_STORE_NOT_FOUND',
      });
    }
    // updateMany + storeId:null 条件防并发抢绑；count=0 说明已被绑定（或部门已消失）
    const result = await this.prisma.wecomDepartment.updateMany({
      where: { deptId, storeId: null },
      data: { storeId },
    });
    if (result.count === 0) {
      const exists = await this.prisma.wecomDepartment.findUnique({ where: { deptId } });
      if (!exists) {
        throw new BusinessException({
          message: '企微部门不存在（可能已被同步移除），请先重新同步部门',
          errorCode: 'WECOM_DEPT_MAPPING_DEPT_NOT_FOUND',
        });
      }
      throw new BusinessException({
        message: '该部门已绑定门店，请先解绑再改绑',
        errorCode: 'WECOM_DEPT_MAPPING_ALREADY_BOUND',
      });
    }
  }

  /** 解绑（置 null；未绑定时静默成功，幂等） */
  async unbind(deptId: number): Promise<void> {
    await this.prisma.wecomDepartment.updateMany({
      where: { deptId },
      data: { storeId: null },
    });
  }
}

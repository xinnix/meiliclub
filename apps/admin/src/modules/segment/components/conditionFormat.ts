import type { SegmentCondition } from '@wesale/shared';

/** 性别码（企微 0/1/2）→ 中文 */
export const GENDER_LABEL: Record<number, string> = { 0: '未知', 1: '男', 2: '女' };

/**
 * 条件 DSL → 人话（与 shared SegmentConditionSchema 维度一一对应）。
 * 单独成模块：避免组件文件混合导出非组件，破坏 React Fast Refresh。
 */
export function formatCondition(cond: SegmentCondition): string {
  switch (cond.type) {
    case 'keyword':
      return `关键词「${cond.keyword}」`;
    case 'tag':
      return `标签${cond.match === 'all' ? '全部含' : '含'}「${cond.names.join('、')}」`;
    case 'purchase': {
      const what = cond.productKeyword ?? cond.category;
      return `${cond.exclude ? '未' : ''}购买「${what}」${cond.withinDays ? `（近 ${cond.withinDays} 天）` : ''}${cond.minCount > 1 ? ` ≥${cond.minCount} 次` : ''}`;
    }
    case 'paidAmount': {
      const yuan = (fen?: number) => (fen === undefined ? '' : `¥${(fen / 100).toFixed(0)}`);
      return `企微侧消费 ${yuan(cond.minFen)}~${yuan(cond.maxFen)}`;
    }
    case 'lastActiveWithin':
      return cond.negate ? `沉默超过 ${cond.days} 天` : `近 ${cond.days} 天活跃`;
    case 'gender':
      return `性别=${GENDER_LABEL[cond.value === 'MALE' ? 1 : cond.value === 'FEMALE' ? 2 : 0]}`;
    case 'pointsBalance':
      return `积分 ${cond.min ?? 0}~${cond.max ?? '∞'}`;
    case 'totalPaidFen': {
      const yuan = (n?: number) => (n === undefined ? '' : `¥${(n / 100).toFixed(0)}`);
      return `小程序累计消费 ${yuan(cond.min)}~${yuan(cond.max)}`;
    }
    case 'intentLevel':
      return `意向度=${cond.values.join('/')}`;
    case 'ownerEmployeeId':
      return `归属销售 ${cond.employeeId}`;
    case 'mergeStatus':
      return `归并状态=${cond.values.join('/')}`;
    default:
      return JSON.stringify(cond);
  }
}

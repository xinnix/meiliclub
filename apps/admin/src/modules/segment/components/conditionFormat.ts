import {
  normalizeSegmentSpec,
  type CustomerSegmentSpec,
  type SegmentCondition,
  type SegmentRuleGroup,
  type SegmentRuleNode,
} from '@meiliclub/shared';

/** 性别码（企微 0/1/2）→ 中文 */
export const GENDER_LABEL: Record<number, string> = { 0: '未知', 1: '男', 2: '女' };

export const INTENT_LABEL: Record<string, string> = {
  UNKNOWN: '未知',
  LOW: '低意向',
  MEDIUM: '中意向',
  HIGH: '高意向',
  CLOSING: '临近成交',
};

export const MERGE_STATUS_LABEL: Record<string, string> = {
  MERGED: '已归并小程序',
  CONTACT_ONLY: '仅企微联系人',
};

export const ORDER_SOURCE_LABEL: Record<string, string> = {
  KF_SESSION: '客服会话单',
  MINIAPP: '小程序单',
  ADMIN_MANUAL: '后台手工单',
  POINTS_REDEEM: '积分兑换单',
  COUPON_REDEEM: '券兑换单',
  STORE: '门店单',
  STORE_COUPON: '门店券单',
};

export const COUPON_STATE_LABEL: Record<string, string> = {
  HELD: '持有过券',
  UNUSED: '当前未核销券',
  REDEEMED: '已核销券',
};

export const UTM_FIELD_LABEL: Record<string, string> = {
  source: '来源 source',
  medium: '媒介 medium',
  campaign: '活动 campaign',
  content: '内容 content',
};

const yuan = (fen?: number) => (fen === undefined ? '' : `¥${(fen / 100).toFixed(2)}`);
const yuanInt = (fen?: number) => (fen === undefined ? '' : `¥${(fen / 100).toFixed(0)}`);
const shortDate = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString();
};

/**
 * 条件 DSL → 人话（与 shared SegmentConditionSchema 维度一一对应）。
 * 单独成模块：避免组件文件混合导出非组件，破坏 React Fast Refresh。
 * 注意：tag.match='any' 必须显式写「任一」，不得用歧义的「含」。
 */
export function formatCondition(cond: SegmentCondition): string {
  switch (cond.type) {
    case 'keyword':
      return `关键词「${cond.keyword}」`;
    case 'tag': {
      const names = cond.names.join('、');
      const matchText = cond.match === 'all' ? `全部含「${names}」` : `任一含「${names}」`;
      const src = cond.sources?.length ? `（来源：${cond.sources.join('/')}）` : '';
      return `标签${matchText}${src}`;
    }
    case 'purchase': {
      // purchase 允许不限商品（沉睡/复购/新客/高客单等生命周期语义），商品段缺省时展示「任意商品」
      const what = cond.productKeyword
        ? `商品「${cond.productKeyword}」`
        : cond.category
          ? `品类「${cond.category}」`
          : '任意商品';
      const countText =
        cond.maxCount !== undefined && cond.minCount === cond.maxCount
          ? ` =${cond.minCount} 次`
          : cond.maxCount !== undefined
            ? ` ${cond.minCount}~${cond.maxCount} 次`
            : cond.minCount > 1
              ? ` ≥${cond.minCount} 次`
              : '';
      const fenText =
        cond.minOrderFen !== undefined ? ` 单笔≥¥${(cond.minOrderFen / 100).toFixed(0)}` : '';
      const srcText = cond.orderSources?.length
        ? ` 来源：${cond.orderSources.map((s) => ORDER_SOURCE_LABEL[s] ?? s).join('/')}`
        : '';
      const storeText = cond.storeIds?.length ? ` 门店：${cond.storeIds.length} 家` : '';
      return `${cond.exclude ? '未' : ''}购买${what}${cond.withinDays ? `（近 ${cond.withinDays} 天）` : ''}${fenText}${countText}${srcText}${storeText}`;
    }
    case 'paidAmount': {
      if (cond.minFen !== undefined && cond.maxFen !== undefined) {
        return `全渠道累计消费 ${yuan(cond.minFen)}~${yuan(cond.maxFen)}`;
      }
      if (cond.minFen !== undefined) return `全渠道累计消费 ≥${yuan(cond.minFen)}`;
      if (cond.maxFen !== undefined) return `全渠道累计消费 ≤${yuan(cond.maxFen)}`;
      return '全渠道累计消费（不限）';
    }
    case 'lastActiveWithin':
      return cond.negate ? `沉默超过 ${cond.days} 天` : `近 ${cond.days} 天活跃`;
    case 'gender':
      return `性别=${GENDER_LABEL[cond.value === 'MALE' ? 1 : cond.value === 'FEMALE' ? 2 : 0]}`;
    case 'pointsBalance':
      if (cond.min !== undefined && cond.max !== undefined) return `积分 ${cond.min}~${cond.max}`;
      if (cond.min !== undefined) return `积分 ≥${cond.min}`;
      if (cond.max !== undefined) return `积分 ≤${cond.max}`;
      return '积分（不限）';
    case 'totalPaidFen': {
      if (cond.min !== undefined && cond.max !== undefined) {
        return `小程序累计消费 ${yuanInt(cond.min)}~${yuanInt(cond.max)}`;
      }
      if (cond.min !== undefined) return `小程序累计消费 ≥${yuanInt(cond.min)}`;
      if (cond.max !== undefined) return `小程序累计消费 ≤${yuanInt(cond.max)}`;
      return '小程序累计消费（不限）';
    }
    case 'intentLevel':
      return `意向度=${cond.values.map((v) => INTENT_LABEL[v] ?? v).join('/')}`;
    case 'ownerEmployeeId':
      return `归属销售=${cond.employeeId}`;
    case 'mergeStatus':
      return `归并状态=${cond.values.map((v) => MERGE_STATUS_LABEL[v] ?? v).join('/')}`;
    case 'storeBinding': {
      const scope: string[] = [];
      if (cond.storeIds?.length) scope.push(`${cond.storeIds.length} 家门店`);
      if (cond.staffIds?.length) scope.push(`${cond.staffIds.length} 位美容师`);
      const scopeText = scope.length ? `（${scope.join('、')}）` : '';
      return cond.bound ? `已绑定门店/美容师${scopeText}` : `未绑定门店/美容师${scopeText}`;
    }
    case 'utm':
      return `UTM ${UTM_FIELD_LABEL[cond.field] ?? cond.field} ∈「${cond.values.join('、')}」`;
    case 'createdAt': {
      if (cond.from && cond.to) return `建档时间 ${shortDate(cond.from)}~${shortDate(cond.to)}`;
      if (cond.from) return `建档时间 ≥ ${shortDate(cond.from)}`;
      if (cond.to) return `建档时间 ≤ ${shortDate(cond.to)}`;
      return '建档时间（不限）';
    }
    case 'coupon': {
      const state = COUPON_STATE_LABEL[cond.state] ?? cond.state;
      const tpl = cond.templateIds?.length ? `（${cond.templateIds.length} 个模板）` : '';
      const within = cond.withinDays ? ` 近 ${cond.withinDays} 天` : '';
      return `${state}${tpl}${within}`;
    }
    case 'memberLevel':
      return `会员等级（${cond.levelIds.length} 个等级）`;
    default:
      return JSON.stringify(cond);
  }
}

/** 递归格式化条件组树：AND → 且，OR → 或；子项多于 1 时加括号 */
export function formatRuleNode(node: SegmentRuleNode, depth = 0): string {
  if ('combinator' in node) {
    const sep = node.combinator === 'AND' ? ' 且 ' : ' 或 ';
    const body = node.children.map((c) => formatRuleNode(c, depth + 1)).join(sep);
    return depth === 0 ? body : `（${body}）`;
  }
  return formatCondition(node);
}

/** 任意版本 filterSpec → 条件摘要（列表/详情展示用） */
export function formatSpecSummary(spec: CustomerSegmentSpec | null | undefined): string {
  if (!spec) return '—';
  try {
    return formatRuleNode(normalizeSegmentSpec(spec));
  } catch {
    return '（条件解析失败）';
  }
}

/** 条件组空壳默认值（builder 新建起点） */
export function emptyRoot(): SegmentRuleGroup {
  return { combinator: 'AND', children: [] };
}

/** 新建条件时的默认形状（尽量给合法默认值，未填必填项由 zod 校验提示） */
export function defaultCondition(type: SegmentCondition['type']): SegmentCondition {
  switch (type) {
    case 'tag':
      return { type: 'tag', names: [], match: 'any' };
    case 'purchase':
      return { type: 'purchase', minCount: 1, exclude: false };
    case 'paidAmount':
      return { type: 'paidAmount', minFen: 0 };
    case 'lastActiveWithin':
      return { type: 'lastActiveWithin', days: 30, negate: false };
    case 'gender':
      return { type: 'gender', value: 'FEMALE' };
    case 'pointsBalance':
      return { type: 'pointsBalance', min: 0 };
    case 'totalPaidFen':
      return { type: 'totalPaidFen', min: 0 };
    case 'intentLevel':
      return { type: 'intentLevel', values: [] };
    case 'ownerEmployeeId':
      return { type: 'ownerEmployeeId', employeeId: '' };
    case 'mergeStatus':
      return { type: 'mergeStatus', values: ['MERGED'] };
    case 'keyword':
      return { type: 'keyword', keyword: '' };
    case 'storeBinding':
      return { type: 'storeBinding', bound: true };
    case 'utm':
      return { type: 'utm', field: 'campaign', values: [] };
    case 'createdAt':
      return { type: 'createdAt' };
    case 'coupon':
      return { type: 'coupon', state: 'HELD' };
    case 'memberLevel':
      return { type: 'memberLevel', levelIds: [] };
  }
}

import { Injectable } from '@nestjs/common';
import { SettingsService } from '../../settings/settings.service';

/** 内置默认词表（广告法禁用词 / 医疗功效声明 / 绝对化用语三类样例）；与平台参数配置的词表合并生效 */
const BUILT_IN_BLOCKED_WORDS = [
  '最好',
  '第一',
  '最优',
  '100%',
  '永久',
  '根治',
  '彻底',
  '国家级',
  '治疗',
  '治愈',
  '消炎',
  '抗炎',
  '保证治愈',
];

/**
 * 内置白名单复合词（时序/叙述义，先于黑名单剥除后匹配）。
 * 「第一」的违规形态是绝对化排名宣称（行业第一/销量第一/全网第一，均不含白名单词，
 * 剥除后仍命中拦截）；「第一次回购」「第一步」这类时序义用法不违规，避免裸子串误杀
 * （2026-10-21 内容文案两轮实测：第一次、第一步、第一反应 依次漏网后补齐）。
 * 注意：时序义复合词是开放集合，新增高频用法时在此补词；若误杀持续，长期方案是把
 * 「第一」从内置黑名单移除、交运营在平台参数词表自行配置（产品决策）。
 * 机制硬编码，与黑名单同属内置底线，不设平台参数。
 */
const BUILT_IN_WHITELIST_WORDS = [
  '第一次',
  '第一时间',
  '第一眼',
  '第一口',
  '第一印象',
  '第一人称',
  '第一手',
  '第一步',
  '第一反应',
  '第一波',
  '第一批',
  '第一轮',
  '第一遍',
  '第一版',
  '第一站',
  '第一天',
  '第一单',
  '第一个',
];

export type ComplianceCheckResult = { ok: true } | { ok: false; words: string[] };

/**
 * KF 合规输出红线（机制硬编码，词表可配——PRD P1/P6 平衡）：
 * AI 主回复发送前必过；命中 → 调用方拦截（不发该文本，改发兜底话术并转人工）。
 * 词表 = 内置默认 ∪ 平台参数 KF_COMPLIANCE_BLOCKED_WORDS（一行一词，热生效）；
 * 另有内置白名单复合词（时序义如「第一次」）先剥除后匹配，防裸子串误杀。
 * KF_COMPLIANCE_ENABLED=false 时跳过检查（运营可关，但机制与默认值存在）。
 */
@Injectable()
export class KfComplianceService {
  constructor(private readonly settings: SettingsService) {}

  isEnabled(): boolean {
    return this.settings.get('KF_COMPLIANCE_ENABLED') !== 'false';
  }

  fallbackReply(): string {
    return (
      this.settings.get('KF_COMPLIANCE_FALLBACK_REPLY') ??
      '这个问题我需要为您转接专属顾问确认，稍等哦～'
    );
  }

  /** 子串匹配（大小写不敏感）；返回命中的词（去重，供审计与转人工 reason）。含 KF 总开关判断 */
  check(text: string): ComplianceCheckResult {
    if (!this.isEnabled() || !text) return { ok: true };
    return this.checkWords(text);
  }

  /**
   * 纯词表校验（不含 KF 总开关）：供内容产物等非 KF 链路复用（F10 P2，
   * 调用方自带各自的总开关，如 CONTENT_COMPLIANCE_ENABLED）。
   * 匹配前先剥除内置白名单复合词（大小写不敏感；剥除替换为空格，避免剥除后意外拼接出新命中）。
   */
  checkWords(text: string): ComplianceCheckResult {
    if (!text) return { ok: true };

    const words = this.loadWords();
    const lower = BUILT_IN_WHITELIST_WORDS.reduce(
      (acc, w) => acc.split(w.toLowerCase()).join(' '),
      text.toLowerCase(),
    );
    const hit = new Set<string>();
    for (const w of words) {
      if (lower.includes(w.toLowerCase())) hit.add(w);
    }
    return hit.size === 0 ? { ok: true } : { ok: false, words: [...hit] };
  }

  private loadWords(): string[] {
    const configured = (this.settings.get('KF_COMPLIANCE_BLOCKED_WORDS') ?? '')
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
    return [...new Set([...BUILT_IN_BLOCKED_WORDS, ...configured])];
  }
}

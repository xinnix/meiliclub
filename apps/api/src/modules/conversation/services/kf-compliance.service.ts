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

export type ComplianceCheckResult = { ok: true } | { ok: false; words: string[] };

/**
 * KF 合规输出红线（机制硬编码，词表可配——PRD P1/P6 平衡）：
 * AI 主回复发送前必过；命中 → 调用方拦截（不发该文本，改发兜底话术并转人工）。
 * 词表 = 内置默认 ∪ 平台参数 KF_COMPLIANCE_BLOCKED_WORDS（一行一词，热生效）；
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
   */
  checkWords(text: string): ComplianceCheckResult {
    if (!text) return { ok: true };

    const words = this.loadWords();
    const lower = text.toLowerCase();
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

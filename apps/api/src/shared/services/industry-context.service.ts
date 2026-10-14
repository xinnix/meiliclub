import { Injectable } from '@nestjs/common';
import { SettingsService } from '../../modules/settings/settings.service';

/**
 * 领域可配置包（PRD D11 / vision §25）—— 领域语境层。
 * INDUSTRY_CONTEXT 平台参数 → system prompt 分层拼装中的一段：
 * 骨架（代码，领域中性）→ 领域语境（本服务）→ 知识库检索 → 场景人设（AgentProfile）。
 * 未配置时返回空串，调用方省略该层（prompt 与既有行为逐字节一致）。
 */
@Injectable()
export class IndustryContextService {
  constructor(private readonly settings: SettingsService) {}

  /** 领域语境段（自带 ## 标题，与人设叠加段同构）；未配置返回 '' */
  getSection(): string {
    const ctx = (this.settings.get('INDUSTRY_CONTEXT') ?? '').trim();
    if (!ctx) return '';
    return `## 领域语境（行业包配置，优先遵守）\n${ctx}`;
  }
}

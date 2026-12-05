import { Injectable, Logger } from '@nestjs/common';
import type { AgentProfile } from '@meiliclub/database';
import type { AgentLoopParams, AgentProfileSceneKey } from '@meiliclub/shared';
import { AgentLoopParamsSchema, AgentToolsConfigSchema } from '@meiliclub/shared';
import { PrismaService } from '../../prisma/prisma.service';
import { SettingsService } from '../../modules/settings/settings.service';
import { toThinkingParam } from '../utils/llm-thinking';

/** 连接来源：global = 全局兜底（默认接入行或历史平台参数键）；llm_config = AgentProfile 关联的有效 LlmConfig */
export type LlmConnectionSource = 'global' | 'llm_config';

/** 全局默认连接（resolveDefaultConnection 产物；llmConfigId 命中默认接入行时非空，成本归因落到行级单价） */
export interface LlmDefaultConnection {
  apiUrl: string;
  apiKey: string;
  model: string;
  llmConfigId: string | null;
}

/** AgentResolver 单次解析结果：场景化 LLM 连接与身份配置的统一出口 */
export interface ResolvedAgentLlm {
  sceneKey: AgentProfileSceneKey;
  /** profile 存在且 enabled=true（未 seed / DB 异常 / 停用 → false，即「该场景不使用 AI 配置」） */
  enabled: boolean;
  /** 接入地址/密钥：LlmConfig（启用且三件套齐全）优先，否则全局平台参数；未配置时 undefined，调用方自行降级 */
  apiUrl: string | undefined;
  apiKey: string | undefined;
  /** 模型覆盖链：profile.llmModel > llmConfig.model > 全局 LLM_MODEL > 'deepseek-chat'；恒有值 */
  model: string;
  /** 命中的 LlmConfig id（LLM 用量成本归因用）；source=global 恒 null */
  llmConfigId: string | null;
  /** profile.llmTemperature；null = 未覆盖（调用方用各自场景默认值） */
  temperature: number | null;
  /** toThinkingParam(profile.thinkingEnabled)；null = 不传，跟随模型默认 */
  thinkingParam: { type: 'enabled' | 'disabled' } | null;
  /** 人设叠加段（trim 后非空才有值） */
  personaPrompt: string | undefined;
  /** 兜底模板（trim 后非空才有值；当前仅 welcome_msg 消费） */
  fallbackText: string | undefined;
  /** 工具白名单（profile.tools.allow）；null = 不限（注册表全量，存量行为） */
  toolAllowlist: string[] | null;
  /** 工具循环预算覆盖（profile.loopParams）；null = 场景默认值 */
  loopParams: AgentLoopParams | null;
  /** 原始 profile 行（含停用的也返回），调用方复用可避免二次查询 */
  profile: AgentProfile | null;
  source: LlmConnectionSource;
}

/**
 * 场景化 LLM 解析统一出口（收敛 sales-llm / copilot-llm / welcome-message 三处重复实现）：
 * AgentProfile(sceneKey) 关联的 LlmConfig（启用且配置齐全）优先，无效回落全局平台参数；
 * 模型覆盖链 profile.llmModel > llmConfig.model > 全局 LLM_MODEL > 'deepseek-chat'；
 * profile 停用/缺失/DB 异常 → 整体回落全局（enabled=false）。
 * 本服务不 throw：连接缺失时返回 undefined，降级策略由调用方决定。
 */
@Injectable()
export class AgentResolverService {
  private readonly logger = new Logger(AgentResolverService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
  ) {}

  /**
   * 全局默认连接单源（对话场景兜底链）：
   * 平台参数「对话默认接入」（LLM_DEFAULT_CONFIG_ID → LlmConfig 行）优先，
   * 无效/未选回退历史全局键 LLM_API_URL/KEY/MODEL（deprecated，仅存留兼容，配置入口已从平台参数移除）；
   * 两者皆无 → null（调用方自行降级）。命中默认接入行时 llmConfigId 一并返回（用量成本归因到行级单价）。
   */
  async resolveDefaultConnection(): Promise<LlmDefaultConnection | null> {
    const boundId = this.settings.get('LLM_DEFAULT_CONFIG_ID')?.trim();
    if (boundId) {
      const cfg = await this.prisma.llmConfig
        .findUnique({ where: { id: boundId } })
        .catch(() => null);
      if (cfg?.enabled && cfg.apiUrl && cfg.apiKey && cfg.model) {
        return { apiUrl: cfg.apiUrl, apiKey: cfg.apiKey, model: cfg.model, llmConfigId: cfg.id };
      }
      this.logger.warn(
        `平台参数「对话默认接入」指向的 LLM 接入无效（停用或配置不全），回退历史全局配置: ${boundId}`,
      );
    }
    const apiUrl = this.settings.get('LLM_API_URL');
    const apiKey = this.settings.get('LLM_API_KEY');
    if (apiUrl && apiKey) {
      return {
        apiUrl,
        apiKey,
        model: this.settings.get('LLM_MODEL') ?? 'deepseek-chat',
        llmConfigId: null,
      };
    }
    return null;
  }

  async resolve(sceneKey: AgentProfileSceneKey): Promise<ResolvedAgentLlm> {
    const conn = await this.resolveDefaultConnection();
    const base: ResolvedAgentLlm = {
      sceneKey,
      enabled: false,
      apiUrl: conn?.apiUrl,
      apiKey: conn?.apiKey,
      model: conn?.model ?? 'deepseek-chat',
      llmConfigId: conn?.llmConfigId ?? null,
      temperature: null,
      thinkingParam: null,
      personaPrompt: undefined,
      fallbackText: undefined,
      toolAllowlist: null,
      loopParams: null,
      profile: null,
      source: 'global',
    };

    const profile = await this.prisma.agentProfile
      .findUnique({ where: { sceneKey } })
      .catch(() => null);
    if (!profile?.enabled) return base;

    const toolsParsed = AgentToolsConfigSchema.nullable().safeParse(profile.tools ?? null);
    if (!toolsParsed.success) {
      this.logger.warn(
        `AgentProfile 场景 ${sceneKey} 的 tools 字段不合法，按「不限」处理: ${toolsParsed.error.message.slice(0, 200)}`,
      );
    }
    const loopParsed = AgentLoopParamsSchema.nullable().safeParse(profile.loopParams ?? null);
    if (!loopParsed.success) {
      this.logger.warn(
        `AgentProfile 场景 ${sceneKey} 的 loopParams 字段不合法，按场景默认处理: ${loopParsed.error.message.slice(0, 200)}`,
      );
    }

    const resolved: ResolvedAgentLlm = {
      ...base,
      enabled: true,
      personaPrompt: profile.personaPrompt?.trim() || undefined,
      fallbackText: profile.fallbackText?.trim() || undefined,
      temperature: typeof profile.llmTemperature === 'number' ? profile.llmTemperature : null,
      thinkingParam: toThinkingParam(profile.thinkingEnabled),
      toolAllowlist: toolsParsed.success ? (toolsParsed.data?.allow ?? null) : null,
      loopParams: loopParsed.success ? loopParsed.data : null,
      profile,
    };

    if (profile.llmConfigId) {
      const cfg = await this.prisma.llmConfig
        .findUnique({ where: { id: profile.llmConfigId } })
        .catch(() => null);
      if (cfg?.enabled && cfg.apiUrl && cfg.apiKey && cfg.model) {
        resolved.apiUrl = cfg.apiUrl;
        resolved.apiKey = cfg.apiKey;
        resolved.model = cfg.model;
        resolved.llmConfigId = cfg.id;
        resolved.source = 'llm_config';
      } else {
        this.logger.warn(
          `AgentProfile 场景 ${sceneKey} 关联的 LLM 接入无效（停用或配置不全），回落全局平台参数: llmConfigId=${profile.llmConfigId}`,
        );
      }
    }

    if (profile.llmModel?.trim()) {
      resolved.model = profile.llmModel.trim();
    }

    return resolved;
  }
}

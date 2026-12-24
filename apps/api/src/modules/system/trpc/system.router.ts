import fs from 'node:fs';
import path from 'node:path';
import { TRPCError } from '@trpc/server';
import {
  SETTING_GROUPS,
  SetupConfirmStepInputSchema,
  SetupRunProbeInputSchema,
  applySetupConfirmAction,
  canAccessSetup,
  getSetupStepDef,
} from '@meiliclub/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { isLocalLlmEndpoint, llmEndpointHost } from '../../../shared/utils/llm-endpoint';
import {
  permissionProcedure,
  protectedProcedure,
  getSettingsService,
  getRedisService,
  getWechatService,
  getWecomApiService,
  getItemcodeClientService,
  getStoreLiveCodeBatchService,
  router,
} from '../../../trpc/trpc';
import {
  checkWechatPayPrivateKey,
  resolveFieldOptional,
  type PayMode,
} from '../system-report.util';
import { readSetupState, writeSetupState } from '../setup-state.util';
import { evaluateSetupStatus, loadSetupSnapshot } from '../setup-status.util';
import { getCachedSetupProbes, runSetupProbes, type SetupProbeDeps } from '../setup-probes';

/** 接入指向本机回环地址时的运维警示（仅 API 与模型同机部署时可达，跨机必 fetch failed） */
const localHint = (apiUrl: string) =>
  isLocalLlmEndpoint(apiUrl)
    ? '；⚠ 该接入指向本机地址（localhost），仅模型服务与 API 同机部署时可用'
    : '';

/** 发货信息管理主动探针短缓存（避免重复点击/后续向导轮询反复外呼微信） */
const TRADE_MANAGED_CACHE_MS = 60_000;
let tradeManagedCache: { managed: boolean | null; expiresAt: number; checkedAt: string } | null =
  null;

/** 仅供测试重置探针缓存 */
export function __resetTradeManagedCacheForTest() {
  tradeManagedCache = null;
}

/**
 * 系统体检 router（只读）。
 *
 * 三部分：
 * - infra：数据库 / Redis 连通性
 * - groups：基于 SETTING_GROUPS 逐字段的存在性检查（值永不回传，仅 已配置/缺失 + 来源）
 * - checks：跨字段业务约束（支付 AppID 一致性、密钥文件、LLM 就绪、侧边栏白名单等）
 */
export const systemRouter = router({
  report: permissionProcedure('system', 'read').query(async ({ ctx }) => {
    const settings = getSettingsService();
    const val = (key: string) => settings.get(key)?.trim() || '';

    const [database, redis] = await Promise.all([checkDatabase(ctx.prisma), checkRedis()]);

    const payMode: PayMode = val('WX_PAY_MODE').toLowerCase() === 'partner' ? 'partner' : 'direct';
    const optionalCtx = { payMode, aibotEnabled: val('AIBOT_ENABLED') === 'true' };

    const groups = SETTING_GROUPS.map((g) => {
      const fields = g.fields
        .filter((f) => !f.derivedOnly) // 派生字段由 PUBLIC_API_URL 自动生成，无需手配
        .map((f) => ({
          key: f.key,
          label: f.label,
          configured: !!val(f.key),
          source: settings.getSource(f.key),
          isSecret: !!f.isSecret,
          optional: resolveFieldOptional(g.key, f.key, f.optional, optionalCtx),
          help: f.help,
        }));
      return {
        key: g.key,
        label: g.label,
        description: g.description,
        guideLabel: g.guideLabel,
        guideUrl: g.guideUrl,
        kind: g.kind,
        fields,
        // 仅统计必填缺失；可选项有内置默认行为，不告警
        missingCount: fields.filter((f) => !f.configured && !f.optional).length,
      };
    });

    const checks = await buildConstraintChecks(ctx.prisma, val);

    return {
      checkedAt: new Date().toISOString(),
      settingsVersion: settings.getVersion(),
      infra: { database, redis },
      groups,
      checks,
    };
  }),

  /**
   * 主动探测小程序「发货信息管理」是否已开通（外呼微信 is_trade_managed，带 60s 短缓存）。
   * 不放进被动体检 report：全新部署未配置小程序凭据时该查询必然失败，被动体检会误报红标。
   */
  probeTradeManaged: permissionProcedure('system', 'read').mutation(async () => {
    const now = Date.now();
    if (tradeManagedCache && tradeManagedCache.expiresAt > now) {
      return {
        ok: tradeManagedCache.managed === true,
        managed: tradeManagedCache.managed,
        cached: true,
        checkedAt: tradeManagedCache.checkedAt,
        message: tradeManagedMessage(tradeManagedCache.managed),
      };
    }
    let managed: boolean | null;
    try {
      managed = await getWechatService().isTradeManaged();
    } catch {
      managed = null;
    }
    const checkedAt = new Date().toISOString();
    tradeManagedCache = { managed, expiresAt: now + TRADE_MANAGED_CACHE_MS, checkedAt };
    return {
      ok: managed === true,
      managed,
      cached: false,
      checkedAt,
      message: tradeManagedMessage(managed),
    };
  }),

  // ─── 系统初始化设置引导（Setup Wizard）──────────────────────────────
  // 业务完成态 100% 实时派生（读 SystemSetting / 关键表行数 / 就绪态 / 文件存在），不落库；
  // 仅 UX 确认/跳过态存 SystemSetting 单条 JSON key（SETUP_WIZARD_STATE），零新表零迁移。

  /**
   * 被动引导状态：毫秒级、绝不外呼外部服务。
   * 探针缓存命中仅作诊断展示（probe_failed 覆盖），不主动刷新。
   */
  setupStatus: protectedProcedure.query(async ({ ctx }) => {
    assertSetupAccess(ctx.user);
    const settings = getSettingsService();
    const state = readSetupState(settings);
    const val = (key: string) => (settings.get(key) ?? '').trim();
    const snapshot = await loadSetupSnapshot({
      prisma: ctx.prisma,
      val,
      pingRedis: () => getRedisService().ping(),
      getPreflight: () => getStoreLiveCodeBatchService().preflight(),
      coverExists: defaultCardCoverExists,
    });
    const settingsVersion = settings.getVersion();
    const probes = getCachedSetupProbes(settingsVersion);
    return evaluateSetupStatus({
      snapshot,
      val,
      state,
      probes,
      settingsVersion,
    });
  }),

  /**
   * 主动外呼探针：仅在用户显式点击时执行（验签 + 时钟偏移、14 项 scope 无副作用探活、
   * 企微/小程序 token、LLM 模型列表与最小对话等）；结果带短缓存。
   */
  runSetupProbe: protectedProcedure
    .input(SetupRunProbeInputSchema)
    .mutation(async ({ ctx, input }) => {
      assertSetupAccess(ctx.user);
      const def = getSetupStepDef(input.stepKey);
      if (!def) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: `未知初始化步骤: ${input.stepKey}` });
      }
      const definedProbes = def.probes ?? [];
      if (definedProbes.length === 0) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: `步骤 ${def.key} 没有可执行的探针` });
      }
      if (input.probeKey && !definedProbes.includes(input.probeKey)) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: `探针 ${input.probeKey} 不属于步骤 ${def.key}`,
        });
      }
      const settings = getSettingsService();
      const deps: SetupProbeDeps = {
        prisma: ctx.prisma,
        settings,
        wechat: getWechatService() as unknown as SetupProbeDeps['wechat'],
        wecomApi: getWecomApiService() as unknown as SetupProbeDeps['wecomApi'],
        itemcodeClient: getItemcodeClientService() as unknown as SetupProbeDeps['itemcodeClient'],
        preflight: () => getStoreLiveCodeBatchService().preflight(),
      };
      const results = await runSetupProbes({
        stepDef: def,
        probeKeys: input.probeKey ? [input.probeKey] : undefined,
        deps,
      });
      return {
        stepKey: def.key,
        settingsVersion: settings.getVersion(),
        results,
      };
    }),

  /** 写入引导 UX 态：人工确认 / 跳过 / 取消跳过 / 标记全部完成 */
  confirmSetupStep: protectedProcedure
    .input(SetupConfirmStepInputSchema)
    .mutation(async ({ ctx, input }) => {
      assertSetupAccess(ctx.user);
      const settings = getSettingsService();
      const state = readSetupState(settings);
      if (input.action !== 'complete') {
        const def = getSetupStepDef(input.stepKey ?? '');
        if (!def) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: `未知初始化步骤: ${input.stepKey ?? ''}`,
          });
        }
        if (input.action === 'confirm_manual' && !def.manual) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: `步骤 ${def.key} 不是人工确认步骤` });
        }
        if (input.action === 'skip' && !def.skippable) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: `步骤 ${def.key} 不可跳过` });
        }
      }
      const next = applySetupConfirmAction(state, input.action, {
        stepKey: input.stepKey,
        userId: (ctx.user as any)?.id ?? null,
      });
      await writeSetupState(ctx.prisma as any, settings, next);
      return { success: true as const, state: next };
    }),
});

function assertSetupAccess(user: unknown): void {
  if (canAccessSetup(user as any)) return;
  throw new TRPCError({
    code: 'FORBIDDEN',
    message: '缺少初始化引导访问权限（需超级管理员或系统/配置相关只读权限）',
  });
}

/** 默认欢迎卡片封面是否存在：优先静态托管目录（UPLOAD_PATH/images），回落源码 assets 目录 */
export function defaultCardCoverExists(): boolean {
  const uploadPath = process.env.UPLOAD_PATH || path.resolve(process.cwd(), 'uploads');
  const candidates = [
    path.resolve(uploadPath, 'images/default-card-cover.png'),
    path.resolve(process.cwd(), 'assets/default-card-cover.png'),
    path.resolve(__dirname, '../../../assets/default-card-cover.png'),
  ];
  return candidates.some((p) => {
    try {
      return fs.existsSync(p);
    } catch {
      return false;
    }
  });
}

function tradeManagedMessage(managed: boolean | null): string {
  if (managed === true) return '已开通，订单发货信息可正常上报';
  if (managed === false) {
    return '小程序未开通发货信息管理，实物交易订单将无法结算；请到微信小程序后台完成交易结算管理确认';
  }
  return '无法查询（检查 WX_APP_ID/SECRET 配置与网络）';
}

async function checkDatabase(prisma: PrismaService) {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return { ok: true, message: '连接正常' };
  } catch (e: any) {
    return { ok: false, message: `连接失败：${e?.message ?? e}` };
  }
}

async function checkRedis() {
  try {
    const ok = await getRedisService().ping();
    return {
      ok,
      message: ok ? '连接正常' : '未连接（分布式锁/缓存不可用，支付与客服功能可能受影响）',
    };
  } catch {
    return { ok: false, message: '未连接（分布式锁/缓存不可用，支付与客服功能可能受影响）' };
  }
}

export async function buildConstraintChecks(prisma: PrismaService, val: (key: string) => string) {
  const checks: Array<{ key: string; label: string; ok: boolean; message: string }> = [];

  // 支付 AppID 必须与小程序 AppID 一致（JSAPI 下单绑定约束，商家部署最常踩的坑）。
  // partner 模式方式 B 以 sub_appid 调起支付，故比对 sub_appid；方式 A 仍比对 sp_appid
  const partnerPay = val('WX_PAY_MODE').toLowerCase() === 'partner';
  const wepayAppId = val('WX_PAY_APP_ID');
  const payAppIdForMini = partnerPay ? val('WX_PAY_SUB_APP_ID') || wepayAppId : wepayAppId;
  const miniAppId = val('WX_APP_ID');
  const bothConfigured = !!payAppIdForMini && !!miniAppId;
  checks.push({
    key: 'wepay_appid_match',
    label: partnerPay
      ? '支付 AppID（sp/sub）与小程序 AppID 一致'
      : '支付 AppID 与小程序 AppID 一致',
    ok: bothConfigured && payAppIdForMini === miniAppId,
    message: !bothConfigured
      ? '需先配置 WX_PAY_APP_ID 与 WX_APP_ID 后才能校验'
      : payAppIdForMini === miniAppId
        ? '一致'
        : 'JSAPI 支付要求两者一致；不一致时小程序下单会失败',
  });

  // 支付商户私钥：PEM 内容或文件路径二选一。partner 模式复用服务商凭据
  const privateKeyCheck = checkWechatPayPrivateKey(
    partnerPay
      ? {
          payMode: 'partner',
          pem: val('WX_PAY_SP_PRIVATE_KEY_PEM'),
          filePath: val('WX_PAY_SP_PRIVATE_KEY_PATH'),
        }
      : {
          payMode: 'direct',
          pem: val('WX_PAY_PRIVATE_KEY_PEM'),
          filePath: val('WX_PAY_PRIVATE_KEY_PATH'),
        },
  );
  checks.push({
    key: 'wepay_private_key',
    label: partnerPay ? '服务商私钥已配置' : '支付商户私钥已配置',
    ok: privateKeyCheck.configured,
    message: privateKeyCheck.configured ? '已配置' : privateKeyCheck.message,
  });
  // 私钥解析校验（canParsePrivateKey）：仅在已填写私钥来源时暴露，便于运维/向导直接看到 PEM 能否解析
  if (privateKeyCheck.configured) {
    checks.push({
      key: 'wepay_private_key_parse',
      label: partnerPay ? '服务商私钥 PEM 可解析' : '支付商户私钥 PEM 可解析',
      ok: privateKeyCheck.ok,
      message: privateKeyCheck.message,
    });
  }

  // 支付公钥/平台证书：新版微信支付必需。partner 模式复用服务商凭据
  const hasPublicKey = partnerPay
    ? !!(
        val('WX_PAY_SP_PUBLIC_KEY_PEM') ||
        val('WX_PAY_SP_PUBLIC_KEY_PATH') ||
        val('WX_PAY_SP_PUBLIC_KEY_ID')
      )
    : !!(
        val('WX_PAY_PUBLIC_KEY_PEM') ||
        val('WX_PAY_PUBLIC_KEY_PATH') ||
        val('WX_PAY_PUBLIC_KEY_ID')
      );
  checks.push({
    key: 'wepay_public_key',
    label: partnerPay ? '服务商支付公钥/平台证书已配置' : '支付公钥/平台证书已配置',
    ok: hasPublicKey,
    message: hasPublicKey
      ? '已配置'
      : partnerPay
        ? '需配置服务商微信支付公钥（WX_PAY_SP_PUBLIC_KEY_ID / PEM 内容 / 路径）'
        : '需配置微信支付公钥（ID 或 pem 内容/路径）',
  });

  // partner 模式：服务商收款链路凭据完整性（sp_mchid + 特约商户号 + APIv3 密钥 + 证书序列号）
  if (partnerPay) {
    const spMchId = val('WX_PAY_SP_MCH_ID');
    const subMchId = val('WX_PAY_SUB_MCH_ID');
    const partnerReady = !!(
      wepayAppId &&
      spMchId &&
      subMchId &&
      val('WX_PAY_SP_API_KEY') &&
      val('WX_PAY_SP_SERIAL_NO')
    );
    checks.push({
      key: 'wepay_partner_credentials',
      label: '服务商模式支付凭据完整',
      ok: partnerReady,
      message: partnerReady
        ? `服务商号 ${spMchId} → 特约商户 ${subMchId}`
        : 'partner 模式需配置 WX_PAY_APP_ID、WX_PAY_SUB_MCH_ID 以及服务商 WX_PAY_SP_MCH_ID / WX_PAY_SP_API_KEY / WX_PAY_SP_SERIAL_NO（平台参数 → 微信支付（服务商））',
    });
  }

  // 门店独立收款（WX_PAY_COLLECT_MODE=STORE）：仅 partner 模式生效，提示运营前置条件
  if (val('WX_PAY_COLLECT_MODE').toUpperCase() === 'STORE') {
    checks.push({
      key: 'wepay_collect_mode_store',
      label: '门店独立收款（STORE）前置条件',
      ok: partnerPay,
      message: partnerPay
        ? 'STORE 模式：归属独立主体门店的订单由门店特约商户号收款；门店须已 apply4sub 进件并加入连锁品牌工具箱 + 品牌/经销商已开「同意分账回退」'
        : 'WX_PAY_COLLECT_MODE=STORE 但 WX_PAY_MODE≠partner，将按 BRAND 处理并记告警；请先切换服务商模式',
    });
  }

  // LLM 就绪：KF 自动接待与侧边栏 Copilot 的前置。
  // 对话默认接入（平台参数 → AI 参数选定 LlmConfig）优先；未选时回退历史全局键（兼容存量部署）
  const defaultLlmId = val('LLM_DEFAULT_CONFIG_ID');
  let llmReady = false;
  let llmMessage: string;
  if (defaultLlmId) {
    const cfg = await prisma.llmConfig
      .findUnique({ where: { id: defaultLlmId } })
      .catch(() => null);
    llmReady = !!(cfg?.enabled && cfg.apiUrl && cfg.apiKey && cfg.model);
    llmMessage = llmReady
      ? `已就绪（对话默认接入：${cfg!.name} → ${llmEndpointHost(cfg!.apiUrl)}）${localHint(cfg!.apiUrl)}`
      : '「对话默认接入」指向的接入已停用或配置不全，请在「系统设置 → LLM 接入」检查该接入，或在 平台参数 → AI 参数 重新选择';
  } else {
    llmReady = !!(val('LLM_API_KEY') && val('LLM_API_URL') && val('LLM_MODEL'));
    llmMessage = llmReady
      ? `已就绪（走历史全局配置 → ${llmEndpointHost(val('LLM_API_URL'))}；建议在 平台参数 → AI 参数 选择「对话默认接入」完成收敛）`
      : 'LLM 未配置：先在「系统设置 → LLM 接入」添加接入，再到 平台参数 → AI 参数 选为「对话默认接入」，否则客服自动回复与侧边栏生成不可用';
  }
  checks.push({
    key: 'llm_ready',
    label: 'AI 能力（LLM）配置完整',
    ok: llmReady,
    message: llmMessage,
  });

  // 公网 API 地址：回调、JS-SDK 签名、OAuth 的前提
  const publicApiUrl = val('PUBLIC_API_URL');
  checks.push({
    key: 'public_api_url',
    label: '公网 API 地址为 https',
    ok: publicApiUrl.startsWith('https://'),
    message: publicApiUrl
      ? publicApiUrl.startsWith('https://')
        ? '已配置 https'
        : '微信回调与 JS-SDK 签名要求 https'
      : '未配置 PUBLIC_API_URL',
  });

  // 向量检索（Embedding）：向量接入（平台参数选定 LlmConfig）优先，历史全局键兼容；全空 = 纯关键词模式
  const embedBoundId = val('EMBEDDING_LLM_CONFIG_ID');
  let embedOk: boolean;
  let embedMessage: string;
  if (embedBoundId) {
    const cfg = await prisma.llmConfig
      .findUnique({ where: { id: embedBoundId } })
      .catch(() => null);
    embedOk = !!(cfg?.enabled && cfg.apiUrl && cfg.apiKey);
    embedMessage = embedOk
      ? `已配置（向量接入：${cfg!.name} → ${llmEndpointHost(cfg!.apiUrl)}，模型 ${val('EMBEDDING_MODEL') || cfg!.model}）${localHint(cfg!.apiUrl)}，知识库启用向量+关键词双轨检索`
      : '「向量接入」指向的接入已停用或缺少地址/密钥，请在「系统设置 → LLM 接入」检查该接入，或在 平台参数 → AI 参数 重新选择';
  } else {
    const embedUrl = val('EMBEDDING_API_URL');
    const embedKey = val('EMBEDDING_API_KEY');
    const embedModel = val('EMBEDDING_MODEL');
    const embedConfigured = [embedUrl, embedKey, embedModel].filter(Boolean).length;
    embedOk = embedConfigured === 0 || embedConfigured === 3;
    embedMessage =
      embedConfigured === 0
        ? '未配置（当前为纯关键词检索模式，知识库仍可用；可在 平台参数 → AI 参数 选「向量接入」启用双轨）'
        : embedConfigured === 3
          ? '已配置（历史全局配置，建议在 平台参数 → AI 参数 选择「向量接入」完成收敛），知识库启用向量+关键词双轨检索'
          : '历史 EMBEDDING_API_URL / API_KEY / MODEL 需同时配置；建议改为在 平台参数 → AI 参数 直接选择「向量接入」';
  }
  checks.push({
    key: 'embedding_config',
    label: '向量检索（Embedding）配置',
    ok: embedOk,
    message: embedMessage,
  });

  // 侧边栏接待白名单：Member OAuth 登录依赖
  // 侧边栏登录资格：在职员工即有权（2026-11-19 白名单退役，Employee.isActive 单源）
  try {
    const employees = await prisma.employee.count({
      where: { isActive: true, wecomUserid: { not: '' } },
    });
    checks.push({
      key: 'sidebar_employees',
      label: '在职员工可登录侧边栏',
      ok: employees > 0,
      message:
        employees > 0
          ? `已有 ${employees} 名在职员工可登录侧边栏（员工管理「下线」即失权）`
          : '无在职员工——请在员工管理添加或从企微同步，否则无人可登录侧边栏',
    });
  } catch {
    checks.push({
      key: 'sidebar_employees',
      label: '在职员工可登录侧边栏',
      ok: false,
      message: '无法读取员工数据',
    });
  }

  // 发货信息管理（isTradeManaged）为主动外呼探测，已拆到 system.probeTradeManaged，
  // 不放进被动体检（未配置小程序凭据的全新部署会误报红标）。

  return checks;
}

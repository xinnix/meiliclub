import { SETTING_GROUPS } from '@wesale/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  permissionProcedure,
  getSettingsService,
  getRedisService,
  getWechatService,
  router,
} from '../../../trpc/trpc';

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

    const groups = SETTING_GROUPS.map((g) => {
      const fields = g.fields
        .filter((f) => !f.derivedOnly) // 派生字段由 PUBLIC_API_URL 自动生成，无需手配
        .map((f) => ({
          key: f.key,
          label: f.label,
          configured: !!val(f.key),
          source: settings.getSource(f.key),
          isSecret: !!f.isSecret,
          optional: !!f.optional,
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
});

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

async function buildConstraintChecks(prisma: PrismaService, val: (key: string) => string) {
  const checks: Array<{ key: string; label: string; ok: boolean; message: string }> = [];

  // 支付 AppID 必须等于小程序 AppID（JSAPI 下单绑定约束，商家部署最常踩的坑）
  const wepayAppId = val('WX_PAY_APP_ID');
  const miniAppId = val('WX_APP_ID');
  const bothConfigured = !!wepayAppId && !!miniAppId;
  checks.push({
    key: 'wepay_appid_match',
    label: '支付 AppID 与小程序 AppID 一致',
    ok: bothConfigured && wepayAppId === miniAppId,
    message: !bothConfigured
      ? '需先配置 WX_PAY_APP_ID 与 WX_APP_ID 后才能校验'
      : wepayAppId === miniAppId
        ? '一致'
        : 'JSAPI 支付要求两者一致；不一致时小程序下单会失败',
  });

  // 支付商户私钥：PEM 内容或文件路径二选一
  const hasPrivateKey = !!(val('WX_PAY_PRIVATE_KEY_PEM') || val('WX_PAY_PRIVATE_KEY_PATH'));
  checks.push({
    key: 'wepay_private_key',
    label: '支付商户私钥已配置',
    ok: hasPrivateKey,
    message: hasPrivateKey ? '已配置' : '需配置商户私钥（apiclient_key.pem 内容或路径）',
  });

  // 支付公钥/平台证书：新版微信支付必需
  const hasPublicKey = !!(
    val('WX_PAY_PUBLIC_KEY_PEM') ||
    val('WX_PAY_PUBLIC_KEY_PATH') ||
    val('WX_PAY_PUBLIC_KEY_ID')
  );
  checks.push({
    key: 'wepay_public_key',
    label: '支付公钥/平台证书已配置',
    ok: hasPublicKey,
    message: hasPublicKey ? '已配置' : '需配置微信支付公钥（ID 或 pem 内容/路径）',
  });

  // LLM 就绪：KF 自动接待与侧边栏 Copilot 的前置
  const llmReady = !!(val('LLM_API_KEY') && val('LLM_API_URL') && val('LLM_MODEL'));
  checks.push({
    key: 'llm_ready',
    label: 'AI 能力（LLM）配置完整',
    ok: llmReady,
    message: llmReady
      ? '已就绪'
      : 'LLM_API_URL / LLM_API_KEY / LLM_MODEL 需全部配置，否则客服自动回复与侧边栏生成不可用',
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

  // 向量检索（Embedding）：全 optional —— 未配 = 纯关键词模式；配了一半 = 提示补全
  const embedUrl = val('EMBEDDING_API_URL');
  const embedKey = val('EMBEDDING_API_KEY');
  const embedModel = val('EMBEDDING_MODEL');
  const embedConfigured = [embedUrl, embedKey, embedModel].filter(Boolean).length;
  checks.push({
    key: 'embedding_config',
    label: '向量检索（Embedding）配置',
    ok: embedConfigured === 0 || embedConfigured === 3,
    message:
      embedConfigured === 0
        ? '未配置（当前为纯关键词检索模式，知识库仍可用）'
        : embedConfigured === 3
          ? '已配置，知识库启用向量+关键词双轨检索'
          : 'EMBEDDING_API_URL / API_KEY / MODEL 需同时配置（或全部留空用纯关键词模式）',
  });

  // 侧边栏接待白名单：Member OAuth 登录依赖
  try {
    const wecomConfig = await prisma.wecomConfig.findFirst({ where: { isActive: true } });
    const whitelist = Array.isArray(wecomConfig?.memberUserids)
      ? (wecomConfig!.memberUserids as unknown[]).length
      : 0;
    checks.push({
      key: 'sidebar_whitelist',
      label: '侧边栏接待白名单非空',
      ok: whitelist > 0,
      message:
        whitelist > 0
          ? `已配置 ${whitelist} 名接待成员`
          : '需在企业微信应用配置中填写接待成员白名单，否则销售无法登录侧边栏',
    });
  } catch {
    checks.push({
      key: 'sidebar_whitelist',
      label: '侧边栏接待白名单非空',
      ok: false,
      message: '无法读取企业微信应用配置',
    });
  }

  // 发货信息管理：自营类小程序实物交易需在微信侧录入发货信息，未开通会持续收到违规提醒且资金冻结
  try {
    const managed = await getWechatService().isTradeManaged();
    checks.push({
      key: 'wechat_trade_managed',
      label: '微信发货信息管理已开通',
      ok: managed === true,
      message:
        managed === true
          ? '已开通，订单发货信息可正常上报'
          : managed === false
            ? '小程序未开通发货信息管理，实物交易订单将无法结算；请到微信小程序后台完成交易结算管理确认'
            : '无法查询（检查 WX_APP_ID/SECRET 配置与网络）',
    });
  } catch {
    checks.push({
      key: 'wechat_trade_managed',
      label: '微信发货信息管理已开通',
      ok: false,
      message: 'WechatService 未就绪，无法查询',
    });
  }

  return checks;
}

import { z } from 'zod';

// ============================================
// 平台参数配置（SystemSetting）—— 前后端共享的字段目录
//
// key 与环境变量同名；读取优先级：数据库 SystemSetting → 环境变量 → 派生值。
// 元数据只定义在这里（SSOT），数据库只存 key/value/group/isSecret。
// ============================================

/**
 * 字段输入控件类型（前端渲染依据）：
 * text=单行文本 / secret=密码框 / textarea=多行文本 /
 * boolean=开关（值序列化为 'true'/'false' 字符串存 DB） / number=数字输入（字符串模式）。
 * 带 options 的字段渲染为下拉，与 type 正交。
 */
export type SettingFieldType = 'text' | 'secret' | 'textarea' | 'boolean' | 'number';

export interface SettingFieldDef {
  /** 与环境变量同名，如 WX_APP_SECRET */
  key: string;
  label: string;
  type: SettingFieldType;
  /** 敏感值：接口脱敏、表单留空表示不修改 */
  isSecret: boolean;
  /** 可选配置：留空时有内置默认行为（体检页灰色显示，不计入缺失） */
  optional?: boolean;
  /** 仅展示，由 PUBLIC_API_URL 派生（如支付回调 URL），无需手填 */
  derivedOnly?: boolean;
  /** 保存后需重启 API 才生效（如 AIBOT_* 长连接配置），UI 据此显著提示 */
  requiresRestart?: boolean;
  /**
   * 未设置时的生效默认值（boolean/number 字段展示用）。
   * 仅驱动前端展示（Switch 默认态、InputNumber placeholder），后端 get() 逻辑不受影响——
   * 各消费点的真实默认以代码为准，此处须与其保持一致。
   */
  defaultValue?: string;
  /** 枚举取值：配置后前端渲染为下拉选项而非输入框 */
  options?: { label: string; value: string }[];
  /**
   * 动态下拉：后端组装读取视图时按来源填充 options（前端渲染机制与静态 options 相同）。
   * 当前仅 'llmConfig' = LLM 接入记录（label = name（model），停用项带「已停用」后缀）。
   */
  optionsFrom?: 'llmConfig';
  help?: string;
  placeholder?: string;
}

/**
 * 配置域：平台参数按「谁负责改」的粒度分权。
 * 权限 = `setting:<domain>:read` / `setting:<domain>:update`。
 */
export type SettingDomain =
  | 'base'
  | 'channel'
  | 'payment'
  | 'ai'
  | 'kf'
  | 'rules'
  | 'itemcode'
  | 'masterdata';

export const SETTING_DOMAIN_LABELS: Record<SettingDomain, string> = {
  base: '基础设施',
  channel: '渠道凭据',
  payment: '支付设置',
  ai: 'AI 能力',
  kf: '微信客服',
  rules: '业务规则',
  itemcode: '一物一码中台',
  masterdata: '主数据托管模式',
};

/**
 * 参数性质：与配置域（权限维度）正交的展示维度。
 *   system   = 部署配置：接入凭据/地址类，一次配好不再动，缺失会阻断功能（体检强告警）
 *   business = 运营配置：文案/开关/阈值类，随业务口径调整，大多有默认值（体检弱提示）
 * 组是原子单位——每组只归一类，禁止同一组跨两类展示（setMany 按组运作）。
 */
export type SettingKind = 'system' | 'business';

export const SETTING_KIND_LABELS: Record<SettingKind, string> = {
  system: '系统参数',
  business: '业务参数',
};

export interface SettingGroupDef {
  key: string;
  /** 所属配置域，决定读写权限（setting:<domain>:read|update） */
  domain: SettingDomain;
  /** 参数性质（系统/业务），驱动平台参数页 Tab 与体检页分区 */
  kind: SettingKind;
  label: string;
  description: string;
  /** 第三方平台申请入口（外链） */
  guideLabel?: string;
  guideUrl?: string;
  fields: SettingFieldDef[];
}

/** 全局低库存预警阈值（SystemSetting KV；商品级 lowStockThreshold 为空时生效，默认 5） */
export const INVENTORY_LOW_STOCK_THRESHOLD_KEY = 'INVENTORY_LOW_STOCK_THRESHOLD';
export const INVENTORY_LOW_STOCK_THRESHOLD_DEFAULT = 5;

export const SETTING_GROUPS: SettingGroupDef[] = [
  {
    key: 'base',
    domain: 'base',
    kind: 'system',
    label: '基础',
    description: '公网地址等基础参数，用于派生各类回调 URL',
    fields: [
      {
        key: 'PUBLIC_API_URL',
        label: '公网 API 地址',
        type: 'text',
        isSecret: false,
        help: 'API 的公网 origin（https://api.example.com，不带 /api 后缀）。支付/侧边栏回调 URL 将据此自动生成；微信回调也以此为准，须为 HTTPS 域名',
        placeholder: 'https://api.example.com',
      },
      {
        key: 'SERVER_URL',
        label: '文件访问地址前缀',
        type: 'text',
        isSecret: false,
        help: '本地存储时生成的文件访问 URL 前缀，默认与公网 API 地址相同',
        derivedOnly: true,
      },
      {
        key: 'PUBLIC_SCAN_BASE_URL',
        label: '区域码落地页地址',
        type: 'text',
        isSecret: false,
        help: '区域码二维码指向的扫码 H5 落地页域名（https://scan.example.com，完整 origin 不带路径）。URL 直接烧进二维码物料，投放前务必确认；未配置时回退公网 API 地址',
        placeholder: 'https://meiliclub.classmaster.cn',
      },
    ],
  },
  {
    key: 'miniapp',
    domain: 'channel',
    kind: 'system',
    label: '微信小程序',
    description: '小程序登录、获取手机号、小程序码',
    guideLabel: '微信公众平台',
    guideUrl: 'https://mp.weixin.qq.com',
    fields: [
      {
        key: 'WX_APP_ID',
        label: 'AppID',
        type: 'text',
        isSecret: false,
        help: '小程序后台「开发管理 → 开发设置」获取；须同时在微信后台配置服务器域名（request 合法域名包含 API 地址）',
      },
      {
        key: 'WX_APP_SECRET',
        label: 'AppSecret',
        type: 'secret',
        isSecret: true,
        help: '小程序后台「开发管理 → 开发设置」生成',
      },
      {
        key: 'SUBSCRIBE_TMPL_COUPON',
        label: '订阅消息模板 ID：券到账提醒',
        type: 'text',
        isSecret: false,
        optional: true,
        help: '小程序订阅消息一次性模板（thing1=券名、time2=到期日期）的模板 ID；留空=整链路静默跳过（通知只走 KF 卡片 + 进站弹窗）。小程序后台「功能 → 订阅消息」申请后填入即生效，零发版',
      },
    ],
  },
  {
    key: 'itemcode',
    domain: 'itemcode',
    kind: 'system',
    label: '一物一码中台',
    description:
      '与罗丽芬一物一码系统（luolifen-mono）的服务端对接凭据：签名调 /open/mall/* 开放接口，同步经销商/门店/美容师/产品字典。凭据由一物一码后台按品牌签发',
    fields: [
      {
        key: 'ITEMCODE_API_URL',
        label: '中台 API 地址',
        type: 'text',
        isSecret: false,
        help: '一物一码 server 的 origin（如 https://itemcode.example.com，不带路径）；接口前缀 /open/mall/*',
        placeholder: 'https://itemcode.example.com',
      },
      {
        key: 'ITEMCODE_APP_ID',
        label: '对接 AppId',
        type: 'text',
        isSecret: false,
        help: '一物一码后台为本品牌商城签发的开放通道 AppId（凭据一品牌一套，绑定品牌）',
      },
      {
        key: 'ITEMCODE_APP_SECRET',
        label: '对接 AppSecret',
        type: 'secret',
        isSecret: true,
        help: '与 AppId 成对签发，用于 HMAC-SHA256 请求签名；只在服务端使用，永不回传',
      },
      {
        key: 'ITEMCODE_BRAND_ID',
        label: '本部署品牌 ID',
        type: 'text',
        isSecret: false,
        optional: true,
        help: '本部署对应品牌在一物一码的数字 id（如 1）。验真/核销前用于品牌校验（凭据品牌 ≠ 码品牌即拒发分），扫码领积分（A-P1）启用',
      },
      {
        key: 'ITEMCODE_ENABLED',
        label: '对接开关',
        type: 'boolean',
        defaultValue: 'false',
        isSecret: false,
        optional: true,
        help: 'true = 启用字典同步与开放接口调用；默认关闭时定时任务跳过、出站调用直接拒绝。改后即生效（无需重启）',
      },
      {
        key: 'ITEMCODE_DEFAULT_BUY_MULTIPLIER',
        label: '默认购买积分倍率',
        type: 'text',
        isSecret: false,
        optional: true,
        help: '未归类产品的顾客领取积分 = 售价 × 此倍率（如 0.05 = 售价的 5%，四舍五入取整）。留空按 0 处理（不发积分）；已归类产品按其类别的倍率',
      },
      {
        key: 'ITEMCODE_DEFAULT_SALE_MULTIPLIER',
        label: '默认销售积分倍率',
        type: 'text',
        isSecret: false,
        optional: true,
        help: '未归类产品的美容师销售积分 = 售价 × 此倍率。留空按 0 处理（不发积分）；已归类产品按其类别的倍率',
      },
    ],
  },
  {
    key: 'growth',
    domain: 'rules',
    kind: 'business',
    label: '会员成长值',
    description: '消费金额 → 成长值的换算策略；等级门槛在「会员等级」页配置',
    fields: [
      {
        key: 'GROWTH_VALUE_PER_YUAN',
        label: '成长值换算比例',
        type: 'number',
        isSecret: false,
        defaultValue: '1',
        optional: true,
        help: '1 元实付 = N 成长值。调整后仅对新发生的订单生效（流水按发生时比例记账）；兑换单不发成长值',
        placeholder: '1',
      },
    ],
  },
  {
    key: 'inventory',
    domain: 'rules',
    kind: 'business',
    label: '库存管理',
    description: '商城商品库存预警口径；商品级阈值在商品编辑中单独配置，留空则走此全局默认',
    fields: [
      {
        key: 'INVENTORY_LOW_STOCK_THRESHOLD',
        label: '低库存预警阈值',
        type: 'number',
        isSecret: false,
        defaultValue: '5',
        optional: true,
        help: `全局低库存预警阈值（正整数，默认 ${INVENTORY_LOW_STOCK_THRESHOLD_DEFAULT}）：商品未单独配置阈值时，库存 > 0 且 ≤ 该值即标记为低库存；商品级 lowStockThreshold 优先`,
        placeholder: String(INVENTORY_LOW_STOCK_THRESHOLD_DEFAULT),
      },
    ],
  },
  {
    key: 'notify',
    domain: 'rules',
    kind: 'business',
    label: '员工通知推送',
    description:
      '员工端企微应用消息推送模式、开关与跳转小程序配置（通知中心）；仅影响站外推送，不影响业务数据',
    fields: [
      {
        key: 'NOTIFY_WECOM_DELIVERY_MODE',
        label: '企微通知投递模式',
        type: 'text',
        isSecret: false,
        optional: true,
        defaultValue: 'direct',
        options: [
          { label: '直连本品牌企微应用（direct，默认）', value: 'direct' },
          { label: '经中台集团企微应用统一推送（mono，多品牌推荐）', value: 'mono' },
        ],
        help: 'direct（默认）由本品牌企微自建应用直接发送（供单品牌或 weSale 独立部署）；mono 经中台集团企微应用统一发送（供罗丽芬多品牌部署，需一物一码对接启用且凭据勾选 write:staff_notify）',
      },
      {
        key: 'NOTIFY_BRAND_NAME',
        label: '通知卡片品牌来源名',
        type: 'text',
        isSecret: false,
        optional: true,
        placeholder: '例如：美丽俱乐部',
        help: 'mono 推送模式下展示在企微模板卡片来源栏（source.desc，最多 12 字）用于区分来源品牌；留空则不显示',
      },
      {
        key: 'NOTIFY_BEAUTICIAN_BOUND_ENABLED',
        label: '新顾客绑定通知',
        type: 'boolean',
        isSecret: false,
        defaultValue: 'true',
        optional: true,
        help: '开启后顾客在企微添加美容师（channel.beautician_bound）时向该美容师推送一条企微应用消息卡片；关闭则不推送也不落通知记录',
      },
      {
        key: 'NOTIFY_BEAUTICIAN_SWITCH_SKIPPED_ENABLED',
        label: '绑定未切换提醒通知',
        type: 'boolean',
        isSecret: false,
        defaultValue: 'true',
        optional: true,
        help: '开启后顾客跨店扫码添加美容师但因换绑次数已用完未切换（channel.beautician_switch_skipped）时，向本次接待美容师推送一条企微应用消息卡片；关闭则不推送也不落通知记录',
      },
      {
        key: 'NOTIFY_STAFF_MINIAPP_APPID',
        label: '员工端小程序 AppID',
        type: 'text',
        isSecret: false,
        defaultValue: 'wx379969ae538733fc',
        optional: true,
        help: '通知卡片点击跳转的员工端小程序（staffapp）AppID；留空默认 wx379969ae538733fc。direct 模式下须已关联到本品牌企微自建应用；多品牌场景（mono 模式）下员工登录、首次 OAuth2 授权与统一员工通知由中台集团企微应用承载，须在中台集团自建应用关联该小程序，否则报 90206/90207 invalid miniprogram appid（此时通知会降级纯文本发送并在通知记录标红，修复后点重试可重发卡片）',
      },
      {
        key: 'NOTIFY_PROFIT_SHARING_ENABLED',
        label: '分账记账通知',
        type: 'boolean',
        isSecret: false,
        defaultValue: 'true',
        optional: true,
        help: '开启后分账记账（STAFF.PROFIT_SHARING_RECORDED）向受益方经销商/门店/美容师推送企微应用消息卡片；留空默认开启，仅显式关闭（false）时停推',
      },
      {
        key: 'NOTIFY_ACQUISITION_QUOTA_ENABLED',
        label: '获客助手额度告警通知',
        type: 'boolean',
        isSecret: false,
        defaultValue: 'true',
        optional: true,
        help: '开启后获客助手额度告警（balance_low / balance_exhausted / quota_expire_soon / balance_increased）推送到「经营日报推送目标」同一接收人；留空默认开启，仅显式关闭（false）时停推',
      },
      {
        key: 'NOTIFY_ACQUISITION_LINK_ENABLED',
        label: '获客链接失效通知',
        type: 'boolean',
        isSecret: false,
        defaultValue: 'true',
        optional: true,
        help: '开启后获客链接失效事件（link_unavailable / delete_link）推送到「经营日报推送目标」同一接收人；留空默认开启，仅显式关闭（false）时停推',
      },
    ],
  },
  {
    key: 'wepay',
    domain: 'payment',
    kind: 'system',
    label: '微信支付',
    description:
      'JSAPI 支付与退款（商户平台 APIv3）。接入模式 direct（直连普通商户，默认）与 partner（微信支付普通服务商）二选一：direct 填本组直连商户凭据；partner 直接复用下方「微信支付（服务商）」组的 WX_PAY_SP_* 凭据，无需重复填写直连商户号 / APIv3 密钥 / 证书。订单收款主体由分账规则的「资金进入主体（payeeType）」按商品/类目命中决定（仅 partner 模式生效），不再使用全局收款方开关',
    guideLabel: '微信支付商户平台',
    guideUrl: 'https://pay.weixin.qq.com',
    fields: [
      {
        key: 'WX_PAY_MODE',
        label: '支付接入模式',
        type: 'text',
        isSecret: false,
        optional: true,
        defaultValue: 'direct',
        options: [
          { label: '直连普通商户（direct）', value: 'direct' },
          { label: '微信支付服务商模式（partner）', value: 'partner' },
        ],
        help: '默认 direct（存量部署零改动）。partner=服务商模式，复用「微信支付（服务商）」组的 WX_PAY_SP_* 凭据；下单/退款/回调验签均以服务商身份进行',
        placeholder: 'direct',
      },
      {
        key: 'WX_PAY_APP_ID',
        label: '支付 AppID',
        type: 'text',
        isSecret: false,
        help: '必须与小程序 AppID 一致（商户平台已绑定）；partner 模式作为 sp_appid',
      },
      {
        key: 'WX_PAY_SUB_MCH_ID',
        label: '特约商户号（partner 必填）',
        type: 'text',
        isSecret: false,
        optional: true,
        help: 'partner 模式必填：普通服务商分账模式下为收款子商户号（sub_mchid，单一下级子商户）；开启连锁品牌分账后为品牌主商户号（brand_mchid），同时是品牌收款/未命中规则/回落时的收款方。分账规则声明 STORE 且归属门店为已进件的独立主体时改由门店特约商户号收款（仅连锁品牌分账）。direct 模式留空',
      },
      {
        key: 'WX_PAY_SUB_APP_ID',
        label: '特约子商户 AppID（选填）',
        type: 'text',
        isSecret: false,
        optional: true,
        help: '仅 partner 模式方式 B（>5 品牌、子商户绑定独立 AppID）填写。留空 = 方式 A：直接用 WX_PAY_APP_ID 作为 sp_appid，下单传 payer.sp_openid',
      },
      {
        key: 'WX_PAY_BRAND_SHARING_ENABLED',
        label: '连锁品牌分账（品牌分账）',
        type: 'boolean',
        isSecret: false,
        defaultValue: 'false',
        optional: true,
        help: '仅 WX_PAY_MODE=partner 时生效。关闭（默认）= 普通服务商分账（/v3/profitsharing/*），无需 WX_PAY_SP_BRAND_MCH_NAME；开启 = 连锁品牌分账（/v3/brand/profitsharing/*），开启后必填 WX_PAY_SP_BRAND_MCH_NAME（品牌（服务商）商户全称）与 WX_PAY_SUB_MCH_ID（品牌主商户号 brand_mchid）',
      },
      {
        key: 'PROFIT_SHARING_FEE_BPS',
        label: '分账手续费率（bps）',
        type: 'number',
        isSecret: false,
        defaultValue: '60',
        optional: true,
        help: '分账手续费率（基点 bps，0–10000 整数）：60 = 0.6%，0 = 不收手续费；按算账基数四舍五入扣除手续费后再按规则比例分配（到店券单同样扣费）。影响所有分账记账流水（含普通订单与到店券单），每次记账快照当时费率、不重算历史流水（存量流水手续费默认 0）；账面记账不依赖 PROFIT_SHARING_ENABLED，direct / partner 两种支付模式均生效',
        placeholder: '60',
      },
      {
        key: 'WX_PAY_MCH_ID',
        label: '商户号',
        type: 'text',
        isSecret: false,
        help: '直连商户凭据（direct 模式必填）：仅 WX_PAY_MODE=direct 时生效；partner 模式复用「微信支付（服务商）」组的 WX_PAY_SP_MCH_ID',
      },
      {
        key: 'WX_PAY_API_KEY',
        label: 'APIv3 密钥',
        type: 'secret',
        isSecret: true,
        help: '直连商户凭据：商户平台「账户中心 → API 安全」设置，用于回调报文解密',
      },
      {
        key: 'WX_PAY_SERIAL_NO',
        label: '商户证书序列号',
        type: 'text',
        isSecret: false,
        help: '直连商户凭据：商户平台「API 安全」查看',
      },
      {
        key: 'WX_PAY_PRIVATE_KEY_PEM',
        label: '商户私钥（apiclient_key.pem 内容）',
        type: 'textarea',
        isSecret: true,
        help: '下载商户证书后，用文本编辑器打开 apiclient_key.pem，全选复制粘贴到这里（推荐，免拷贝文件到服务器）。须粘贴完整多行 PEM（即 apiclient_key.pem 原文）；单行 \\n 转义或外层引号会被自动修正，但推荐直接贴原文。与下方私钥路径二选一，此处优先',
        placeholder: '-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----',
      },
      {
        key: 'WX_PAY_PUBLIC_KEY_ID',
        label: '微信支付公钥 ID',
        type: 'text',
        isSecret: false,
        help: '商户平台「API 安全 → 微信支付公钥」查看，格式 PUB_KEY_ID_...',
      },
      {
        key: 'WX_PAY_PUBLIC_KEY_PEM',
        label: '微信支付公钥（pem 内容）',
        type: 'textarea',
        isSecret: true,
        help: '同上，粘贴「微信支付公钥」pem 文件的完整多行内容（公钥原文）；单行 \\n 转义或外层引号会被自动修正，但推荐直接贴原文。与下方公钥路径二选一，此处优先',
        placeholder: '-----BEGIN PUBLIC KEY-----\n...\n-----END PUBLIC KEY-----',
      },
      {
        key: 'WX_PAY_NOTIFY_URL',
        label: '支付回调 URL（自动生成）',
        type: 'text',
        isSecret: false,
        derivedOnly: true,
        help: '由公网 API 地址自动派生，须可在商户平台访问',
      },
      {
        key: 'WX_PAY_REFUND_NOTIFY_URL',
        label: '退款回调 URL（自动生成）',
        type: 'text',
        isSecret: false,
        derivedOnly: true,
      },
      {
        key: 'WX_PAY_PRIVATE_KEY_PATH',
        label: '商户私钥文件路径（兼容）',
        type: 'text',
        isSecret: false,
        optional: true,
        help: '仅兼容旧部署或调试用：容器内路径（如 /app/certs/apiclient_key.pem）。已粘贴 PEM 内容时忽略此项',
      },
      {
        key: 'WX_PAY_PUBLIC_KEY_PATH',
        label: '微信支付公钥文件路径（兼容）',
        type: 'text',
        isSecret: false,
        optional: true,
        help: '仅兼容旧部署或调试用：已粘贴 PEM 内容时忽略此项',
      },
      {
        key: 'WX_PAY_SANDBOX',
        label: '沙箱模式',
        type: 'boolean',
        defaultValue: 'false',
        isSecret: false,
        help: '仅兼容旧部署或调试用：true=沙箱环境，false 或留空=正式环境',
        optional: true,
      },
    ],
  },
  {
    key: 'wepay_sp',
    domain: 'payment',
    kind: 'system',
    label: '微信支付（服务商）',
    description:
      '服务商凭据与特约商户进件参数：门店/经销商进件与分账，以及 WX_PAY_MODE=partner 时的支付/退款/回调验签（直接复用本组 WX_PAY_SP_* 凭据，无需重复填写直连 WX_PAY_MCH_ID / WX_PAY_API_KEY / 证书），与上方直连商户号相互独立。配套的敏感信息加密密钥 MERCHANT_SENSITIVE_KEY 走环境变量（不进库）',
    guideLabel: '微信支付商户平台（服务商）',
    guideUrl: 'https://pay.weixin.qq.com',
    fields: [
      {
        key: 'WX_PAY_SP_MCH_ID',
        label: '服务商商户号',
        type: 'text',
        isSecret: false,
        help: '普通服务商商户号（与直连 WX_PAY_MCH_ID 不是同一个号）',
      },
      {
        key: 'WX_PAY_SP_API_KEY',
        label: 'APIv3 密钥',
        type: 'secret',
        isSecret: true,
        help: '服务商商户号的 APIv3 密钥（回调解密用）',
      },
      {
        key: 'WX_PAY_SP_SERIAL_NO',
        label: '商户 API 证书序列号',
        type: 'text',
        isSecret: false,
      },
      {
        key: 'WX_PAY_SP_PRIVATE_KEY_PEM',
        label: '商户私钥 PEM',
        type: 'secret',
        isSecret: true,
        help: '粘贴服务商 apiclient_key.pem 原文（推荐）；须粘贴完整多行 PEM，单行 \\n 转义或外层引号会被自动修正，但推荐直接贴原文；与路径二选一，内容优先',
      },
      {
        key: 'WX_PAY_SP_PUBLIC_KEY_ID',
        label: '微信支付公钥 ID',
        type: 'text',
        isSecret: false,
        help: '公钥模式（推荐）：PUB_KEY_ID_ 开头；同时用于进件敏感字段加密',
      },
      {
        key: 'WX_PAY_SP_PUBLIC_KEY_PEM',
        label: '微信支付公钥 PEM',
        type: 'secret',
        isSecret: true,
        help: '粘贴微信支付公钥完整多行内容（原文）；单行 \\n 转义或外层引号会被自动修正，但推荐直接贴原文；与路径二选一，内容优先',
      },
      {
        key: 'WX_PAY_SP_PRIVATE_KEY_PATH',
        label: '商户私钥文件路径（兼容）',
        type: 'text',
        isSecret: false,
        optional: true,
        help: '仅兼容旧部署或调试用：已粘贴 PEM 内容时忽略此项',
      },
      {
        key: 'WX_PAY_SP_PUBLIC_KEY_PATH',
        label: '微信支付公钥文件路径（兼容）',
        type: 'text',
        isSecret: false,
        optional: true,
        help: '仅兼容旧部署或调试用：已粘贴 PEM 内容时忽略此项',
      },
      {
        key: 'WX_PAY_SP_BRAND_MCH_NAME',
        label: '品牌（服务商）商户全称',
        type: 'text',
        isSecret: false,
        help: '开启连锁品牌分账（WX_PAY_BRAND_SHARING_ENABLED=true）时必填：品牌子公司商户全称（与 WX_PAY_SUB_MCH_ID 一致），连锁品牌分账添加接收方 / 请求分账时须与微信登记全称一致；普通服务商分账模式无需填写',
        optional: true,
      },
      {
        key: 'MERCHANT_SETTLEMENT_ID',
        label: '进件结算规则 ID',
        type: 'text',
        isSecret: false,
        help: '特约商户进件的 settlement_id，按「微信支付结算规则 ID」表选美妆零售类目；未配置时进件不可提交',
        optional: true,
      },
      {
        key: 'MERCHANT_QUALIFICATION_TYPE',
        label: '进件所属行业类目',
        type: 'text',
        isSecret: false,
        help: 'qualification_type，须与结算规则 ID 匹配（如「零售/百货」）',
        optional: true,
      },
      {
        key: 'WX_PAY_SP_NOTIFY_URL',
        label: '进件状态回调 URL（自动生成）',
        type: 'text',
        isSecret: false,
        derivedOnly: true,
      },
    ],
  },
  {
    key: 'wecom',
    domain: 'channel',
    kind: 'system',
    label: '企业微信（主应用）',
    description:
      '本组为品牌运营应用（侧边栏、微信客服、活码/群码/获客链接、欢迎语、群发/朋友圈、经营洞察机器人）的收发凭据：Secret 用于发消息（活码、群发、JS-SDK、员工同步、KF 转接通知），回调 Token/EncodingAESKey 用于统一回调 URL（/api/wecom/callback）的收消息验签（同时接收自建应用事件与微信客服 kf_msg_or_event）。微信客服的 Secret / 回调 Token / EncodingAESKey 及侧边栏 Secret 留空即自动复用主应用配置。多品牌场景下员工登录、首次 OAuth2 授权与统一员工通知由中台集团企微应用承载',
    guideLabel: '企业微信管理后台',
    guideUrl: 'https://work.weixin.qq.com',
    fields: [
      {
        key: 'WX_WORK_CORP_ID',
        label: '企业 ID（CorpID）',
        type: 'text',
        isSecret: false,
        help: '「我的企业 → 企业信息」页最下方；用于企微 API 调用与消息回调解密校验',
      },
      {
        key: 'WX_WORK_SECRET',
        label: '主应用 Secret',
        type: 'secret',
        isSecret: true,
        help: '自建应用详情页的 Secret（发应用消息、活码、JS-SDK 用）',
      },
      {
        key: 'WX_WORK_AGENT_ID',
        label: 'AgentId',
        type: 'text',
        isSecret: false,
        help: '自建应用详情页的 AgentId',
      },
      {
        key: 'WX_WORK_CALLBACK_TOKEN',
        label: '回调 Token（收消息验签）',
        type: 'secret',
        isSecret: true,
        help: '企微后台「应用管理 → 自建应用 → 接收消息 → 设置API接收」页生成的 Token，填写统一回调 URL（/api/wecom/callback）并勾选「微信客服消息和事件」及所需客户联系事件；留空则沿用原有回调配置（存量部署无需重填）',
      },
      {
        key: 'WX_WORK_CALLBACK_AES_KEY',
        label: '回调 EncodingAESKey',
        type: 'secret',
        isSecret: true,
        help: '同上，回调消息的加密密钥（与 Token 同页生成）。留空则沿用原有回调配置',
      },
      {
        key: 'WX_WORK_CONTACT_CARD_USERID',
        label: '人工接待成员 UserID',
        type: 'text',
        isSecret: false,
        help: '客服转人工时推送的企微成员名片 userid（组织配置，非凭据）；留空则不推送名片',
        optional: true,
      },
      {
        key: 'WX_WORK_STAFF_DEPARTMENT_ID',
        label: '品牌总部部门 ID',
        type: 'text',
        isSecret: false,
        help: '企微组织同步的根部门 ID（企微管理后台 → 通讯录 → 部门详情），员工管理页「从企微同步」与每日定时任务都从这里往下拉取该部门及其全部下级子部门（若填企微根部门即全量组织架构）；自建应用「可见范围」必须包含该部门及要同步的下级部门',
      },
      {
        key: 'WECOM_ORG_SYNC_ENABLED',
        label: '企微组织每日自动同步（应急开关）',
        type: 'boolean',
        defaultValue: 'false',
        isSecret: false,
        optional: true,
        help: '员工/组织主数据已由 Mono 统一推送（org.projection），默认关闭；仅应急兼容时设为 true 才执行每日 03:10 企微组织同步定时任务。员工管理页「从企微同步」手动按钮不受此开关限制，随时可补跑',
      },
    ],
  },
  {
    key: 'kf_access',
    domain: 'kf',
    kind: 'system',
    label: '微信客服接入',
    description:
      '微信客服接入与入口配置：请在企微后台「应用管理 → 微信客服 → API」中 ①「可调用接口的应用」勾选主自建应用、②「通过API管理微信客服账号 · 企业内部开发」将对应品牌客服账号绑定给该自建应用；回调在主自建应用「应用管理 → 自建应用 → 接收消息 → 设置API接收」填写统一回调 URL（/api/wecom/callback）并勾选「微信客服消息和事件」。本组 Secret 与回调 Token/EncodingAESKey 常规留空即可（自动复用主应用配置），仅旧独立版微信客服后台（kf.weixin.qq.com）需要单独填写',
    guideLabel: '微信客服官网',
    guideUrl: 'https://kf.weixin.qq.com',
    fields: [
      {
        key: 'WX_WORK_KF_SECRET',
        label: '客服应用 Secret',
        type: 'secret',
        isSecret: true,
        help: '微信客服应用的 Secret。单自建应用部署常规留空即可——自动复用主应用 Secret；仅当企微后台把微信客服配为独立应用时才单独填写',
      },
      {
        key: 'WX_WORK_KF_TOKEN',
        label: '客服回调 Token',
        type: 'secret',
        isSecret: true,
        help: '常规留空即可——自动复用主应用回调 Token（统一回调 URL 为 /api/wecom/callback）。仅旧独立版微信客服后台（kf.weixin.qq.com）使用兼容端点 /api/wechat-kf/callback 时才单独填写',
      },
      {
        key: 'WX_WORK_KF_ENCODING_AES_KEY',
        label: '客服回调 EncodingAESKey',
        type: 'secret',
        isSecret: true,
        help: '常规留空即可——自动复用主应用回调 EncodingAESKey；仅旧独立版微信客服后台单独配置回调时填写',
      },
      {
        key: 'WX_WORK_KF_OPEN_KFID',
        label: '默认客服账号 ID',
        type: 'text',
        isSecret: false,
        optional: true,
        help: '可选。正式回调流程从消息中自动获取，一般无需填写',
      },
      {
        key: 'WX_WORK_KF_ENTRY_URL',
        label: '小程序客服入口链接',
        type: 'text',
        isSecret: false,
        help: '微信客服后台生成的客服链接（小程序拉起客服会话用）；留空则用上方默认客服账号 ID 向企微自动换取客服链接',
        placeholder: 'https://work.weixin.qq.com/kfid/kfXXXXXX',
        optional: true,
      },
    ],
  },
  {
    key: 'kf_strategy',
    domain: 'kf',
    kind: 'business',
    label: '接待策略与流转',
    description:
      '接待流程开关与阈值（防抖、会话轮转、意图路由、转人工、回收），随业务口径调整；话术文案见「欢迎语与话术」组',
    fields: [
      {
        key: 'KF_DEBOUNCE_MS',
        label: '自动回复防抖（毫秒）',
        type: 'number',
        defaultValue: '3000',
        isSecret: false,
        help: '客户连续发消息时合并处理，默认 3000',
        optional: true,
      },
      {
        key: 'KF_SESSION_TTL_MINUTES',
        label: '会话过期时长（分钟）',
        type: 'number',
        defaultValue: '720',
        isSecret: false,
        help: '超过该时长未活跃的客户再发消息时重置为新一轮（状态/轮次/企微引导机会），默认 720（12 小时）',
        optional: true,
      },
      {
        key: 'KF_ESCALATE_TURN_THRESHOLD',
        label: '专属顾问兜底轮次',
        type: 'number',
        defaultValue: '20',
        isSecret: false,
        help: '单次会话内客户消息达到该轮数时兜底推送专属顾问名片（引导以 AI 意图判断为主，此为防漏判兜底），默认 20',
        optional: true,
      },
      {
        key: 'KF_INTENT_ROUTING_ENABLED',
        label: '意图路由开关',
        type: 'boolean',
        defaultValue: 'true',
        isSecret: false,
        help: 'AI 接待先做意图识别再分发（闲聊→固定话术/购买→产品卡/售后→转人工/咨询→知识库）。填 false 关闭意图路由，回退为单次生成全流程；留空或其他值默认开启',
        optional: true,
      },
      {
        key: 'KF_QUERY_FIX_ENABLED',
        label: '检索查询改写开关',
        type: 'boolean',
        defaultValue: 'false',
        isSecret: false,
        help: 'true = 知识库检索前用 LLM 把客户最新消息改写成独立检索 query（消解指代、去寒暄，多轮对话检索增益）；失败自动降级原文。仅 CONSULT/SALES 生成路径生效，每次会额外增加一次 LLM 调用',
        optional: true,
      },
      {
        key: 'KF_AFTERSALE_TRANSFER',
        label: '售后强制转接待',
        type: 'boolean',
        defaultValue: 'false',
        isSecret: false,
        help: '售后/投诉意图是否强制真转接待（填 true 强制；默认知会归属顾问、AI 继续服务）。仅影响有归属顾问的客户，无归属客户始终走真转接待',
        optional: true,
      },
      {
        key: 'KF_POOL_RETAIN_ENABLED',
        label: '排队前挽留',
        type: 'boolean',
        defaultValue: 'true',
        isSecret: false,
        help: '转人工时无具体顾问可转（全部不在线）→ 首次不进待接入池，先挽留客户让 AI 继续服务，24h 内再次触发升级才真转排队；填 false 关闭（一律直接排队）。合规拦截与售后强制转接待不受此开关影响，永远真转',
        optional: true,
      },
      {
        key: 'KF_ESCALATION_NOTIFY_ENABLED',
        label: '升级转接通知开关',
        type: 'boolean',
        defaultValue: 'true',
        isSecret: false,
        help: '客服升级转接成功后，给目标顾问发企微应用消息（客户名+升级原因+诉求摘要）。填 false 关闭，留空默认开启',
        optional: true,
      },
      {
        key: 'KF_ESCALATION_NOTIFY_TEMPLATE',
        label: '升级转接通知模板',
        type: 'textarea',
        isSecret: false,
        help: '升级通知卡片描述模板（点击卡片展开的正文；卡片标题由系统生成，含转接分类）。支持占位符 {{nickname}}（客户昵称）/ {{reason}}（升级原因）/ {{summary}}（诉求摘要）/ {{category}}（转接分类）；留空用内置默认文案。未配置「侧边栏 H5 地址」时降级为纯文本通知',
        optional: true,
      },
      {
        key: 'KF_TOOLS_ENABLED',
        label: '顾客自助查询工具开关',
        type: 'boolean',
        defaultValue: 'true',
        isSecret: false,
        help: 'AI 接待开启顾客数据查询工具（查自己的订单/物流/积分/消费，仅限本人）。填 false 关闭工具循环，回退单次生成；留空或其他值默认开启',
        optional: true,
      },
      {
        key: 'KF_HUMAN_IDLE_RECLAIM_MINUTES',
        label: '人工无响应回收（分钟）',
        type: 'number',
        defaultValue: '10',
        isSecret: false,
        help: '转人工后顾问超过该分钟数未回复，顾客再发消息时自动切回 AI 接待并发提示语（默认 10；填 0 关闭回收）。人工接待中的会话需顾问主动结束或超时回收，顾客关闭聊天窗口不会结束会话',
        optional: true,
      },
      {
        key: 'LLM_MAX_HISTORY_MESSAGES',
        label: '历史消息条数',
        type: 'number',
        defaultValue: '20',
        isSecret: false,
        help: '客服接待注入上下文的最大历史条数，默认 20',
        optional: true,
      },
      {
        key: 'LLM_SYSTEM_PROMPT_OVERRIDE',
        label: '系统提示词覆盖',
        type: 'textarea',
        isSecret: false,
        help: '可选。整段替换客服接待提示词；建议改用「AI 配置」页的 KF 接待人设（叠加式，不会破坏回复协议）——本项仅在 AI 配置未设人设时生效',
        optional: true,
      },
    ],
  },
  {
    key: 'kf_reply',
    domain: 'kf',
    kind: 'business',
    label: '欢迎语与话术',
    description: '各触点欢迎语与场景固定回复文案；留空用内置默认文案',
    fields: [
      {
        key: 'WX_WORK_KF_WELCOME',
        label: '智能客服欢迎语',
        type: 'textarea',
        isSecret: false,
        help: '小程序「在线咨询」引导页顶部欢迎语；留空用小程序内置默认文案',
        optional: true,
      },
      {
        key: 'KF_ENTER_WELCOME_ENABLED',
        label: '进会话欢迎语开关',
        type: 'boolean',
        defaultValue: 'true',
        isSecret: false,
        help: '客户进入微信客服会话时自动发送能力介绍欢迎语（可查订单/积分/消费、解答产品问题）。填 false 关闭，留空或其他值默认开启',
        optional: true,
      },
      {
        key: 'KF_ENTER_WELCOME_MODE',
        label: '欢迎语重发口径',
        type: 'text',
        isSecret: false,
        options: [
          { label: '每次进入会话都发（默认）', value: 'every' },
          { label: '每个会话生命周期仅发一次', value: 'session' },
        ],
        help: 'every = 每次进入会话都发（默认）；session = 每个会话生命周期只发一次（会话过期重置后可再发），用于防频繁进出骚扰',
        optional: true,
      },
      {
        key: 'KF_ENTER_WELCOME_TEXT',
        label: '进会话欢迎语文案',
        type: 'textarea',
        isSecret: false,
        help: '客户进入客服会话时发送的能力介绍欢迎语；留空用内置默认文案（注意：与「智能客服欢迎语」不同，那条是小程序咨询引导页顶部文案）',
        optional: true,
      },
      {
        key: 'KF_PRODUCT_CARD_GUIDE',
        label: '产品卡引导语',
        type: 'textarea',
        isSecret: false,
        help: '意图识别为「购买意向」时随产品卡片发送的引导话术；留空用内置默认文案',
        optional: true,
      },
      {
        key: 'KF_OFF_TOPIC_REPLY',
        label: '无关话题固定回复',
        type: 'textarea',
        isSecret: false,
        help: '意图识别为「与业务无关」时回复的固定话术；留空用内置默认文案',
        optional: true,
      },
      {
        key: 'KF_ESCALATE_REPLY',
        label: '转人工固定话术',
        type: 'textarea',
        isSecret: false,
        help: '意图识别为「售后/未知」转人工时回复的固定话术；留空用内置默认文案',
        optional: true,
      },
      {
        key: 'KF_ADVISOR_NOTIFY_REPLY',
        label: '顾问知会话术',
        type: 'textarea',
        isSecret: false,
        help: '升级目标为客户的归属顾问时（不转接待、AI 继续服务，仅派单通知顾问跟进）回复的话术；支持占位符 {name}（顾问姓名）；留空用内置默认文案',
        optional: true,
      },
      {
        key: 'KF_POOL_RETAIN_REPLY',
        label: '排队挽留话术',
        type: 'textarea',
        isSecret: false,
        help: '排队前挽留场景回复的固定话术；留空用内置默认文案',
        optional: true,
      },
      {
        key: 'KF_RECLAIM_REPLY',
        label: 'AI 回收提示语',
        type: 'textarea',
        isSecret: false,
        help: '人工无响应回收切回 AI 时发送的提示话术；留空用内置默认文案',
        optional: true,
      },
      {
        key: 'KF_UPGRADE_WORDING',
        label: '升级服务推荐语',
        type: 'text',
        isSecret: false,
        help: '转人工时调「升级服务」为客户指定专属专员，随附的推荐语（如「你好，我是你的专属服务专员」）；留空则不传推荐语。注意：该专员须先在企微「微信客服 → 升级服务」中配置，否则接口返回 95021',
        optional: true,
      },
      {
        key: 'WX_WORK_KF_AUTO_REPLY',
        label: 'AI 失败兜底话术',
        type: 'textarea',
        isSecret: false,
        help: '模型调用失败时回复客户的话术；留空用内置默认文案',
        optional: true,
      },
    ],
  },
  {
    key: 'kf_guide',
    domain: 'kf',
    kind: 'business',
    label: '企微活码引导',
    description:
      '客服欢迎语与升级挽留话术后追加门店活码图片卡，引导顾客添加企微美容师（触点归一 B3）',
    fields: [
      {
        key: 'KF_GUIDE_LIVECODE_ENABLED',
        label: '活码引导开关',
        type: 'boolean',
        defaultValue: 'true',
        isSecret: false,
        optional: true,
        help: '客服欢迎语/升级挽留话术后追加活码引导（引导句 + 门店活码图片，客户长按识别添加企微）。填 false 关闭（回到纯话术现行为）；留空或其他值默认开启',
      },
      {
        key: 'KF_GUIDE_LIVECODE_URL',
        label: '全局默认活码图片',
        type: 'text',
        isSecret: false,
        optional: true,
        help: '全局兜底活码二维码图片 URL：顾客无归属门店活码（无归属销售/门店未绑活码/活码停用）时使用；留空且无归属活码时只发文本引导。优先级：归属销售门店活码 > 此处全局默认',
      },
      {
        key: 'KF_GUIDE_LIVECODE_TEXT',
        label: '活码引导话术',
        type: 'textarea',
        isSecret: false,
        optional: true,
        help: '随活码图片一起发送的引导句（拼在欢迎语/挽留话术之后）；留空用内置默认文案。发送前过合规红线检查',
      },
    ],
  },
  {
    key: 'kf_compliance',
    domain: 'kf',
    kind: 'business',
    label: '合规红线',
    description: 'AI 回复发送前的禁用词检查（输出红线机制，建议保持开启）',
    fields: [
      {
        key: 'KF_COMPLIANCE_ENABLED',
        label: '合规红线开关',
        type: 'boolean',
        defaultValue: 'true',
        isSecret: false,
        optional: true,
        help: 'AI 回复发送前的禁用词检查总开关（默认开启）。命中违规词 → 不发送该回复，改发兜底话术并转人工。这是输出红线机制，建议保持开启',
      },
      {
        key: 'KF_COMPLIANCE_BLOCKED_WORDS',
        label: '合规禁用词表',
        type: 'textarea',
        isSecret: false,
        optional: true,
        help: '一行一词。命中即拦截（子串匹配，大小写不敏感）。内置默认覆盖广告法禁用词/医疗功效声明/绝对化用语三类；此处配置与内置默认合并生效。内置白名单会先剥除时序义复合词（如「第一次」）再匹配，避免误拦；排名义宣称（如「行业第一」）仍会拦截',
      },
      {
        key: 'KF_COMPLIANCE_FALLBACK_REPLY',
        label: '合规拦截兜底话术',
        type: 'textarea',
        isSecret: false,
        optional: true,
        help: '回复命中禁用词被拦截时，向顾客发送的替代话术（随后转人工）。留空用内置默认',
      },
    ],
  },
  {
    key: 'kf_media',
    domain: 'kf',
    kind: 'business',
    label: '媒体回执',
    description: '顾客发图片/语音/视频/文件时的自动回执确认，消灭媒体消息静默',
    fields: [
      {
        key: 'KF_MEDIA_REPLY_ENABLED',
        label: '多媒体回执开关',
        type: 'boolean',
        defaultValue: 'true',
        isSecret: false,
        help: '顾客发图片/语音/视频/文件时自动回执确认话术，消灭媒体消息静默（纯文本反馈零模型成本；纯媒体批回执、图文混合批由 AI 正常回复）。填 false 关闭（回到静默落库）；留空或其他值默认开启',
        optional: true,
      },
      {
        key: 'KF_MEDIA_ACK_TEXT_IMAGE',
        label: '图片回执话术',
        type: 'textarea',
        isSecret: false,
        help: '顾客发图片且未附文字时回复的话术；留空用内置默认文案。建议保持「引导补充文字描述」型措辞——理解层开启前后该话术都真实',
        optional: true,
      },
      {
        key: 'KF_MEDIA_ACK_TEXT_VOICE',
        label: '语音回执话术',
        type: 'textarea',
        isSecret: false,
        help: '顾客发语音时回复的话术；留空用内置默认文案',
        optional: true,
      },
      {
        key: 'KF_MEDIA_ACK_TEXT_VIDEO',
        label: '视频回执话术',
        type: 'textarea',
        isSecret: false,
        help: '顾客发视频时回复的话术；留空用内置默认文案',
        optional: true,
      },
      {
        key: 'KF_MEDIA_ACK_TEXT_FILE',
        label: '文件回执话术',
        type: 'textarea',
        isSecret: false,
        help: '顾客发文件时回复的话术；留空用内置默认文案',
        optional: true,
      },
      {
        key: 'KF_MEDIA_UNDERSTAND_ENABLED',
        label: '媒体理解总开关',
        type: 'boolean',
        defaultValue: 'false',
        isSecret: false,
        help: 'L2+L3：下载落盘 + 语音转写/图片描述总闸（默认关闭，真机验证后开启）。开启时落库媒体行置 PENDING 进入异步管线；关闭只影响新消息，回执 ACK 不受此开关影响',
        optional: true,
      },
      {
        key: 'KF_MEDIA_UNDERSTAND_TYPES',
        label: '理解类型白名单',
        type: 'text',
        defaultValue: 'image,voice',
        isSecret: false,
        help: '逗号分隔：image/voice（video/file 二期前恒落盘停 DOWNLOADED 无推理）。白名单外的媒体类型仍落盘，仅 SKIPPED 跳过理解',
        optional: true,
      },
      {
        key: 'KF_MEDIA_FALLBACK_REPLY',
        label: '理解失败引导话术',
        type: 'textarea',
        isSecret: false,
        help: '纯媒体批全部理解失败/过期，或配额超限/白名单外时补发的引导话术；留空用内置默认文案',
        optional: true,
      },
      {
        key: 'KF_MEDIA_QUOTA_SESSION_DAILY',
        label: '单会话理解配额（次/日）',
        type: 'number',
        defaultValue: '10',
        isSecret: false,
        help: '单会话单日理解次数上限，超限 SKIPPED（ACK 照发，补发一条引导话术防无限等待）',
        optional: true,
      },
      {
        key: 'KF_MEDIA_QUOTA_GLOBAL_DAILY',
        label: '全局理解熔断（次/日）',
        type: 'number',
        defaultValue: '500',
        isSecret: false,
        help: '全局单日理解次数熔断（Redis INCR 近似计数），超限当日 SKIPPED。防失速封顶，非精确计费',
        optional: true,
      },
    ],
  },
  {
    key: 'sidebar',
    domain: 'channel',
    kind: 'system',
    label: '企微侧边栏',
    description:
      '客户联系应用凭据：侧边栏 OAuth 登录 + 客户关系 API；在职员工即可登录侧边栏（员工管理「下线」即失权），无需另行配置白名单',
    guideLabel: '企业微信管理后台',
    guideUrl: 'https://work.weixin.qq.com',
    fields: [
      {
        key: 'WX_WORK_SIDEBAR_SECRET',
        label: '客户联系应用 Secret',
        type: 'secret',
        isSecret: true,
        help: '客户联系应用 Secret（externalcontact 接口与 OAuth 用）。单自建应用部署留空即可——自动共用主应用 Secret；仅当客户联系能力挂在独立应用时才单独填写',
      },
      {
        key: 'SIDEBAR_EXTERNAL_URL',
        label: '侧边栏 H5 地址',
        type: 'text',
        isSecret: false,
        help: '企微「聊天工具栏」主页 URL（如 https://api.example.com/sidebar/），须加入 JS-SDK 可信域名',
      },
      {
        key: 'SIDEBAR_CALLBACK_URL',
        label: 'OAuth 回调 URL（自动生成）',
        type: 'text',
        isSecret: false,
        derivedOnly: true,
        help: '由公网 API 地址自动派生',
      },
      {
        key: 'MEMBER_JWT_EXPIRES_IN',
        label: '成员登录态时长',
        type: 'text',
        isSecret: false,
        help: '默认 2h，过期后自动重走企微静默授权',
        optional: true,
      },
    ],
  },
  {
    key: 'llm',
    domain: 'ai',
    kind: 'system',
    label: 'AI 模型接入',
    description:
      '选择各 AI 场景使用的模型接入；API 地址/密钥/模型在「系统设置 → LLM 接入」页统一维护，此处只做选择',
    fields: [
      {
        key: 'LLM_DEFAULT_CONFIG_ID',
        label: '对话默认接入',
        type: 'text',
        isSecret: false,
        optional: true,
        optionsFrom: 'llmConfig',
        help: '未在「Agent 配置」页单独选接入的对话场景（客服接待、侧边栏 Copilot、画像、内容生成等）使用此处选定的接入；留空回退历史全局配置（LLM_API_URL / LLM_API_KEY / LLM_MODEL）',
        placeholder: '请选择 LLM 接入',
      },
    ],
  },
  {
    key: 'embedding',
    domain: 'ai',
    kind: 'system',
    label: '向量检索（Embedding）',
    description:
      '知识库语义检索的向量化（OpenAI 兼容 /embeddings 接口）：选定一个 LLM 接入即启用向量轨，未选 = 纯关键词检索',
    fields: [
      {
        key: 'EMBEDDING_LLM_CONFIG_ID',
        label: '向量接入',
        type: 'text',
        isSecret: false,
        optional: true,
        optionsFrom: 'llmConfig',
        help: '选定后向量化的 API 地址/密钥取自该接入（须是支持 /embeddings 的接入）；留空回退历史 EMBEDDING_API_URL / EMBEDDING_API_KEY 配置，全部留空 = 纯关键词检索',
        placeholder: '请选择 LLM 接入',
      },
      {
        key: 'EMBEDDING_MODEL',
        label: '模型名',
        type: 'text',
        isSecret: false,
        optional: true,
        placeholder: 'text-embedding-v3',
        help: '留空使用所选接入的默认模型；更换模型后需在知识库页「重建向量索引」',
      },
      {
        key: 'EMBEDDING_DIM',
        label: '向量维度',
        type: 'number',
        isSecret: false,
        optional: true,
        help: '留空使用模型默认；更换模型后需在知识库页「重建向量索引」',
      },
    ],
  },
  {
    key: 'mall_assistant',
    domain: 'ai',
    kind: 'business',
    label: '商城导购助手',
    description:
      '小程序商城 AI 导购（被动接待，仅响应本端用户主动提问）：开关、会话轮转与语音输入转写',
    fields: [
      {
        key: 'MALL_ASSISTANT_ENABLED',
        label: '商城 AI 助手开关',
        type: 'boolean',
        defaultValue: 'true',
        isSecret: false,
        optional: true,
        help: 'false = 下线小程序商城 AI 助手（/api/assistant/* 全部 404）；留空或其他值默认开启。助手仅响应本端用户主动提问（被动接待），不主动触达、不自动建单',
      },
      {
        key: 'ASSISTANT_SESSION_TTL_MINUTES',
        label: '商城助手会话过期时长（分钟）',
        type: 'number',
        defaultValue: '720',
        isSecret: false,
        optional: true,
        help: '商城助手会话超过该时长未活跃后，下次提问重置为新一轮（状态/轮次归零），默认 720（12 小时）',
      },
      {
        key: 'ASR_LLM_CONFIG_ID',
        label: '语音识别接入',
        type: 'text',
        isSecret: false,
        optional: true,
        optionsFrom: 'llmConfig',
        help: '小芬「按住说话」语音转文字所用接入：API 地址/密钥取自该 LLM 接入（须是支持 input_audio 音频输入的接入，如 qwen3-asr-flash@DashScope）；未选回退历史 ASR_API_URL / ASR_API_KEY 配置，全部留空 = 语音输入不可用（文字输入不受影响）',
        placeholder: '请选择 LLM 接入',
      },
      {
        key: 'ASR_MODEL',
        label: '语音识别模型',
        type: 'text',
        isSecret: false,
        optional: true,
        placeholder: 'qwen3-asr-flash',
        help: '留空使用所选接入的默认模型（建议接入直接建 qwen3-asr-flash）；未选接入时留空 = 默认 qwen3-asr-flash',
      },
    ],
  },
  {
    key: 'knowledge_import',
    domain: 'ai',
    kind: 'business',
    label: '知识文档导入',
    description: '商家上传 PDF/Word/Excel/MD 文档，LLM 提炼自动形成知识条目（F5.1）',
    fields: [
      {
        key: 'KNOWLEDGE_DOC_IMPORT_ENABLED',
        label: '文档导入开关',
        type: 'boolean',
        defaultValue: 'true',
        isSecret: false,
        optional: true,
        help: '设为 false 关闭后管理端隐藏「导入文档」入口，默认开启',
      },
      {
        key: 'KNOWLEDGE_DOC_QUOTA_DAILY',
        label: '单日文档配额',
        type: 'number',
        defaultValue: '20',
        isSecret: false,
        optional: true,
        help: '每天允许导入的文档数上限（防 LLM 成本敞口），默认 20',
      },
      {
        key: 'KNOWLEDGE_DOC_MAX_SEGMENTS',
        label: '单文档分段上限',
        type: 'number',
        defaultValue: '40',
        isSecret: false,
        optional: true,
        help: '超出则只处理前 N 段并标记「已截断」，默认 40；超长文档建议拆分后分次导入',
      },
      {
        key: 'KNOWLEDGE_DOC_ACTIVE_THRESHOLD',
        label: '自动发布置信阈值',
        type: 'number',
        defaultValue: '0.7',
        isSecret: false,
        optional: true,
        help: 'LLM 提炼条目 confidence ≥ 阈值直接生效进检索，低于转草稿待人工处理，默认 0.7（建议首周 0.8 保守运行）',
      },
    ],
  },
  {
    key: 'storage',
    domain: 'base',
    kind: 'system',
    label: '文件存储',
    description: '上传文件存储（本地或阿里云 OSS）',
    guideLabel: '阿里云 OSS 控制台',
    guideUrl: 'https://oss.console.aliyun.com',
    fields: [
      {
        key: 'FILE_STORAGE_PROVIDER',
        label: '存储策略',
        type: 'text',
        isSecret: false,
        options: [
          { label: '本地磁盘（local）', value: 'local' },
          { label: '阿里云 OSS（aliyun-oss）', value: 'aliyun-oss' },
        ],
        help: '选 local 时文件存服务器磁盘（SERVER_URL 提供访问地址）；选 aliyun-oss 需填写下方 OSS 配置',
      },
      {
        key: 'OSS_ACCESS_KEY_ID',
        label: 'AccessKey ID',
        type: 'text',
        isSecret: false,
        help: '阿里云 RAM 访问密钥（FILE_STORAGE_PROVIDER=aliyun-oss 时必填）',
        optional: true,
      },
      {
        key: 'OSS_ACCESS_KEY_SECRET',
        label: 'AccessKey Secret',
        type: 'secret',
        isSecret: true,
        optional: true,
      },
      {
        key: 'OSS_BUCKET',
        label: 'Bucket',
        type: 'text',
        isSecret: false,
        help: '桶读写权限需为「公共读」，并配置 CORS 规则',
        optional: true,
      },
      {
        key: 'OSS_REGION',
        label: 'Region',
        type: 'text',
        isSecret: false,
        placeholder: 'oss-cn-hangzhou',
        optional: true,
      },
      {
        key: 'OSS_ENDPOINT',
        label: 'Endpoint',
        type: 'text',
        isSecret: false,
        help: '可选，默认按 Region 拼接',
        placeholder: 'https://oss-cn-hangzhou.aliyuncs.com',
        optional: true,
      },
    ],
  },
  {
    key: 'automation',
    domain: 'rules',
    kind: 'business',
    label: '自动化开关',
    description: '平台级自动化总开关：Agent 定时任务与营销策略引擎；关闭时对应链路零行为',
    fields: [
      {
        key: 'AGENT_TRIGGER_ENABLED',
        label: 'Agent 定时任务开关',
        type: 'boolean',
        defaultValue: 'false',
        isSecret: false,
        optional: true,
        help: 'true = dispatcher 每小时整点按「定时触发器」配置执行。GENERATE_TASK/PROFILE_REFRESH 只产出内部数据不发消息；SUMMARY_REPORT 算完会经「经营洞察机器人」把日报推到 AIBOT_DAILY_REPORT_CHATID（未配置则不推）。非 true 时跳过全部触发',
      },
      {
        key: 'MARKETING_ENGINE_ENABLED',
        label: '营销策略引擎开关',
        type: 'boolean',
        defaultValue: 'false',
        isSecret: false,
        optional: true,
        help: 'true = 统一事件流（埋点）命中营销策略时触发执行。送积分全自动静默入账；兑换卡只产 AI 建议、由销售在侧边栏确认发放（无授权不触达红线不变）。非 true 时引擎零行为',
      },
      {
        key: 'STAFF_DAILY_REPORT_HOUR',
        label: '员工日报触发时刻',
        type: 'number',
        defaultValue: '20',
        isSecret: false,
        optional: true,
        help: '员工日报触发器（STAFF_DAILY_REPORT）的 seed 初始时刻（0-23 整点，调度走受限枚举 DAILY_04/09/20/21）。只影响 seed 建行；已建行改时刻直接编辑「定时触发器」行',
      },
    ],
  },
  {
    key: 'points',
    domain: 'rules',
    kind: 'business',
    label: '积分',
    description: '积分商城的发放规则',
    fields: [
      {
        key: 'POINTS_EARN_RATE_PER_YUAN',
        label: '发分倍率',
        type: 'number',
        defaultValue: '1',
        isSecret: false,
        help: '订单支付成功后每 1 元获得的积分，默认 1，支持小数（向下取整）',
        optional: true,
      },
    ],
  },
  {
    key: 'advisor',
    domain: 'rules',
    kind: 'business',
    label: '专属顾问',
    description:
      '小程序「我的专属顾问」分配策略：负载最少优先、粘性长期保持、用户限次换人；插件投递门控（未过真机验证不得开启）',
    fields: [
      {
        key: 'ADVISOR_PLUGIN_ENABLED',
        label: '「联系我」插件开关',
        type: 'boolean',
        defaultValue: 'false',
        isSecret: false,
        help: '填 true 启用企微「联系我」小程序插件（点击直接拉起加好友半屏，免长按识别）；默认关闭走二维码兜底。开启前须完成真机验证（state 归因、-3006 已是好友、-3008 无客服人员降级），且小程序已添加插件 wx104a1a20c3f81ec2',
        optional: true,
      },
      {
        key: 'ADVISOR_ROTATE_LIMIT',
        label: '换人次数上限',
        type: 'number',
        defaultValue: '3',
        isSecret: false,
        help: '客户在换人窗口内可主动换顾问的次数，默认 3；填 0 关闭换人功能',
        optional: true,
      },
      {
        key: 'ADVISOR_ROTATE_WINDOW_DAYS',
        label: '换人窗口（天）',
        type: 'number',
        defaultValue: '30',
        isSecret: false,
        help: '换人次数统计窗口天数（同时是「被换下顾问不再分配给该客户」的排除天数），默认 30',
        optional: true,
      },
      {
        key: 'ADVISOR_LOAD_W1',
        label: '负载权重：在跟客户数',
        type: 'number',
        defaultValue: '1',
        isSecret: false,
        help: '分配评分中「当前 ACTIVE 分配数」的权重，默认 1.0（分配即承接责任，含尚未加好友的）',
        optional: true,
      },
      {
        key: 'ADVISOR_LOAD_W2',
        label: '负载权重：30 天新增好友',
        type: 'number',
        defaultValue: '0.5',
        isSecret: false,
        help: '分配评分中「近 30 天顾问渠道新增好友数」的权重，默认 0.5；仅统计 emp_/ap_ 前缀渠道，客服引导等其他渠道不计入',
        optional: true,
      },
      {
        key: 'ADVISOR_OVERFLOW_POLICY',
        label: '候选池耗尽策略',
        type: 'text',
        isSecret: false,
        options: [
          { label: 'ALLOW — 仍分配给负载最少者（不阻断转化）', value: 'ALLOW' },
          { label: 'BLOCK — 拒绝分配，前端降级公域客服入口', value: 'BLOCK' },
        ],
        help: '全部顾问达承接上限或无投递能力时的行为，默认 ALLOW',
        optional: true,
      },
    ],
  },
  {
    key: 'store-health',
    domain: 'rules',
    kind: 'business',
    label: '门店健康度',
    description:
      '门店健康度快照（每日 Agent 任务）的五维权重与达标线：综合分 = 五维达标率按权重加权（0-100），按色标阈值分档。改后次日快照生效，历史不回刷；代码侧默认值见 shared STORE_HEALTH_DEFAULTS',
    fields: [
      {
        key: 'STORE_HEALTH_W_ACQUISITION',
        label: '权重：引流',
        type: 'number',
        defaultValue: '0.15',
        isSecret: false,
        optional: true,
        help: '引流维（新扫码/新客绑定）在综合分中的权重，0-1',
      },
      {
        key: 'STORE_HEALTH_W_VISIT',
        label: '权重：到店',
        type: 'number',
        defaultValue: '0.2',
        isSecret: false,
        optional: true,
        help: '到店维（券核销率/存量券核销）在综合分中的权重，0-1',
      },
      {
        key: 'STORE_HEALTH_W_PERFORMANCE',
        label: '权重：业绩',
        type: 'number',
        defaultValue: '0.3',
        isSecret: false,
        optional: true,
        help: '业绩维（归因营收/登记业绩）在综合分中的权重，0-1',
      },
      {
        key: 'STORE_HEALTH_W_TEAM',
        label: '权重：团队',
        type: 'number',
        defaultValue: '0.2',
        isSecret: false,
        optional: true,
        help: '团队维（活跃率/任务完成率/内容回执率）在综合分中的权重，0-1',
      },
      {
        key: 'STORE_HEALTH_W_CUSTOMER',
        label: '权重：顾客',
        type: 'number',
        defaultValue: '0.15',
        isSecret: false,
        optional: true,
        help: '顾客维（复购率）在综合分中的权重，0-1',
      },
      {
        key: 'STORE_HEALTH_TARGET_SCAN',
        label: '达标线：日员工扫码数（成熟店）',
        type: 'number',
        defaultValue: '5',
        isSecret: false,
        optional: true,
        help: '引流维「mono 员工扫码数」日达标线（成熟店档；员工口径：expert 经 user_expert.storeId、guide 经 user_guide.dealerId 归店，非新客扫码）；mono 未给该指标时恒缺失不参与打分',
      },
      {
        key: 'STORE_HEALTH_TARGET_SCAN_NEW',
        label: '达标线：日员工扫码数（新店）',
        type: 'number',
        defaultValue: '3',
        isSecret: false,
        optional: true,
        help: '同上，新店档（店龄小于新店月数）宽基线',
      },
      {
        key: 'STORE_HEALTH_TARGET_BINDING',
        label: '达标线：日新客绑定数（成熟店）',
        type: 'number',
        defaultValue: '2',
        isSecret: false,
        optional: true,
        help: '引流维「当日新增 ACTIVE 顾客绑定」日达标线（成熟店档）',
      },
      {
        key: 'STORE_HEALTH_TARGET_BINDING_NEW',
        label: '达标线：日新客绑定数（新店）',
        type: 'number',
        defaultValue: '1',
        isSecret: false,
        optional: true,
        help: '同上，新店档',
      },
      {
        key: 'STORE_HEALTH_TARGET_COUPON_RATE',
        label: '达标线：到店券核销率（成熟店）',
        type: 'number',
        defaultValue: '0.3',
        isSecret: false,
        optional: true,
        help: '到店维核销率达标线：当日核销 /（当日核销 + 期初待核销），0-1（成熟店档）；分母 0 时该指标缺失',
      },
      {
        key: 'STORE_HEALTH_TARGET_COUPON_RATE_NEW',
        label: '达标线：到店券核销率（新店）',
        type: 'number',
        defaultValue: '0.2',
        isSecret: false,
        optional: true,
        help: '同上，新店档',
      },
      {
        key: 'STORE_HEALTH_TARGET_STOCK_REDEEM',
        label: '达标线：日存量券核销数（成熟店）',
        type: 'number',
        defaultValue: '2',
        isSecret: false,
        optional: true,
        help: '到店维「mono 存量券核销数」日达标线（成熟店档）；mono 缺数时缺失',
      },
      {
        key: 'STORE_HEALTH_TARGET_STOCK_REDEEM_NEW',
        label: '达标线：日存量券核销数（新店）',
        type: 'number',
        defaultValue: '1',
        isSecret: false,
        optional: true,
        help: '同上，新店档',
      },
      {
        key: 'STORE_HEALTH_TARGET_REVENUE_YUAN',
        label: '达标线：日归因营收元（成熟店）',
        type: 'number',
        defaultValue: '3000',
        isSecret: false,
        optional: true,
        help: '业绩维「商城归因营收」日达标线，单位元（快照按分存；直接店单 + 线上单按下单人当前 ACTIVE 绑定归因口径）',
      },
      {
        key: 'STORE_HEALTH_TARGET_REVENUE_YUAN_NEW',
        label: '达标线：日归因营收元（新店）',
        type: 'number',
        defaultValue: '1500',
        isSecret: false,
        optional: true,
        help: '同上，新店档',
      },
      {
        key: 'STORE_HEALTH_TARGET_MONO_PERF_YUAN',
        label: '达标线：日登记业绩元（成熟店）',
        type: 'number',
        defaultValue: '2000',
        isSecret: false,
        optional: true,
        help: '业绩维「mono 业绩登记额」日达标线，单位元；mono 暂无金额数据源（恒缺失，2026-12-10 实况），该指标暂不参与打分',
      },
      {
        key: 'STORE_HEALTH_TARGET_MONO_PERF_YUAN_NEW',
        label: '达标线：日登记业绩元（新店）',
        type: 'number',
        defaultValue: '1000',
        isSecret: false,
        optional: true,
        help: '同上，新店档',
      },
      {
        key: 'STORE_HEALTH_TARGET_ACTIVE_RATE',
        label: '达标线：员工日活跃率（成熟店）',
        type: 'number',
        defaultValue: '0.6',
        isSecret: false,
        optional: true,
        help: '团队维：当日活跃员工 / 在册门店员工，0-1（成熟店档）',
      },
      {
        key: 'STORE_HEALTH_TARGET_ACTIVE_RATE_NEW',
        label: '达标线：员工日活跃率（新店）',
        type: 'number',
        defaultValue: '0.5',
        isSecret: false,
        optional: true,
        help: '同上，新店档',
      },
      {
        key: 'STORE_HEALTH_TARGET_TASK_RATE',
        label: '达标线：任务完成率（成熟店）',
        type: 'number',
        defaultValue: '0.6',
        isSecret: false,
        optional: true,
        help: '团队维：当日完成任务 /（当日完成 + 到期未完成含逾期），0-1（成熟店档）；分母 0 时缺失',
      },
      {
        key: 'STORE_HEALTH_TARGET_TASK_RATE_NEW',
        label: '达标线：任务完成率（新店）',
        type: 'number',
        defaultValue: '0.5',
        isSecret: false,
        optional: true,
        help: '同上，新店档',
      },
      {
        key: 'STORE_HEALTH_TARGET_CONTENT_RATE',
        label: '达标线：内容回执率（成熟店）',
        type: 'number',
        defaultValue: '0.5',
        isSecret: false,
        optional: true,
        help: '团队维：当日已发布 / 当日派达营销内容回执，0-1（成熟店档）；当日无派达时缺失',
      },
      {
        key: 'STORE_HEALTH_TARGET_CONTENT_RATE_NEW',
        label: '达标线：内容回执率（新店）',
        type: 'number',
        defaultValue: '0.3',
        isSecret: false,
        optional: true,
        help: '同上，新店档',
      },
      {
        key: 'STORE_HEALTH_TARGET_REPURCHASE_RATE',
        label: '达标线：30 天复购率（成熟店）',
        type: 'number',
        defaultValue: '0.1',
        isSecret: false,
        optional: true,
        help: '顾客维：近 30 天复购主体占比（contactId∪userId 口径，按门店单归属），0-1（成熟店档）；分母 0 时缺失',
      },
      {
        key: 'STORE_HEALTH_TARGET_REPURCHASE_RATE_NEW',
        label: '达标线：30 天复购率（新店）',
        type: 'number',
        defaultValue: '0.05',
        isSecret: false,
        optional: true,
        help: '同上，新店档',
      },
      {
        key: 'STORE_HEALTH_GRADE_GREEN',
        label: '绿档分数线',
        type: 'number',
        defaultValue: '80',
        isSecret: false,
        optional: true,
        help: '综合分 ≥ 该值 → GREEN（0-100）',
      },
      {
        key: 'STORE_HEALTH_GRADE_YELLOW',
        label: '黄档分数线',
        type: 'number',
        defaultValue: '50',
        isSecret: false,
        optional: true,
        help: '综合分 ≥ 该值且低于绿档 → YELLOW，否则 RED（0-100）',
      },
      {
        key: 'STORE_HEALTH_NEW_STORE_MONTHS',
        label: '新店月数分档线',
        type: 'number',
        defaultValue: '3',
        isSecret: false,
        optional: true,
        help: '门店创建至今不足该月数时按「新店」达标线档计（宽基线）',
      },
    ],
  },
  {
    key: 'industry',
    domain: 'ai',
    kind: 'business',
    label: '领域包（Industry Pack）',
    description:
      '行业领域语境：FDE 现场配置，注入 AI 生成场景的提示词分层（骨架 → 领域语境 → 知识检索 → 人设）',
    fields: [
      {
        key: 'INDUSTRY_KEY',
        label: '领域标识',
        type: 'text',
        isSecret: false,
        optional: true,
        help: '行业标识（如 beauty / apparel / snack），供报表与模板钩子区分行业；留空表示未配置领域包',
        placeholder: 'beauty',
      },
      {
        key: 'INDUSTRY_CONTEXT',
        label: '领域语境段',
        type: 'textarea',
        isSecret: false,
        optional: true,
        help: '行业语境要点（行业话术、场景意识、禁忌提醒），配置后注入客服接待 / 商城导购 / 侧边栏话术 / 朋友圈文案的 AI 提示词，与知识库检索、场景人设叠加生效',
      },
    ],
  },
  {
    key: 'lifecycle',
    domain: 'rules',
    kind: 'business',
    label: '生命周期任务',
    description: '订单履约后自动生成销售跟进任务（侧边栏「待跟进」置顶提醒）',
    fields: [
      {
        key: 'TASK_REPURCHASE_OFFSET_DAYS',
        label: '复购跟进偏移天数',
        type: 'number',
        defaultValue: '35',
        isSecret: false,
        help: '订单发货完成后隔多少天生成复购跟进任务，默认 35（空瓶期唤醒）；填 0 关闭',
        optional: true,
      },
      {
        key: 'SERVICE_REPURCHASE_WINDOW_DAYS',
        label: '客户复购提醒周期天数',
        type: 'number',
        defaultValue: '35',
        isSecret: false,
        help: 'C 端「服务动态」复购窗口兜底天数（用户未自填使用周期时生效），默认 35；填 0 关闭该类提醒',
        optional: true,
      },
    ],
  },
  {
    key: 'profile',
    domain: 'rules',
    kind: 'business',
    label: '客户画像',
    description:
      '客户画像段落（记忆库雏形）：随客户行为自动更新的自然语言画像，注入客服接待/侧边栏/交接摘要',
    fields: [
      {
        key: 'PROFILE_AUTO_UPDATE_ENABLED',
        label: '自动更新开关',
        type: 'boolean',
        defaultValue: 'true',
        isSecret: false,
        help: '客户行为（客服消息/订单支付/粘贴对话）与每日 Cron 自动更新画像；填 false 关闭自动链路（手动「更新画像」不受影响），留空默认开启',
        optional: true,
      },
      {
        key: 'PROFILE_UPDATE_MIN_INTERVAL_MINUTES',
        label: '最短更新间隔（分钟）',
        type: 'number',
        defaultValue: '60',
        isSecret: false,
        help: '同一客户两次自动更新的最短间隔（每次更新是一次 LLM 调用），默认 60',
        optional: true,
      },
      {
        key: 'PROFILE_CRON_BATCH_LIMIT',
        label: '每日兜底刷新上限（个）',
        type: 'number',
        defaultValue: '50',
        isSecret: false,
        help: '每日低峰 Cron 最多刷新多少个有变动的活跃客户，默认 50',
        optional: true,
      },
    ],
  },
  {
    key: 'content',
    domain: 'rules',
    kind: 'business',
    label: '内容助手',
    description:
      'AI 内容助手（F10）朋友圈分发闸门：频率/时段上限（消费 ContactMemory.AUTHORIZATION 的群体化落地）',
    fields: [
      {
        key: 'CONTENT_MOMENT_GATE_ENABLED',
        label: '朋友圈分发闸门',
        type: 'boolean',
        defaultValue: 'false',
        isSecret: false,
        optional: true,
        help: '内容任务转朋友圈草稿前的频率/时段闸门总开关（红线 3 广播式触达约束）。默认关闭 = 宽松模式（不影响已上线朋友圈功能）；填 true 开启后按下方两项上限拦截',
      },
      {
        key: 'CONTENT_MOMENT_FREQ_DAILY',
        label: '24h 发表任务上限（条）',
        type: 'number',
        defaultValue: '3',
        isSecret: false,
        optional: true,
        help: '闸门开启时，近 24 小时已创建的企微朋友圈发表任务数达到该上限即拦截（默认 3）。对应客户记忆 AUTHORIZATION「频率上限」的商家级落地',
      },
      {
        key: 'CONTENT_MOMENT_ALLOWED_HOURS',
        label: '允许分发时段',
        type: 'text',
        isSecret: false,
        placeholder: '09:00-21:00',
        optional: true,
        help: '闸门开启时，仅允许在该时段内转朋友圈草稿，格式 HH:mm-HH:mm（默认 09:00-21:00）。对应客户记忆 AUTHORIZATION「可联系时段」的群体化落地',
      },
      {
        key: 'CONTENT_COMPLIANCE_ENABLED',
        label: '内容合规校验',
        type: 'boolean',
        defaultValue: 'true',
        isSecret: false,
        optional: true,
        help: '内容产物进「待分发」前与转草稿时的广告法禁用词校验总开关（默认开启，与客服合规共用词表）。命中即拦截并提示修改；这是法定义务，建议保持开启',
      },
    ],
  },
  {
    key: 'campaign',
    domain: 'rules',
    kind: 'business',
    label: '计划群发',
    description:
      '计划性群发（F11）闸门：频控/时段/人数上限（红线 3 无授权不触达的商家级落地；到点只创建企微群发任务，触达仍需成员客户端确认）',
    fields: [
      {
        key: 'CAMPAIGN_ENABLED',
        label: '计划群发总开关',
        type: 'boolean',
        defaultValue: 'false',
        isSecret: false,
        optional: true,
        help: '到点自动创建企微群发任务的 dispatch cron 总开关（默认关闭）。开启前请确认企微「群发助手」可用且成员知悉确认义务',
      },
      {
        key: 'CAMPAIGN_GATE_ENABLED',
        label: '频控时段闸门',
        type: 'boolean',
        defaultValue: 'false',
        isSecret: false,
        optional: true,
        help: '派发前的频率/时段闸门总开关（默认关闭 = 宽松模式）；开启后按下方三项拦截。对应客户记忆 AUTHORIZATION 的群体化落地',
      },
      {
        key: 'CAMPAIGN_FREQ_MIN_DAYS',
        label: '同一客户最短触达间隔（天）',
        type: 'number',
        defaultValue: '7',
        isSecret: false,
        optional: true,
        help: '闸门开启时，近 N 天已被群发触达（SendEvent 口径）的客户从本次任务中排除，默认 7',
      },
      {
        key: 'CAMPAIGN_ALLOWED_HOURS',
        label: '允许派发时段',
        type: 'text',
        isSecret: false,
        placeholder: '09:00-21:00',
        optional: true,
        help: '闸门开启时，仅允许在该时段内创建群发任务，格式 HH:mm-HH:mm（默认 09:00-21:00）',
      },
      {
        key: 'CAMPAIGN_MAX_RECIPIENTS',
        label: '单次派发人数上限',
        type: 'number',
        defaultValue: '2000',
        isSecret: false,
        optional: true,
        help: '单次群发任务的客户数上限（默认 2000；官方上限 10000，此处是从严双保险）',
      },
    ],
  },
  {
    key: 'aibot',
    domain: 'ai',
    kind: 'system',
    label: '经营洞察机器人（企微智能机器人）',
    description:
      '在企微里直接向「经营洞察」机器人提问查经营数据（单聊 / 群聊 @）。走智能机器人 API 模式 + WebSocket 长连接，不受自建应用 2048 字节与不支持表格的限制',
    guideLabel: '企业微信管理后台',
    guideUrl: 'https://work.weixin.qq.com',
    fields: [
      {
        key: 'AIBOT_ENABLED',
        label: '启用长连接',
        type: 'boolean',
        defaultValue: 'false',
        isSecret: false,
        optional: true,
        requiresRestart: true,
        help: '填 true 启动；留空或 false 不建立连接（机器人无响应）。改后需重启 API 生效',
      },
      {
        key: 'WX_WORK_AIBOT_ID',
        label: '机器人 BotID',
        type: 'text',
        isSecret: false,
        requiresRestart: true,
        help: '企微管理后台 → 智能机器人 → 创建后「API 模式」页获取。⚠️ 建议用企业超级管理员创建，否则回调 from.userid 为加密 open_userid，需额外转换。改后需重启 API 生效',
      },
      {
        key: 'WX_WORK_AIBOT_SECRET',
        label: '长连接 Secret',
        type: 'secret',
        isSecret: true,
        requiresRestart: true,
        help: '开启「API 模式 → 长连接」后获取。注意：与回调地址模式的 Token/EncodingAESKey 不是同一个东西。改后需重启 API 生效',
      },
      {
        key: 'AIBOT_DAILY_REPORT_CHATID',
        label: '经营日报推送目标',
        type: 'text',
        isSecret: false,
        optional: true,
        help: '可选。日报主动推送的 session：填企微 userid（单聊）或群 chatid（群聊）。留空则不推送',
        placeholder: 'xinnix 或 CHATID',
      },
    ],
  },
  {
    key: 'skin',
    domain: 'rules',
    kind: 'business',
    label: '测肤',
    description:
      'AI 软测肤的开关、频率与照片留存策略（视觉模型在「AI 配置」的肤质照片评估场景配置）',
    fields: [
      {
        key: 'SKIN_SOFT_TEST_ENABLED',
        label: '启用软测肤',
        type: 'boolean',
        isSecret: false,
        defaultValue: 'false',
        optional: true,
        help: '总开关：关闭时小程序隐藏测肤入口，接口拒绝提交（新功能默认关）',
      },
      {
        key: 'SKIN_DAILY_LIMIT',
        label: '每人每日评估上限',
        type: 'number',
        isSecret: false,
        defaultValue: '10',
        optional: true,
        help: '单用户每天可提交的软测肤次数上限，控制视觉模型调用费用',
        placeholder: '10',
      },
      {
        key: 'SKIN_PHOTO_RETENTION_DAYS',
        label: '人脸照片留存天数',
        type: 'number',
        isSecret: false,
        defaultValue: '180',
        optional: true,
        help: '报告的人脸照片超过 N 天自动删除文件（报告文字保留）；0 = 永久保留。人脸照片属敏感信息，建议不超过必要期限',
        placeholder: '180',
      },
    ],
  },
  {
    key: 'store-coupon',
    domain: 'rules',
    kind: 'business',
    label: '到店券',
    description: '到店券券码签名密钥；领取生成券码与员工核销验签共用同一把密钥',
    fields: [
      {
        key: 'COUPON_CODE_HMAC_SECRET',
        label: '券码签名密钥',
        type: 'secret',
        isSecret: true,
        optional: true,
        help: '券码 = HMAC-SHA256(本密钥, 订单号) 前 16 字节 hex。留空回退 JWT_SECRET（单源部署过渡可用）；生产建议单独生成：openssl rand -hex 32。更换密钥会让已发券码全部失效，须谨慎操作',
        placeholder: 'openssl rand -hex 32 的输出',
      },
    ],
  },
  {
    key: 'profit_sharing',
    domain: 'payment',
    kind: 'business',
    label: '三方分账',
    description:
      '品牌 / 经销商 / 门店 / 美容师分账与真实分账：一条规则声明「资金进入主体（收款主体 payeeType）」并填写其余三方比例，优先级 PRODUCT > CATEGORY > DEFAULT；收款主体决定余款方（BRAND 品牌收款：品牌得余款、品牌列恒 0，校验经销商+门店+美容师；STORE 门店收款：门店得余款、门店列恒 0，校验品牌+经销商+美容师；STORE 仅开启 WX_PAY_BRAND_SHARING_ENABLED 的连锁品牌分账模式可用）；支付路由按命中的规则收款主体决定收款特约商户号（仅 partner 模式；未命中规则一律品牌收款；普通服务商分账模式恒为单一收款子商户）。美容师份额仅记账与线下结算，不自动发起微信分账。PROFIT_SHARING_ENABLED 默认关闭，关闭时下单不传分账冻结标识、引擎完全空跑；开启必须 WX_PAY_MODE=partner（下单冻结标识与分账引擎同开关同批生效，绝不允许只冻不分）',
    fields: [
      {
        key: 'PROFIT_SHARING_CAP_BPS',
        label: '同订单分账比例上限（bps）',
        type: 'number',
        isSecret: false,
        defaultValue: '5000',
        help: '同一订单非余款方各级比例合计上限（基点，5000 = 50%），默认 5000：品牌收款校验 经销商 + 门店 + 美容师，门店收款校验 品牌 + 经销商 + 美容师；规则保存与记账算账共用同一校验（validateRuleRates），超上限保存即拒绝、算账拒绝记账并告警；收款方列不参与校验与计算（保存时归零）。普通服务商分账模式下实际上限以子商户商户平台「分账授权」为准（通常 30%）；连锁品牌分账模式默认 30%，品牌认证后可申请 50%',
        placeholder: '5000',
        optional: true,
      },
      {
        key: 'PROFIT_SHARING_ENABLED',
        label: '真实分账引擎开关',
        type: 'boolean',
        isSecret: false,
        defaultValue: 'false',
        optional: true,
        help: 'true = 下单传 settle_info.profit_sharing=true 并在过售后期后由引擎真实发起连锁品牌分账/解冻；仅 WX_PAY_MODE=partner 时生效（非 partner 按未开启处理并记告警）。默认 false，开启前须配齐服务商凭据、品牌特约商户号与分账规则',
      },
      {
        key: 'PROFIT_SHARING_AFTERSALE_DAYS',
        label: '过售后期天数',
        type: 'number',
        isSecret: false,
        defaultValue: '7',
        optional: true,
        help: '订单确认收货/交付后满 N 天才会被分账引擎扫描执行（默认 7 天），给退款窗口留缓冲',
        placeholder: '7',
      },
      {
        key: 'PROFIT_SHARING_MAX_RETRY',
        label: '失败最大重试次数',
        type: 'number',
        isSecret: false,
        defaultValue: '3',
        optional: true,
        help: '分账/解冻/回退请求失败后自动重试上限（默认 3 次，同一单号幂等重试）；达上限保持 FAILED 待管理端人工处理',
        placeholder: '3',
      },
      {
        key: 'PROFIT_SHARING_BILL_ENABLED',
        label: '每日分账账单任务',
        type: 'boolean',
        isSecret: false,
        defaultValue: 'false',
        optional: true,
        help: 'true = 每日 10:30 自动申请并下载前一日分账账单做本地对账；默认关闭',
      },
      {
        key: 'PROFIT_SHARING_AUTO_EXECUTE',
        label: '自动分账执行（手动/自动）',
        type: 'boolean',
        isSecret: false,
        defaultValue: 'false',
        optional: true,
        help: 'false（默认）= 手动分账批次放行驱动：引擎定时任务只做终态轮询、失败重试、退款回退与账单核对，仅对已放行的微信分账批次（EXECUTING + WX_PROFIT_SHARING）内的流水发起分账；true = 恢复旧的自动扫描行为（过售后期自动发起分账，兼容开关）',
      },
    ],
  },
  {
    key: 'masterdata',
    domain: 'masterdata',
    kind: 'system',
    label: '主数据托管模式',
    description:
      '控制员工/门店/商品字典等主数据由本系统本地手工维护（LOCAL）还是由上游 Mono 统一同步、后台只读（MONO）。总开关 + 分域覆盖：分域选「继承总模式」时跟随总开关，选 LOCAL/MONO 则单独覆盖。默认 LOCAL，对现有环境零影响；仅超管可修改',
    fields: [
      {
        key: 'MASTER_DATA_SOURCE',
        label: '主数据托管总模式',
        type: 'text',
        isSecret: false,
        optional: true,
        defaultValue: 'LOCAL',
        options: [
          { label: '本地手工维护（LOCAL）', value: 'LOCAL' },
          { label: 'Mono 同步只读（MONO）', value: 'MONO' },
        ],
        help: '总开关：LOCAL = 后台可自由编辑（默认，老系统/演示环境零影响）；MONO = 员工/门店/商品字典等主数据由上游 Mono 同步维护、后台只读。各分域可单独覆盖总开关；切换后即时生效，无需重启 API',
      },
      {
        key: 'MASTER_DATA_MODE_ORG_PERSON',
        label: '员工 / 美容师 / 人员映射',
        type: 'text',
        isSecret: false,
        optional: true,
        defaultValue: 'INHERIT',
        options: [
          { label: '继承总模式', value: 'INHERIT' },
          { label: '本地手工维护（LOCAL）', value: 'LOCAL' },
          { label: 'Mono 同步只读（MONO）', value: 'MONO' },
        ],
        help: 'MONO 时员工新增/删除/企微同步被拒绝，仅允许本地补充字段（简介/头像/技能标签/排序/承接上限/接新客等）修改；美容师配对指认与离职交接始终允许',
      },
      {
        key: 'MASTER_DATA_MODE_STORE_DEALER',
        label: '经销商 / 门店',
        type: 'text',
        isSecret: false,
        optional: true,
        defaultValue: 'INHERIT',
        options: [
          { label: '继承总模式', value: 'INHERIT' },
          { label: '本地手工维护（LOCAL）', value: 'LOCAL' },
          { label: 'Mono 同步只读（MONO）', value: 'MONO' },
        ],
        help: 'MONO 时由 Mono 同步的门店（externalId 非空）整行只读不可编辑/删除；本地手工门店（externalId 为空）永远可编辑',
      },
      {
        key: 'MASTER_DATA_MODE_PRODUCT_DICT',
        label: '商品字典 / 商城商品联动',
        type: 'text',
        isSecret: false,
        optional: true,
        defaultValue: 'INHERIT',
        options: [
          { label: '继承总模式', value: 'INHERIT' },
          { label: '本地手工维护（LOCAL）', value: 'LOCAL' },
          { label: 'Mono 同步只读（MONO）', value: 'MONO' },
        ],
        help: 'MONO 时一物一码/Mono 来源商品（itemcodeExternalId 非空）的名称/售价/封面/上下架受托管，其余本地字段保留',
      },
      {
        key: 'MASTER_DATA_MODE_GUIDE_STORE',
        label: '美导门店',
        type: 'text',
        isSecret: false,
        optional: true,
        defaultValue: 'INHERIT',
        options: [
          { label: '继承总模式', value: 'INHERIT' },
          { label: '本地手工维护（LOCAL）', value: 'LOCAL' },
          { label: 'Mono 同步只读（MONO）', value: 'MONO' },
        ],
        help: 'MONO 时美导与门店按 Mono 映射只读展示',
      },
    ],
  },
];

/** 旧变量名 → 目录 key 的别名（代码中历史命名，读取时归一） */
export const SETTING_KEY_ALIASES: Record<string, string> = {
  MINIAPP_APPID: 'WX_APP_ID',
};

/**
 * 配置缺省回退链（软回退，区别于 SETTING_KEY_ALIASES 的硬别名）：
 * key 自身未配置（DB/env 均无值）时，回退读取目标 key 的生效值；
 * 自身一旦配置即完全覆盖，不再回退。
 *
 * 场景：单自建应用部署——微信客服 API 与侧边栏 OAuth 共用主应用 Secret，
 * 微信客服回调 Token/EncodingAESKey 共用主应用回调凭据（统一回调 URL /api/wecom/callback）；
 * 「客服应用 Secret / 回调 Token / EncodingAESKey」「客户联系应用 Secret」留空即单源生效，
 * 仅当配为独立应用或旧独立版微信客服后台（kf.weixin.qq.com）时单独填值即脱离回退。
 */
export const SETTING_KEY_FALLBACKS: Record<string, string> = {
  WX_WORK_KF_SECRET: 'WX_WORK_SECRET',
  WX_WORK_KF_TOKEN: 'WX_WORK_CALLBACK_TOKEN',
  WX_WORK_KF_ENCODING_AES_KEY: 'WX_WORK_CALLBACK_AES_KEY',
  WX_WORK_SIDEBAR_SECRET: 'WX_WORK_SECRET',
  // 到店券码签名密钥未单独配置时回退主 JWT 密钥（单源部署过渡；生产建议单独生成）
  COUPON_CODE_HMAC_SECRET: 'JWT_SECRET',
};

/** 由 PUBLIC_API_URL 派生的配置项（显式配置的值永远优先） */
export const DERIVED_SETTINGS: Record<string, (apiOrigin: string) => string> = {
  WX_PAY_NOTIFY_URL: (b) => `${b}/api/payments/wechat/callback`,
  WX_PAY_REFUND_NOTIFY_URL: (b) => `${b}/api/payments/wechat/refund-callback`,
  WX_PAY_SP_NOTIFY_URL: (b) => `${b}/api/merchants/wechat/applyment-notify`,
  SIDEBAR_CALLBACK_URL: (b) => `${b}/api/sidebar/oauth/callback`,
  SERVER_URL: (b) => b,
  // 区域码落地页默认与公网 API 同域；扫码域独立时手动覆盖（显式配置永远优先）
  PUBLIC_SCAN_BASE_URL: (b) => b,
};

/** 仅展示用的回调 URL 模板（供复制粘贴到第三方平台后台）；group 标注归属的平台参数分组 */
export const DISPLAY_CALLBACK_TEMPLATES: {
  key: string;
  group: string;
  label: string;
  path: string;
  whereToFill: string;
}[] = [
  {
    key: 'wecom',
    group: 'wecom',
    label: '企微统一回调 URL（自建应用 + 微信客服共用）',
    path: '/api/wecom/callback',
    whereToFill:
      '企业微信管理后台 → 应用管理 → 自建应用 → 接收消息 → 设置API接收（事件类型勾选「微信客服消息和事件」及所需客户联系事件）',
  },
  {
    key: 'kf',
    group: 'kf_access',
    label: '微信客服统一回调 URL（推荐）',
    path: '/api/wecom/callback',
    whereToFill:
      '企业微信管理后台 → 应用管理 → 自建应用 → 接收消息 → 设置API接收（勾选「微信客服消息和事件」；并到「应用管理 → 微信客服 → API」勾选授权该自建应用并绑定客服账号）',
  },
  {
    key: 'kf_legacy',
    group: 'kf_access',
    label: '兼容回调 URL（仅旧独立版微信客服后台）',
    path: '/api/wechat-kf/callback',
    whereToFill:
      '旧独立版微信客服后台（kf.weixin.qq.com）兼容保留；企业微信内接入请填上方 /api/wecom/callback',
  },
];

// ============================================
// Zod Schemas
// ============================================

export const GetSettingGroupInputSchema = z.object({
  group: z.string().min(1),
});

/** isSecret 字段传空串或 null 表示「留空不修改」；clearKeys 中的 key 会被删除（恢复软回退继承） */
export const SaveSettingGroupSchema = z.object({
  group: z.string().min(1),
  values: z.record(z.string(), z.string().nullable()),
  /** 本次要清除的配置 key（值删除后按 SETTING_KEY_FALLBACKS 回退继承）；必须是目录内已登记 key */
  clearKeys: z.array(z.string().min(1)).optional(),
});

export type SaveSettingGroupInput = z.infer<typeof SaveSettingGroupSchema>;

/** 单个配置项的视图（敏感值脱敏，永不回传明文） */
export interface SettingFieldView {
  key: string;
  label: string;
  type: SettingFieldType;
  isSecret: boolean;
  derivedOnly: boolean;
  isSet: boolean;
  /** db | env | derived | none */
  source: 'db' | 'env' | 'derived' | 'none';
  /** 敏感值已设置时的掩码展示（前 4 位 + ****） */
  maskedValue?: string;
  /** 非敏感值的当前值 */
  value?: string;
  /** 未设置时的生效默认值（boolean/number 字段，前端 Switch 默认态与 placeholder 用） */
  defaultValue?: string;
  /** 枚举取值（前端渲染为下拉） */
  options?: { label: string; value: string }[];
  /** 保存后需重启 API 才生效（前端渲染「需重启 API」提示） */
  requiresRestart?: boolean;
  help?: string;
  placeholder?: string;
  /**
   * 自身是否已配置（db/env；不含软回退继承与派生）。
   * isSet = 自身或继承已生效（功能可用性口径）；selfSet + inherit 供 UI 区分「继承中」与「独立配置」。
   */
  selfSet?: boolean;
  /** 软回退继承信息（key 在 SETTING_KEY_FALLBACKS 时返回） */
  inherit?: {
    /** 回退目标 key（如 WX_WORK_SECRET） */
    fromKey: string;
    /** 回退目标字段的展示名（如「主应用 Secret」） */
    fromLabel: string;
    /** 继承是否正在生效（自身未配置且回退目标已配置）；此时 value/maskedValue 展示的是继承目标的生效值 */
    active: boolean;
    /** 继承生效时目标值的掩码 */
    maskedValue?: string;
  };
  /** 场景绑定统计（仅「对话默认接入」返回）：对话场景单独绑定接入的情况，供「修改默认仅影响未绑定场景」的提示 */
  sceneBinding?: { total: number; bound: number };
}

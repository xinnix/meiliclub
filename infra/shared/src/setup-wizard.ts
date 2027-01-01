import { z } from 'zod';

/**
 * 系统初始化设置引导（Setup Wizard）契约单一来源。
 *
 * 设计原则：
 * - 业务完成态 100% 由后端按 SystemSetting / 关键表行数 / 就绪态实时派生，不落库；
 * - 仅 UX 确认/跳过态存 SystemSetting 单条 JSON key（SETUP_WIZARD_STATE），零新表零迁移；
 * - 7 阶段（0~5 核心 + 6 按需扩展）通过 DAG 依赖锁定；
 * - 主动外呼探针只在显式点击 runSetupProbe 时执行，被动 setupStatus 不触达外部。
 */

/** UX 状态 JSON 的 SystemSetting key（不入 settings 目录，由 setup 模块直接读写） */
export const SETUP_WIZARD_STATE_KEY = 'SETUP_WIZARD_STATE';
/** 最近一次收到 mono → meiliclub 企微 session 请求的时间戳（ISO 字符串） */
export const SETUP_WIZARD_SIGNAL_WECOM_SESSION_KEY = 'SETUP_WIZARD_SIGNAL_WECOM_SESSION_AT';

/** 手机号覆盖率达标阈值（0~1） */
export const SETUP_PHONE_COVERAGE_THRESHOLD = 0.8;

/** 视觉场景 key：不能继承纯文本默认模型（冒烟/提示用） */
export const SETUP_VISION_SCENE_KEYS = [
  'skin_photo_vision',
  'device_report_vision',
  'kf_media_vision',
] as const;

// ============================================
// 状态与阶段/步骤定义
// ============================================

export const SetupStepStatusSchema = z.enum([
  'ready',
  'pending',
  'blocked',
  'probe_failed',
  'manual_pending',
  'skipped',
]);
export type SetupStepStatus = z.infer<typeof SetupStepStatusSchema>;

export const SetupStageStatusSchema = z.enum([
  'locked',
  'complete',
  'blocked',
  'probe_failed',
  'manual_pending',
  'in_progress',
  'pending',
  'skipped',
]);
export type SetupStageStatus = z.infer<typeof SetupStageStatusSchema>;

export const SETUP_STAGE_KEYS = [
  'foundation',
  'wecom_miniapp',
  'itemcode',
  'org_store',
  'payment',
  'ai_launch',
  'optional',
] as const;
export type SetupStageKey = (typeof SETUP_STAGE_KEYS)[number];

export interface SetupStepFieldDef {
  key: string;
  /** 所属平台参数分组 key（见 SETTING_GROUPS） */
  group: string;
  /** 支付等互斥分支字段：仅对应分支显示/校验；common 恒显 */
  branch?: 'common' | 'direct' | 'partner';
}

/** 一个初始化步骤的静态定义（派生逻辑在 API setup-status.util.ts 按 step.key 分支） */
export interface SetupStepDef {
  key: string;
  stage: SetupStageKey;
  title: string;
  /** 阶段进度树一行摘要 */
  summary: string;
  /** 解锁什么 */
  unlocks: string;
  /** 不配会怎样 */
  risk: string;
  /** 是否核心必填步骤（false = 可选/指示灯，不阻断阶段完成） */
  required: boolean;
  /** 人工外部后台确认步骤（走 confirmSetupStep） */
  manual?: boolean;
  /** 可跳过（仅 required=false 步骤允许 skip） */
  skippable?: boolean;
  /** 前置步骤 key（同阶段/跨阶段；阶段依赖之外再细化的线性 DAG） */
  dependsOn: string[];
  /** 页内直填的设置字段 */
  fields?: SetupStepFieldDef[];
  /** 跳转现有业务页（Admin 会在带 from=setup 时显示返回引导条） */
  actionPath?: string;
  /** 主动探针 key 列表（仅在 runSetupProbe 显式执行） */
  probes?: string[];
  /** 人工核对清单 */
  manualItems?: string[];
  /** 人工核对红字警示（mono 侧不可自动探测项） */
  manualWarning?: string;
  /** 额外提示（如 AIBOT 需重启 API） */
  note?: string;
}

export interface SetupStageDef {
  key: SetupStageKey;
  index: number;
  title: string;
  description: string;
  /** 核心阶段（false = 按需扩展，默认折叠且不计入 x/6） */
  core: boolean;
  dependsOn: SetupStageKey[];
}

export const SETUP_STAGES: readonly SetupStageDef[] = [
  {
    key: 'foundation',
    index: 0,
    title: '底座与公网入口',
    description: '数据库 / Redis 连通、超管账号、公网 API 地址与小程序基础配置',
    core: true,
    dependsOn: [],
  },
  {
    key: 'wecom_miniapp',
    index: 1,
    title: '小程序与企微',
    description: '小程序凭据探测、企微自建应用凭据与根部门探测，以及企微后台人工核对项',
    core: true,
    dependsOn: ['foundation'],
  },
  {
    key: 'itemcode',
    index: 2,
    title: '数据中台对接',
    description:
      '一物一码中台凭据、全链路探活（签名 + 14 项 scope 无副作用探活 + 字典非空）与双向信号',
    core: true,
    dependsOn: ['foundation'],
  },
  {
    key: 'org_store',
    index: 3,
    title: '三端组织与门店打通',
    description:
      '中台字典（经销商/专家）→ 人员主映射对账（person_map）→ 等待 org.projection 首次全量 → 覆盖率校验 → 部门映射/配对 → 门店活码与区域码（9 步必填 + 2 步应急可选）',
    core: true,
    dependsOn: ['wecom_miniapp', 'itemcode'],
  },
  {
    key: 'payment',
    index: 4,
    title: '支付与收款',
    description: '按接入模式配置支付凭据（直连 / 服务商），校验 AppID 一致性与私钥可解析',
    core: true,
    dependsOn: ['foundation'],
  },
  {
    key: 'ai_launch',
    index: 5,
    title: 'AI 接入与开业冷启动',
    description: 'LLM 默认接入与最小对话冒烟、开业基础数据、欢迎语与员工端首登检查',
    core: true,
    dependsOn: ['foundation'],
  },
  {
    key: 'optional',
    index: 6,
    title: '按需扩展',
    description:
      '客服 / Embedding / ASR / 商户进件与分账 / 经营洞察机器人 / 营销与测肤总闸（默认折叠）',
    core: false,
    dependsOn: [],
  },
];

export const SETUP_STEPS: readonly SetupStepDef[] = [
  // ─── 0 底座与公网入口 ───
  {
    key: 'foundation.infra',
    stage: 'foundation',
    title: '数据库与 Redis 连通',
    summary: 'DB / Redis 连通性',
    unlocks: '系统可持久化数据，分布式锁、Redis 缓存与限流可用',
    risk: '数据库不可达时 API 无法启动；Redis 不可用会导致支付锁、客服会话与限流异常',
    required: true,
    dependsOn: [],
  },
  {
    key: 'foundation.super_admin',
    stage: 'foundation',
    title: '超级管理员账号',
    summary: '至少 1 个启用中的超管',
    unlocks: '可进入管理后台并授权其他角色',
    risk: '没有启用中的超管将无人能配置后续步骤',
    required: true,
    dependsOn: [],
  },
  {
    key: 'foundation.public_url',
    stage: 'foundation',
    title: '公网 API 地址',
    summary: 'PUBLIC_API_URL（https，非 localhost）',
    unlocks: '微信回调、JS-SDK 签名、支付回调与派生回调地址可用',
    risk: '未配置或非 https 时，小程序登录、支付回调与企微回调全部失败',
    required: true,
    dependsOn: [],
    fields: [{ key: 'PUBLIC_API_URL', group: 'base' }],
  },
  {
    key: 'foundation.miniapp_basic',
    stage: 'foundation',
    title: '小程序基础配置',
    summary: 'WX_APP_ID / WX_APP_SECRET',
    unlocks: '小程序登录、支付调起与订阅消息可用',
    risk: '未配置时小程序无法登录、无法调起支付',
    required: true,
    dependsOn: [],
    fields: [
      { key: 'WX_APP_ID', group: 'miniapp' },
      { key: 'WX_APP_SECRET', group: 'miniapp' },
    ],
  },

  // ─── 1 小程序与企微 ───
  {
    key: 'miniapp.access',
    stage: 'wecom_miniapp',
    title: '小程序凭据探测（access_token）',
    summary: 'WX_APP_ID / WX_APP_SECRET 探测可用',
    unlocks: '确认小程序凭据可换取 access_token，后续登录/支付/订阅消息链路可用',
    risk: '凭据错误或 IP 白名单未放行时，小程序登录与支付全部失败',
    required: true,
    dependsOn: ['foundation.miniapp_basic'],
    probes: ['miniapp.token'],
  },
  {
    key: 'wecom.access',
    stage: 'wecom_miniapp',
    title: '企微自建应用凭据与组织探测',
    summary: 'gettoken + 根部门部门数 > 0',
    unlocks: '企微通讯录同步、员工登录、侧边栏与消息推送可用',
    risk: '凭据错误 / 可信 IP 未配置 / 可见范围为空时，员工同步与登录全部失败',
    required: true,
    dependsOn: ['foundation.miniapp_basic'],
    probes: ['wecom.org'],
    fields: [
      { key: 'WX_WORK_CORP_ID', group: 'wecom' },
      { key: 'WX_WORK_SECRET', group: 'wecom' },
      { key: 'WX_WORK_AGENT_ID', group: 'wecom' },
      { key: 'WX_WORK_CALLBACK_TOKEN', group: 'wecom' },
      { key: 'WX_WORK_CALLBACK_AES_KEY', group: 'wecom' },
      { key: 'WX_WORK_STAFF_DEPARTMENT_ID', group: 'wecom' },
    ],
  },
  {
    key: 'wecom.manual',
    stage: 'wecom_miniapp',
    title: '企微 / 小程序后台人工核对',
    summary: '合法域名、可见范围、统一回调、成员手机号',
    unlocks: '确保微信侧后台配置与本地参数一致，避免回调失败与手机号为空',
    risk: '任一项未配置都会造成「参数正确但线上不可用」的隐蔽故障',
    required: true,
    manual: true,
    dependsOn: ['wecom.access'],
    manualItems: [
      '小程序后台 → 开发管理 → 开发设置 → 服务器域名：request / uploadFile / downloadFile 合法域名已加入公网 API 域名（https）',
      '企微后台 → 应用管理 → 自建应用：可见范围已包含全部门店员工（否则侧边栏与消息不可达）',
      '企微后台 → 自建应用 → 接收消息：API 接收 URL 已统一为 https://<PUBLIC_API_URL>/api/wecom/callback，并勾选「微信客服消息和事件」',
      '企微后台无「手机号读取权限」开关：确认员工本人已在企微通讯录填写手机号且在自建应用可见范围内（2022-06-20 之后新建的自建应用，读取成员接口不返回手机号，需员工 OAuth 授权或到管理端「渠道组织 → 美容师配对」手工维护）',
      '企微后台 → 应用管理 → 微信客服：已授权自建应用并绑定客服账号（启用客服时必配，可在「按需扩展」配置）',
    ],
  },

  // ─── 2 数据中台对接 ───
  {
    key: 'itemcode.credentials',
    stage: 'itemcode',
    title: '一物一码中台凭据',
    summary: 'API 地址 / AppID / Secret / 品牌 / 总开关',
    unlocks: '可同步经销商/门店/美容师/产品字典，接收核销撤销事件，签发员工票',
    risk: '未启用或凭据不全时，三端组织无法打通、扫码领分与员工端登录不可用',
    required: true,
    dependsOn: [],
    probes: ['itemcode.probe', 'itemcode.scopes', 'itemcode.dict'],
    fields: [
      { key: 'ITEMCODE_API_URL', group: 'itemcode' },
      { key: 'ITEMCODE_APP_ID', group: 'itemcode' },
      { key: 'ITEMCODE_APP_SECRET', group: 'itemcode' },
      { key: 'ITEMCODE_BRAND_ID', group: 'itemcode' },
      { key: 'ITEMCODE_ENABLED', group: 'itemcode' },
    ],
  },
  {
    key: 'itemcode.manual',
    stage: 'itemcode',
    title: '中台侧人工核对（不可自动探测）',
    summary: 'mono 凭据备注 / scope / mallBaseUrl / 非 staging',
    unlocks: '确保门店精准归因、员工票签发与美导-门店绑定链路在 mono 侧已授权',
    risk: '未勾选 scope 或连到 staging 时，探测可通过但真实业务调用 403 或数据串库',
    required: true,
    manual: true,
    dependsOn: ['itemcode.credentials'],
    manualWarning:
      '以下为 mono（一物一码中台）侧人工核对项，自动探测无法覆盖；请逐项到 mono 管理后台确认后勾选。',
    manualItems: [
      'mono 开放凭据备注中标注「美丽俱乐部」（便于对账与排障，避免与其他品牌凭据混用）',
      '凭据 scope 已勾选 staff:ticket（员工票换会话）与 write:guide_stores（美导-门店绑定）',
      '凭据 scope 已勾选 query:guide_stores（美导服务门店查询）',
      '凭据 scope 已勾选 query:person_map（人员主映射对账；当前 14 项无副作用 scope 探活清单未包含该接口，需人工确认）',
      'mono brand_conf.mallBaseUrl 已指向本实例公网地址（小程序/员工端跳转链接用）',
      '确认连接的是生产 mono 环境，而非 staging / 测试环境（staging 数据会串到生产）',
    ],
  },
  {
    key: 'itemcode.inbound',
    stage: 'itemcode',
    title: '双向接收信号指示灯',
    summary: 'mono 发件箱事件 / 员工票换会话 / 企微 session 最近到达时间',
    unlocks: '确认 mono → meiliclub 反向通道畅通（核销撤销事件、员工票、企微登录）',
    risk: '反向通道不通时，退货不会扣回积分、员工端登录与核销事件无法接收',
    required: false,
    dependsOn: ['itemcode.credentials'],
  },

  // ─── 3 三端组织与门店打通（9 步必填链 + 2 步应急可选）───
  // v2 顺序（item 234 P1）：字典全量 → 人员主映射对账 → org.projection 首次全量 →
  // 覆盖率校验 → 部门映射/配对 → 活码/区域码；旧 org.wecom_org/org.phones 改为应急可选
  // （保留 key 兼容已有 SETUP_WIZARD_STATE 确认/跳过记录）。
  {
    key: 'org.dealers',
    stage: 'org_store',
    title: '① 同步中台经销商与门店',
    summary: 'Dealer / Store 行数',
    unlocks: '门店、经销商与门店归属关系落到本地库',
    risk: '未同步时后续美容师、门店活码、区域码全部无数据可挂',
    required: true,
    dependsOn: [],
    actionPath: '/channel-org?tab=dealers-guides&from=setup',
  },
  {
    key: 'org.experts',
    stage: 'org_store',
    title: '② 同步中台专家（美容师）',
    summary: 'StoreStaff 行数及门店关联',
    unlocks: '美容师名单可参与人员主映射对账、配对与门店活码员工汇总',
    risk: '未同步或未关联门店时，专家无法归属门店、活码缺员工',
    required: true,
    dependsOn: ['org.dealers'],
    actionPath: '/channel-org?tab=beauticians&from=setup',
  },
  {
    key: 'org.person_map',
    stage: 'org_store',
    title: '③ 人员主映射对账（person_map）',
    summary: 'StoreStaff / Employee / StaffAccount 的 personExtId 回填',
    unlocks:
      '用 mono 人员主档主键 personExtId 把美容师、企微员工与员工账号关联为同一人，org.projection 才能按主键准确投影',
    risk: '未对账时 org.projection 只能靠企微 userid / 手机号兜底匹配，容易产生未匹配（no_match）或错配',
    required: true,
    dependsOn: ['org.experts'],
    actionPath: '/settings/itemcode?from=setup',
    note: '调用 itemcode.reconcilePersonMaster（GET /open/mall/query/person_map，只补空不覆盖，多命中/无命中进人工清单）。需凭据已勾选 query:person_map scope。',
  },
  {
    key: 'org.projection',
    stage: 'org_store',
    title: '④ 等待/校验 Mono org.projection 首次全量',
    summary: '已应用 revision 与最近到达时间',
    unlocks:
      'Mono 作为组织/人员唯一真理源，把在职员工、美容师配对与门店归属投影到本地（仅更新 mono 管辖字段）',
    risk: '未收到投影时员工入离职、改名、调店不会同步，后台仍按旧数据分配客户与业绩',
    required: true,
    dependsOn: ['org.person_map'],
    actionPath: '/settings/masterdata?from=setup',
    note: '需 Mono 侧开启组织人员投影推送（POST /api/open/itemcode/events，HMAC 与一物一码凭据同源）；首次收到 full=true 的全量投影并应用后，本步自动就绪。',
  },
  {
    key: 'org.coverage',
    stage: 'org_store',
    title: '⑤ 主数据覆盖率校验',
    summary: '门店 externalId 覆盖、美容师归属门店、personExtId / wecomUserid 回填率',
    unlocks: '确认切换 MONO 托管前本地主数据与 Mono 键基本对齐，避免大量仅本地行',
    risk: '覆盖率过低时切到 MONO 会有大量行无法被 Mono 纳管，配对与门店归属错位',
    required: true,
    dependsOn: ['org.projection'],
    actionPath: '/settings/masterdata?from=setup',
  },
  {
    key: 'org.wecom_org',
    stage: 'org_store',
    title: '⑥ 应急兼容：同步企微组织与员工',
    summary: 'WecomDepartment / Employee 行数（可选，应急补跑）',
    unlocks: '应急兼容：手动拉取企微部门树与成员，用于补齐组织与部门映射前置数据',
    risk: '仅应急需要；未同步时不影响 Mono org.projection 主链路',
    required: false,
    skippable: true,
    dependsOn: ['org.dealers'],
    actionPath: '/channel-org?tab=employees&from=setup',
    note: '日常组织与人员主数据以 Mono 推送的 org.projection 为准；主数据托管模式为 MONO 时后台「从企微同步」入口会被禁用（仅超管可切回 LOCAL 后应急补跑）。',
  },
  {
    key: 'org.phones',
    stage: 'org_store',
    title: '⑦ 可选：员工手机号覆盖率',
    summary: '员工手机号覆盖率 ≥ 80%',
    unlocks: '美容师 ↔ 企微员工可按手机号自动配对（已有 personExtId / wecomUserid 时可跳过）',
    risk: '手机号缺失会导致仅靠手机号的美容师无法配对、积分与业绩归属错位',
    required: false,
    skippable: true,
    dependsOn: ['org.wecom_org'],
    actionPath: '/channel-org?tab=beauticians&from=setup',
    note: '企微「读取成员」接口仅对 2022-06-20 之前创建的自建应用返回手机号，之后新建的自建应用无论怎么配置都不会返回（企微后台也没有对应的手机号权限开关）；同步拿不到时，请到「管理端 → 门店与渠道 → 渠道组织与人员 → 美容师配对 Tab → 右上『维护员工手机号』按钮（或成员表格行内『设手机号』）」手工补全（4/5 即达 80%）。主数据托管 MONO 下该手工入口会被禁用，以 Mono 人员主档 phone 为准。',
  },
  {
    key: 'org.dept_mapping',
    stage: 'org_store',
    title: '⑧ 企微部门 ↔ 门店映射',
    summary: '已映射部门数 > 0',
    unlocks: '企微部门下员工可按门店聚合接待，且用于缺员工诊断',
    risk: '未映射时门店无法通过部门聚合员工，批量活码会报「未映射部门」',
    required: true,
    dependsOn: ['org.coverage'],
    actionPath: '/channel-org?tab=dept-mapping&from=setup',
  },
  {
    key: 'org.pairing',
    stage: 'org_store',
    title: '⑨ 美容师 ↔ 企微员工配对',
    summary: '已配对 StoreStaff 数 > 0',
    unlocks: '美容师与企微员工一一对应，业绩/积分/侧边栏身份打通',
    risk: '未配对时美容师无法使用员工端、积分归属错误',
    required: true,
    dependsOn: ['org.dept_mapping'],
    actionPath: '/channel-org?tab=beauticians&from=setup',
  },
  {
    key: 'org.store_livecode',
    stage: 'org_store',
    title: '⑩ 批量生成门店活码',
    summary: 'preflight 无阻塞（已绑定且无缺员工/待生成）',
    unlocks: '每家门店有一店一码，顾客扫码后由店内员工接待',
    risk: '缺员工或未生成时，门店无法承接站外获客与扫码进店',
    required: true,
    dependsOn: ['org.pairing'],
    probes: ['org.livecode_preflight'],
    actionPath: '/live-codes?tab=store&from=setup',
  },
  {
    key: 'org.area_code',
    stage: 'org_store',
    title: '⑪ 区域码 / 默认全局码',
    summary: '启用中的区域码 > 0',
    unlocks: '未绑定门店的顾客可按区域就近分配门店与员工',
    risk: '无启用区域码时，无门店归属的扫码/加好友无法就近分配',
    required: true,
    dependsOn: ['org.store_livecode'],
    actionPath: '/live-codes?tab=area&from=setup',
  },

  // ─── 4 支付与收款 ───
  {
    key: 'payment.credentials',
    stage: 'payment',
    title: '支付模式与凭据',
    summary: '按 WX_PAY_MODE 校验所选分支必填项、AppID 一致性与私钥解析',
    unlocks: '小程序 JSAPI 下单、退款与支付回调验签可用',
    risk: '凭据缺失、AppID 不一致或私钥无法解析时，下单/退款直接失败',
    required: true,
    dependsOn: [],
    fields: [
      { key: 'WX_PAY_MODE', group: 'wepay', branch: 'common' },
      { key: 'WX_PAY_APP_ID', group: 'wepay', branch: 'common' },
      { key: 'WX_PAY_MCH_ID', group: 'wepay', branch: 'direct' },
      { key: 'WX_PAY_API_KEY', group: 'wepay', branch: 'direct' },
      { key: 'WX_PAY_SERIAL_NO', group: 'wepay', branch: 'direct' },
      { key: 'WX_PAY_PRIVATE_KEY_PEM', group: 'wepay', branch: 'direct' },
      { key: 'WX_PAY_PUBLIC_KEY_ID', group: 'wepay', branch: 'direct' },
      { key: 'WX_PAY_PUBLIC_KEY_PEM', group: 'wepay', branch: 'direct' },
      { key: 'WX_PAY_PRIVATE_KEY_PATH', group: 'wepay', branch: 'direct' },
      { key: 'WX_PAY_PUBLIC_KEY_PATH', group: 'wepay', branch: 'direct' },
      { key: 'WX_PAY_SUB_MCH_ID', group: 'wepay', branch: 'partner' },
      { key: 'WX_PAY_SUB_APP_ID', group: 'wepay', branch: 'partner' },
      { key: 'WX_PAY_BRAND_SHARING_ENABLED', group: 'wepay', branch: 'partner' },
      { key: 'WX_PAY_SP_BRAND_MCH_NAME', group: 'wepay_sp', branch: 'partner' },
      { key: 'WX_PAY_SP_MCH_ID', group: 'wepay_sp', branch: 'partner' },
      { key: 'WX_PAY_SP_API_KEY', group: 'wepay_sp', branch: 'partner' },
      { key: 'WX_PAY_SP_SERIAL_NO', group: 'wepay_sp', branch: 'partner' },
      { key: 'WX_PAY_SP_PRIVATE_KEY_PEM', group: 'wepay_sp', branch: 'partner' },
      { key: 'WX_PAY_SP_PUBLIC_KEY_ID', group: 'wepay_sp', branch: 'partner' },
      { key: 'WX_PAY_SP_PUBLIC_KEY_PEM', group: 'wepay_sp', branch: 'partner' },
      { key: 'WX_PAY_SP_PRIVATE_KEY_PATH', group: 'wepay_sp', branch: 'partner' },
      { key: 'WX_PAY_SP_PUBLIC_KEY_PATH', group: 'wepay_sp', branch: 'partner' },
    ],
  },
  {
    key: 'payment.manual',
    stage: 'payment',
    title: '商户平台人工核对',
    summary: '商户号绑 AppID / APIv3 协议 / 证书与回调',
    unlocks: '确保微信商户平台侧配置与本地凭据匹配，支付与退款可真实走通',
    risk: '未绑定 AppID 或未开通 APIv3 协议时，下单会报签名/权限错误',
    required: true,
    manual: true,
    dependsOn: ['payment.credentials'],
    manualItems: [
      '微信商户平台 → 产品中心 → AppID 账号管理：商户号已绑定小程序 AppID（与 WX_APP_ID 一致）',
      '微信商户平台 → 账户中心 → API 安全：已设置 APIv3 密钥并开通 APIv3 协议',
      '已上传商户 API 证书（apiclient_cert.pem / apiclient_key.pem）并把序列号填入 WX_PAY_SERIAL_NO',
      '已下载微信支付公钥并填入 WX_PAY_PUBLIC_KEY_ID / PEM（或平台证书）',
      '支付回调地址公网可达：https://<PUBLIC_API_URL>/api/payment/wechat/notify',
    ],
  },

  // ─── 5 AI 接入与开业冷启动 ───
  {
    key: 'ai.llm',
    stage: 'ai_launch',
    title: 'LLM 默认接入与最小对话冒烟',
    summary: '默认 LlmConfig 就绪，可列出模型并完成最小对话',
    unlocks: '客服自动接待、侧边栏 Copilot、员工端小芬与测肤等 AI 场景可用',
    risk: '未配置或接入停用时，所有 AI 能力不可用（自动回复退化为人工/模板）',
    required: true,
    dependsOn: [],
    probes: ['ai.models', 'ai.chat'],
    fields: [{ key: 'LLM_DEFAULT_CONFIG_ID', group: 'llm' }],
    actionPath: '/settings/ai?from=setup',
  },
  {
    key: 'launch.catalog',
    stage: 'ai_launch',
    title: '开业基础数据',
    summary: '至少 1 个上架商品 / 启用会员等级 / 到店券模板',
    unlocks: '小程序可展示并售卖商品，会员成长与到店券核销可用',
    risk: '缺少上架商品/等级/到店券时，小程序首页与扫码领分链路为空',
    required: true,
    dependsOn: [],
    actionPath: '/products?from=setup',
  },
  {
    key: 'launch.welcome',
    stage: 'ai_launch',
    title: '加好友欢迎语与卡片预览',
    summary: '默认卡片封面文件存在，欢迎语可预览',
    unlocks: '顾客加企微好友后收到图文欢迎语与默认卡片',
    risk: '默认封面缺失会导致企微卡片发送失败；欢迎语未配置时走内置默认文案',
    required: true,
    dependsOn: [],
    actionPath: '/live-codes?tab=welcome&from=setup',
  },
  {
    key: 'launch.staff_login',
    stage: 'ai_launch',
    title: '员工端企微首登回填检查',
    summary: 'StaffAccount.wecomUserid 回填情况',
    unlocks: '员工端小芬/早报/话术等企微相关能力可识别员工企微身份',
    risk: '未回填时员工端企微能力不可用；员工用企微登录一次即可自动回填',
    required: false,
    dependsOn: [],
    actionPath: '/channel-org?tab=staff-wallet&from=setup',
  },

  // ─── 6 按需扩展 ───
  {
    key: 'extra.kf',
    stage: 'optional',
    title: '微信客服（KF）',
    summary: 'WX_WORK_KF_* 接入配置',
    unlocks: '微信客服会话接入、AI 接待与人工工作台可用',
    risk: '未配置时客服工作台无会话来源，不影响商城与门店基础链路',
    required: false,
    skippable: true,
    dependsOn: [],
    fields: [
      { key: 'WX_WORK_KF_SECRET', group: 'kf_access' },
      { key: 'WX_WORK_KF_TOKEN', group: 'kf_access' },
      { key: 'WX_WORK_KF_ENCODING_AES_KEY', group: 'kf_access' },
      { key: 'WX_WORK_KF_OPEN_KFID', group: 'kf_access' },
    ],
    actionPath: '/settings/wechat?from=setup',
  },
  {
    key: 'extra.embedding',
    stage: 'optional',
    title: 'Embedding / 知识库向量检索',
    summary: '向量接入 LlmConfig 或历史 EMBEDDING_* 三项',
    unlocks: '知识库启用「向量 + 关键词」双轨检索，提升回答召回',
    risk: '未配置时知识库退化为纯关键词检索，仍可用',
    required: false,
    skippable: true,
    dependsOn: [],
    fields: [
      { key: 'EMBEDDING_LLM_CONFIG_ID', group: 'embedding' },
      { key: 'EMBEDDING_MODEL', group: 'embedding' },
      { key: 'EMBEDDING_DIM', group: 'embedding' },
    ],
    actionPath: '/settings/ai?from=setup',
  },
  {
    key: 'extra.asr',
    stage: 'optional',
    title: '语音识别（ASR）',
    summary: '商城导购助手 ASR 接入',
    unlocks: '小程序语音提问可转文字后交给导购助手',
    risk: '未配置时语音输入不可用，文字对话不受影响',
    required: false,
    skippable: true,
    dependsOn: [],
    fields: [
      { key: 'ASR_LLM_CONFIG_ID', group: 'mall_assistant' },
      { key: 'ASR_MODEL', group: 'mall_assistant' },
    ],
  },
  {
    key: 'extra.merchant_profit',
    stage: 'optional',
    title: '商户进件与分账',
    summary: 'PROFIT_SHARING_ENABLED 与分账参数',
    unlocks: '服务商模式下的特约商户进件、分账规则与分账执行可用',
    risk: '未启用时仅影响服务商分账链路，不影响基础支付',
    required: false,
    skippable: true,
    dependsOn: [],
    fields: [
      { key: 'PROFIT_SHARING_ENABLED', group: 'profit_sharing' },
      { key: 'PROFIT_SHARING_CAP_BPS', group: 'profit_sharing' },
    ],
    actionPath: '/merchants?from=setup',
  },
  {
    key: 'extra.aibot',
    stage: 'optional',
    title: '经营洞察机器人（AIBOT）',
    summary: 'AIBOT_ENABLED + 机器人凭据',
    unlocks: '企微智能机器人长连接与每日经营日报',
    risk: '未配置时经营洞察机器人不可用；开启后需重启 API 才生效',
    required: false,
    skippable: true,
    dependsOn: [],
    fields: [
      { key: 'AIBOT_ENABLED', group: 'aibot' },
      { key: 'WX_WORK_AIBOT_ID', group: 'aibot' },
      { key: 'WX_WORK_AIBOT_SECRET', group: 'aibot' },
    ],
    note: 'AIBOT_ENABLED / 机器人凭据保存后需重启 API 才建立长连接。',
  },
  {
    key: 'extra.marketing_skin',
    stage: 'optional',
    title: '营销与测肤总闸',
    summary: '测肤软测总闸与每日限额',
    unlocks: '软测肤（拍照测肤）与相关营销能力可用',
    risk: '未开启时测肤相关入口不可用，不影响其他业务',
    required: false,
    skippable: true,
    dependsOn: [],
    fields: [
      { key: 'SKIN_SOFT_TEST_ENABLED', group: 'skin' },
      { key: 'SKIN_DAILY_LIMIT', group: 'skin' },
    ],
  },
];

export const SETUP_STEP_KEYS = SETUP_STEPS.map((s) => s.key);

/**
 * 初始化引导页准入权限（超管恒可进入；其余任一命中即可）：
 * 页面导航、后端 setup 三个接口、admin-nav 守卫共用同一清单。
 */
export const SETUP_ACCESS_PERMISSIONS = [
  'system:read',
  'setting:base:read',
  'setting:channel:read',
  'setting:payment:read',
  'setting:ai:read',
  'setting:rules:read',
  'setting:itemcode:read',
  'itemcode:read',
  'employee:read',
  'channel:read',
  'livecode:read',
  'areacode:read',
] as const;

/** 是否可进入初始化引导（纯函数，前后端共用） */
export const canAccessSetup = (
  user:
    | {
        permissions?: string[];
        roles?: Array<{ slug?: string | null } | null> | null;
      }
    | null
    | undefined,
): boolean => {
  if (!user) return false;
  if ((user.roles ?? []).some((r) => r?.slug === 'super_admin')) return true;
  const perms = new Set(user.permissions ?? []);
  return SETUP_ACCESS_PERMISSIONS.some((p) => perms.has(p));
};

export const getSetupStepDef = (key: string): SetupStepDef | undefined =>
  SETUP_STEPS.find((s) => s.key === key);

export const getSetupStageDef = (key: string): SetupStageDef | undefined =>
  SETUP_STAGES.find((s) => s.key === key);

// ============================================
// 主动探针：mono 全链路 scope 探活清单 + 错误码修复指引
// ============================================

/**
 * 无副作用 scope 探活清单（14 项）：
 * 对 /open/mall/* 传 `{}`：缺 scope → 403 SCOPE_DENIED；已有 scope → 422 INVALID_PARAM（无写入副作用）。
 * 只读字典取 200；写接口传空对象不会通过参数校验。
 */
export interface ItemcodeScopeProbeDef {
  scope: string;
  method: 'GET' | 'POST';
  path: string;
  label: string;
}

export const ITEMCODE_SCOPE_PROBES: readonly ItemcodeScopeProbeDef[] = [
  {
    scope: 'dict:read',
    method: 'GET',
    path: '/open/mall/dict/dealers?pageSize=1',
    label: '字典读取',
  },
  { scope: 'code:inspect', method: 'POST', path: '/open/mall/code/inspect', label: '码查验' },
  { scope: 'code:verify', method: 'POST', path: '/open/mall/code/verify', label: '码校验' },
  { scope: 'code:claim', method: 'POST', path: '/open/mall/code/claim', label: '码核销' },
  {
    scope: 'query:inventory',
    method: 'GET',
    path: '/open/mall/query/inventory',
    label: '库存查询',
  },
  {
    scope: 'query:transfers',
    method: 'GET',
    path: '/open/mall/query/transfers',
    label: '调拨查询',
  },
  {
    scope: 'query:performance',
    method: 'GET',
    path: '/open/mall/query/performance',
    label: '业绩查询',
  },
  { scope: 'query:overview', method: 'GET', path: '/open/mall/query/overview', label: '总览查询' },
  { scope: 'query:products', method: 'GET', path: '/open/mall/query/products', label: '产品查询' },
  {
    scope: 'query:customer_activity',
    method: 'GET',
    path: '/open/mall/query/customer_activity',
    label: '顾客活动查询',
  },
  {
    scope: 'query:store_metrics',
    method: 'GET',
    path: '/open/mall/query/store_metrics',
    label: '门店指标查询',
  },
  {
    scope: 'query:guide_overview',
    method: 'GET',
    path: '/open/mall/query/guide_overview',
    label: '美导巡店看板',
  },
  {
    scope: 'query:guide_stores',
    method: 'GET',
    path: '/open/mall/query/guide_stores',
    label: '美导服务门店查询',
  },
  {
    scope: 'write:guide_stores',
    method: 'POST',
    path: '/open/mall/guide/set_stores',
    label: '美导-门店绑定',
  },
];

/** mono 开放通道错误码 → 修复指引（前端直接展示 hint，不在前端写 switch-case） */
export const MONO_ERROR_HINTS: Record<string, string> = {
  SCOPE_DENIED:
    '中台凭据缺少该接口 scope：请到 mono 管理后台 /openchannel 凭据编辑页勾选缺失 scope（write:guide_stores 与 staff:ticket 需手动勾选）',
  SCOPE_NOT_FOUND:
    '中台未找到对应 scope 定义：请确认 mono 版本已支持该接口，或在凭据页重新勾选全部 scope',
  SIGN_INVALID:
    '签名不匹配：核对 ITEMCODE_APP_SECRET 是否与 mono 凭据一致（是否最近重置过），保存后重新探测',
  UNKNOWN_APP_ID: 'AppID 不存在或凭据已停用：核对 ITEMCODE_APP_ID，并到 mono 凭据页确认状态为启用',
  SIGN_EXPIRED: '请求时间戳超出 ±5 分钟窗口：检查 API 服务器与 mono 服务器时钟是否同步（NTP 校时）',
  NONCE_REUSED: 'nonce 被复用：请稍后重试；若持续出现请检查是否有代理重复转发请求',
  BRAND_MISMATCH: '码所属品牌不在凭据授权品牌内：检查凭据 brandIds 与 ITEMCODE_BRAND_ID',
  INVALID_PARAM:
    '中台返回参数校验失败（探活场景属预期：scope 已授权且无写入副作用）；若为真实业务调用请检查请求参数',
  NOT_CONFIGURED: '本地凭据未配置或 ITEMCODE_ENABLED 未开启：请先填写并保存凭据',
  NETWORK: '无法连接中台：检查 ITEMCODE_API_URL 是否可达、服务器出网与 DNS、防火墙/白名单',
  INTERNAL_ERROR:
    '中台返回 500：多为 mono 漏执行手工 SQL 迁移（见部署清单），请按该端点核对 mono 侧迁移是否已执行',
  HTTP_500:
    '中台返回 500：多为 mono 漏执行手工 SQL 迁移（见部署清单），请按该端点核对 mono 侧迁移是否已执行',
  UNKNOWN: '未知错误：请查看 API 日志定位（探针已记录原始错误）',
};

/** 通用探针错误码补充（企微/微信/LLM 等） */
export const SETUP_PROBE_ERROR_HINTS: Record<string, string> = {
  WECOM_NOT_CONFIGURED: '企微凭据未配置：请先填写并保存 WX_WORK_CORP_ID / WX_WORK_SECRET 等',
  WECOM_GETTOKEN_FAILED:
    '企微 gettoken 失败：常见为 CorpID/Secret 错误（40001/40013）、服务器 IP 未加入自建应用「企业可信 IP」（60020）、接口无权限（48002）',
  WECOM_DEPARTMENTS_EMPTY:
    '企微根部门下没有可见部门：请检查自建应用可见范围与 WX_WORK_STAFF_DEPARTMENT_ID',
  WECOM_ERRCODE_40013: '无效的 CorpID：核对 WX_WORK_CORP_ID',
  WECOM_ERRCODE_40001: '无效的 Secret：核对 WX_WORK_SECRET 是否被重置',
  WECOM_ERRCODE_60020:
    '服务器 IP 不在企微可信 IP 白名单：到企微后台自建应用「企业可信 IP」添加服务器出口 IP',
  WECOM_ERRCODE_48002: '企微接口无权限：检查自建应用可见范围与通讯录权限',
  MINIAPP_NOT_CONFIGURED: '小程序凭据未配置：请先填写并保存 WX_APP_ID / WX_APP_SECRET',
  MINIAPP_TOKEN_FAILED:
    '小程序 access_token 获取失败：常见为 AppID/Secret 错误（40125）、IP 白名单未放行（40164）',
  LLM_NOT_READY:
    'LLM 默认接入未就绪：请到「系统设置 → AI 与模型接入」添加启用的 LlmConfig 并在本步选择',
  LLM_MODELS_FAILED: '模型列表拉取失败：检查 apiUrl 是否可达（勿填 localhost）、apiKey 是否正确',
  LLM_CHAT_FAILED: '最小对话冒烟失败：检查模型名、apiKey 余额与上下文长度限制',
  LIVE_CODE_CREDENTIAL_NOT_READY:
    '门店活码凭证未就绪：先完成「小程序与企微」阶段的企微凭据配置（WX_WORK_CORP_ID / WX_WORK_SECRET）',
  LIVE_CODE_PREFLIGHT_BLOCKED:
    '门店活码预检存在阻塞：按 blocker 明细补齐部门映射/员工配对后再执行批量生成',
  DICT_EMPTY: '中台 dealers 字典为空：确认中台已维护经销商数据，且凭据的品牌范围包含当前品牌',
  NOT_FOUND: '中台接口不存在（404）：核对 ITEMCODE_API_URL 是否包含正确的 /api 前缀与路径',
  UNKNOWN_PROBE: '未知探针 key：请刷新管理端页面后重试',
};

export const getSetupProbeErrorHint = (code: string | null | undefined): string | undefined => {
  if (!code) return undefined;
  return MONO_ERROR_HINTS[code] ?? SETUP_PROBE_ERROR_HINTS[code];
};

// ============================================
// UX 状态（SETUP_WIZARD_STATE 单条 JSON）
// ============================================

const SetupStampSchema = z.object({
  at: z.string(),
  byId: z.string().nullable().optional(),
  /** 人工确认时的备注（如核对项版本） */
  note: z.string().max(500).nullable().optional(),
});

export const SetupWizardStateSchema = z.object({
  /** 全部核心阶段完成后用户确认「完成初始化」的时间 */
  completedAt: z.string().nullable().optional(),
  completedById: z.string().nullable().optional(),
  /** 人工确认步骤：stepKey → 确认戳 */
  manualConfirmed: z.record(z.string(), SetupStampSchema).optional().default({}),
  /** 跳过步骤：stepKey → 跳过戳（仅 required=false 且 skippable 步骤） */
  skipped: z.record(z.string(), SetupStampSchema).optional().default({}),
  updatedAt: z.string().nullable().optional(),
});
export type SetupWizardState = z.infer<typeof SetupWizardStateSchema>;

export const SetupConfirmActionSchema = z.enum(['confirm_manual', 'skip', 'unskip', 'complete']);
export type SetupConfirmAction = z.infer<typeof SetupConfirmActionSchema>;

export const SetupRunProbeInputSchema = z.object({
  stepKey: z.string().min(1),
  probeKey: z.string().min(1).optional(),
});
export type SetupRunProbeInput = z.infer<typeof SetupRunProbeInputSchema>;

export const SetupConfirmStepInputSchema = z.object({
  stepKey: z.string().min(1).optional(),
  action: SetupConfirmActionSchema,
});
export type SetupConfirmStepInput = z.infer<typeof SetupConfirmStepInputSchema>;

export const parseSetupWizardState = (raw: string | null | undefined): SetupWizardState => {
  if (!raw) return { manualConfirmed: {}, skipped: {} };
  try {
    const parsed = SetupWizardStateSchema.safeParse(JSON.parse(raw));
    if (parsed.success) return parsed.data;
  } catch {
    // 损坏的 JSON 按空状态处理（仅 UX 态，不影响业务派生）
  }
  return { manualConfirmed: {}, skipped: {} };
};

/** 纯函数：应用一次 confirmSetupStep 动作，返回新状态（不修改入参） */
export const applySetupConfirmAction = (
  state: SetupWizardState,
  action: SetupConfirmAction,
  opts: { stepKey?: string; userId?: string | null; now?: string },
): SetupWizardState => {
  const now = opts.now ?? new Date().toISOString();
  const byId = opts.userId ?? null;
  const base: SetupWizardState = {
    ...state,
    manualConfirmed: { ...(state.manualConfirmed ?? {}) },
    skipped: { ...(state.skipped ?? {}) },
    updatedAt: now,
  };
  if (action === 'complete') {
    return { ...base, completedAt: now, completedById: byId };
  }
  const stepKey = opts.stepKey;
  if (!stepKey) return base;
  if (action === 'confirm_manual') {
    base.manualConfirmed[stepKey] = { at: now, byId };
    delete base.skipped[stepKey];
    return base;
  }
  if (action === 'skip') {
    base.skipped[stepKey] = { at: now, byId };
    delete base.manualConfirmed[stepKey];
    return base;
  }
  // unskip
  delete base.skipped[stepKey];
  return base;
};

// ============================================
// 派生结果（setupStatus / runSetupProbe 出参）
// ============================================

export interface SetupProbeError {
  code: string;
  message: string;
  hint?: string;
}

export interface SetupProbeResult {
  probeKey: string;
  ok: boolean;
  summary: string;
  detail?: Record<string, unknown>;
  error?: SetupProbeError | null;
  durationMs: number;
  checkedAt: string;
  /** 命中进程内缓存（同 settingsVersion 且未过期） */
  cached: boolean;
  settingsVersion: number;
}

export interface SetupStepResult {
  key: string;
  stageKey: SetupStageKey;
  title: string;
  summary: string;
  status: SetupStepStatus;
  required: boolean;
  manual: boolean;
  skippable: boolean;
  dependsOn: string[];
  /** 前置未完成 → 锁定 */
  locked: boolean;
  /** 锁定原因（未完成的前置阶段/步骤标题） */
  lockedBy: string[];
  metrics: Record<string, unknown>;
  blockers: string[];
  warnings: string[];
  manualConfirmed: boolean;
  manualConfirmedAt: string | null;
  skipped: boolean;
  skippedAt: string | null;
  /** 该步骤最近一次主动探针结果（来自进程内缓存，同 settingsVersion） */
  probeResults: SetupProbeResult[];
}

export interface SetupStageResult {
  key: SetupStageKey;
  index: number;
  title: string;
  description: string;
  core: boolean;
  dependsOn: SetupStageKey[];
  status: SetupStageStatus;
  locked: boolean;
  lockedBy: string[];
  /** 必填步骤完成数 / 必填步骤总数 */
  requiredDone: number;
  requiredTotal: number;
  steps: SetupStepResult[];
}

export interface SetupNextStep {
  key: string;
  title: string;
  stageKey: SetupStageKey;
  stageTitle: string;
}

export interface SetupStatusResult {
  checkedAt: string;
  settingsVersion: number;
  stages: SetupStageResult[];
  steps: SetupStepResult[];
  coreStageTotal: number;
  coreStageCompleted: number;
  coreCompleted: boolean;
  nextStep: SetupNextStep | null;
  completedAt: string | null;
  completedById: string | null;
}

export interface SetupRunProbeResult {
  stepKey: string;
  settingsVersion: number;
  results: SetupProbeResult[];
}

export interface SetupConfirmStepResult {
  success: true;
  state: SetupWizardState;
}

export const SETUP_CORE_STAGE_TOTAL = SETUP_STAGES.filter((s) => s.core).length;

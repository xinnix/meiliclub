/**
 * 管理端「数据重置（初始化）」表分类单一来源。
 *
 * 分类原则（逐表核对 infra/database/prisma/schema.prisma）：
 *   1. 硬保护（DATA_RESET_HARD_PROTECTED_TABLES）：凭据 / 权限 / 配置 / 支付商户身份类表。
 *      清空它们会导致后台无法登录、权限体系丢失、平台参数与对接凭据丢失、支付进件身份丢失，
 *      因此永不参与重置，也不允许通过外键闭包被连带清空。
 *   2. 测试业务数据（DATA_RESET_GROUPS.test，预设勾选）：测试期间由业务操作产生的运行数据。
 *      该分组必须对 PostgreSQL 外键闭合（引用其中任意表的表也必须在同一分组内），
 *      由 data-reset.spec.ts 解析 schema.prisma 自动断言。
 *   3. 基础 / 参考数据（DATA_RESET_GROUPS.basic，默认不勾选）：种子数据与运营配置类数据。
 *      可由超管按需手动勾选重置；若因外键闭包需要补勾其他表，服务端会明确列出。
 *
 * 新增 Prisma model / 表时必须在此归类（可重置分组或硬保护清单二选一），
 * 否则 infra/shared/src/data-reset.spec.ts 会失败，防止漏判。
 */

export interface DataResetTableDef {
  name: string;
  comment: string;
}

export interface DataResetGroupDef {
  key: 'test' | 'basic';
  name: string;
  desc: string;
  tables: readonly DataResetTableDef[];
}

/** 执行重置时必须输入的确认词（前后端同源校验） */
export const DATA_RESET_CONFIRM_TEXT = '重置';

/**
 * 硬保护清单（永不参与重置）：
 * - admins / roles / permissions / admin_roles / role_permissions / admin_refresh_tokens：
 *   后台账号、角色、权限与登录态，清空即失去管理入口；
 * - system_settings：平台参数（业务配置 DB 真理源）；
 * - wecom_configs：企微应用凭据（corpId / token / encodingAESKey）；
 * - llm_configs / agent_profiles：AI 模型接入凭据与场景身份配置；
 * - merchants / merchant_applyments：微信支付特约商户身份与进件申请台账（含加密敏感信息）。
 */
export const DATA_RESET_HARD_PROTECTED_TABLES: readonly DataResetTableDef[] = [
  { name: 'admins', comment: '后台管理员账号' },
  { name: 'roles', comment: '后台角色' },
  { name: 'permissions', comment: '权限点' },
  { name: 'admin_roles', comment: '管理员-角色关联' },
  { name: 'role_permissions', comment: '角色-权限关联' },
  { name: 'admin_refresh_tokens', comment: '管理员刷新令牌' },
  { name: 'system_settings', comment: '平台参数配置' },
  { name: 'wecom_configs', comment: '企微应用凭据配置' },
  { name: 'llm_configs', comment: 'LLM 接入配置' },
  { name: 'agent_profiles', comment: 'AI 场景身份配置' },
  { name: 'merchants', comment: '支付商户（特约商户身份）' },
  { name: 'merchant_applyments', comment: '商户进件申请单台账' },
];

/**
 * 可重置表分组。
 *
 * test（测试业务数据，FK 闭合）覆盖：用户/联系人/归属/渠道绑定/员工端账号、
 * 订单与订单项/库存流水/购物车/地址、积分/成长值流水、优惠券发放与触达、
 * 营销触达与事件、裂变、测肤报告/服务档案、分账流水/批次/结算流水/账单、
 * 会话与 AI 运行/调用日志、通知与企微消息/事件、内容生成结果/互动/阅读回执、扫码流水。
 *
 * basic（基础 / 参考数据）覆盖：商品/分类/礼品、门店、员工、企微部门、服务项目与门店关联、
 * 券模板、分账规则、文章、知识库、风格模板、Tips，以及运营配置与同步游标。
 */
export const DATA_RESET_GROUPS: readonly DataResetGroupDef[] = [
  {
    key: 'test',
    name: '测试业务数据',
    desc: '用户 / 订单 / 积分 / 券 / 营销 / 会话 / 分账 / 内容 / 扫码等测试期间产生的业务运行数据（预设勾选）',
    tables: [
      // 用户 / 联系人 / 归属 / 渠道 / 员工端账号
      { name: 'users', comment: '小程序用户' },
      { name: 'user_refresh_tokens', comment: '用户刷新令牌' },
      { name: 'contacts', comment: '访客档案（企微联系人）' },
      { name: 'contact_memories', comment: '客户结构化记忆' },
      { name: 'advisor_assignments', comment: '专属顾问分配单（客户归属）' },
      { name: 'channel_bindings', comment: '渠道绑定（用户-门店/美容师）' },
      { name: 'staff_accounts', comment: '员工端影子账号' },
      { name: 'staff_points_accounts', comment: '员工积分账户' },
      { name: 'staff_points_ledgers', comment: '员工积分流水' },
      // 订单 / 库存 / 购物车 / 地址
      { name: 'orders', comment: '订单' },
      { name: 'order_items', comment: '订单商品明细' },
      { name: 'external_orders', comment: '公域订单（抖音等）与核销记录' },
      { name: 'product_stock_logs', comment: '商品库存流水' },
      { name: 'cart_items', comment: '购物车' },
      { name: 'addresses', comment: '收货地址' },
      // 积分 / 成长值 / 优惠券
      { name: 'points_ledgers', comment: '积分流水' },
      { name: 'growth_value_ledgers', comment: '成长值流水' },
      { name: 'points_notices', comment: '积分到账通知单' },
      { name: 'coupons', comment: '优惠券实例（发放/领取记录）' },
      { name: 'coupon_grants', comment: '券发放触达单' },
      { name: 'welcome_gift_claims', comment: '新人礼领取记录' },
      // 营销触达 / 裂变 / 事件
      { name: 'campaigns', comment: '计划群发任务' },
      { name: 'marketing_runs', comment: '营销策略触发记录' },
      { name: 'referral_relations', comment: '推荐裂变关系' },
      { name: 'send_events', comment: '侧边栏发送事件流水' },
      { name: 'events', comment: '统一事件流' },
      { name: 'landing_page_views', comment: 'Landing 页访问统计' },
      // 会话 / AI 运行与调用日志
      { name: 'pasted_conversations', comment: '粘贴对话（销售私聊片段）' },
      { name: 'conversation_sessions', comment: '对话会话' },
      { name: 'conversation_messages', comment: '对话消息' },
      { name: 'llm_call_logs', comment: 'LLM 调用日志' },
      { name: 'agent_runs', comment: 'Agent 执行审计' },
      { name: 'staff_agent_runs', comment: '员工端 AI 运行审计' },
      { name: 'staff_agent_actions', comment: '员工端 AI 待确认动作' },
      { name: 'copilot_tasks', comment: '销售跟进任务' },
      // 测肤 / 服务档案
      { name: 'skin_reports', comment: '测肤报告' },
      { name: 'user_service_profiles', comment: '用户服务档案' },
      { name: 'user_service_reminders', comment: '用户服务提醒' },
      // 内容生成结果 / 互动 / 阅读回执
      { name: 'content_assets', comment: '内容素材（生成/上传结果）' },
      { name: 'content_tasks', comment: '内容生产任务' },
      { name: 'moment_drafts', comment: '朋友圈草稿' },
      { name: 'staff_content_receipts', comment: '员工内容分发/发布回执' },
      { name: 'article_comments', comment: '资讯评论' },
      { name: 'article_comment_likes', comment: '资讯评论点赞' },
      { name: 'staff_article_reads', comment: '员工资讯已读回执' },
      // 扫码 / 事件收件箱
      { name: 'area_code_scans', comment: '区域码扫码日志' },
      { name: 'itemcode_claim_ledger', comment: '一物一码核销流水' },
      { name: 'itemcode_inbox_events', comment: '一物一码中台事件收件箱（旧）' },
      { name: 'itemcode_events', comment: '一物一码入站事件收件箱' },
      { name: 'store_group_chats', comment: '门店客户群群级快照' },
      // 企微消息 / 通知
      { name: 'wecom_messages', comment: '企微原始消息记录' },
      { name: 'wecom_events', comment: '企微回调事件记录' },
      { name: 'notifications', comment: '通知中心发件与投递记录' },
      // 分账流水 / 批次 / 结算流水 / 账单
      { name: 'store_settlement_records', comment: '门店应结凭证（到店券核销结算）' },
      { name: 'profit_sharing_ledgers', comment: '三方记账流水' },
      { name: 'settlement_statements', comment: '周期对账单' },
      { name: 'profit_sharing_batches', comment: '分账结算批次' },
      { name: 'profit_sharing_batch_items', comment: '分账批次明细' },
      { name: 'profit_sharing_orders', comment: '微信分账执行记录' },
      { name: 'profit_sharing_returns', comment: '微信分账回退记录' },
      { name: 'profit_sharing_bills', comment: '每日分账账单' },
      // 派生统计
      { name: 'store_health_snapshots', comment: '门店健康度快照' },
    ],
  },
  {
    key: 'basic',
    name: '基础 / 参考数据',
    desc: '商品 / 门店 / 员工 / 服务项目 / 券模板 / 分账规则 / 文章 / 知识库 / 风格模板 / Tips 等种子与运营配置数据（默认不勾选）',
    tables: [
      { name: 'products', comment: '商城商品' },
      { name: 'product_categories', comment: '商城商品分类' },
      { name: 'gifts', comment: '积分礼品' },
      { name: 'articles', comment: '资讯 / 文章' },
      { name: 'stores', comment: '门店' },
      { name: 'live_codes', comment: '企微「联系我」活码' },
      { name: 'area_codes', comment: '区域码' },
      { name: 'area_code_stores', comment: '区域码-门店关联' },
      { name: 'store_group_codes', comment: '门店客户群活码' },
      { name: 'acquisition_links', comment: '获客助手获客链接' },
      { name: 'employees', comment: '企业员工（销售顾问）' },
      { name: 'wecom_departments', comment: '企微部门树缓存' },
      { name: 'channel_dealers', comment: '经销商缓存' },
      { name: 'channel_store_staff', comment: '美容师缓存' },
      { name: 'customer_segments', comment: '客户分群' },
      { name: 'tag_defs', comment: '客户标签词表' },
      { name: 'membership_levels', comment: '会员等级' },
      { name: 'coupon_templates', comment: '券模板' },
      { name: 'welcome_gift_packs', comment: '新人礼活动配置' },
      { name: 'welcome_gift_pack_items', comment: '新人礼子券组合项' },
      { name: 'marketing_strategies', comment: '营销策略' },
      { name: 'agent_triggers', comment: '定时触发器' },
      { name: 'knowledge_nodes', comment: '知识库节点' },
      { name: 'knowledge_docs', comment: '知识文档' },
      { name: 'style_training_batches', comment: '语气风格训练批次' },
      { name: 'style_examples', comment: '语气风格样例' },
      { name: 'content_style_templates', comment: '内容风格模板' },
      { name: 'service_scenarios', comment: '服务场景配置' },
      { name: 'staff_task_rules', comment: '员工任务规则' },
      { name: 'skin_service_items', comment: '服务项目模板' },
      { name: 'service_categories', comment: '服务项目分类' },
      { name: 'store_service_items', comment: '门店-服务项目适用关系' },
      { name: 'skin_tips', comment: '护肤 Tips' },
      { name: 'profit_sharing_rules', comment: '分账比例规则' },
      { name: 'itemcode_products', comment: '一物一码产品字典缓存' },
      { name: 'itemcode_categories', comment: '一物一码产品类别' },
      { name: 'itemcode_sync_cursor', comment: '一物一码字典同步游标' },
      { name: 'kf_sync_cursors', comment: 'KF 消息同步游标' },
    ],
  },
];

/** 可重置表名 → 中文说明 */
export const DATA_RESET_TABLE_COMMENTS: Record<string, string> = Object.fromEntries([
  ...DATA_RESET_GROUPS.flatMap((g) => g.tables.map((t) => [t.name, t.comment] as const)),
  ...DATA_RESET_HARD_PROTECTED_TABLES.map((t) => [t.name, t.comment] as const),
]);

/** 可重置表名 → 分组 key */
export const DATA_RESET_TABLE_GROUP: Record<string, DataResetGroupDef['key']> = Object.fromEntries(
  DATA_RESET_GROUPS.flatMap((g) => g.tables.map((t) => [t.name, g.key] as const)),
);

/** 全部可重置表（白名单） */
export const DATA_RESET_RESETTABLE_TABLES: string[] = DATA_RESET_GROUPS.flatMap((g) =>
  g.tables.map((t) => t.name),
);

/** 预设「清空测试业务数据」表清单 */
export const DATA_RESET_PRESET_TEST_TABLES: string[] =
  DATA_RESET_GROUPS.find((g) => g.key === 'test')?.tables.map((t) => t.name) ?? [];

const HARD_PROTECTED_SET = new Set(DATA_RESET_HARD_PROTECTED_TABLES.map((t) => t.name));
const RESETTABLE_SET = new Set(DATA_RESET_RESETTABLE_TABLES);

export const isHardProtectedTable = (name: string): boolean => HARD_PROTECTED_SET.has(name);
export const isResettableTable = (name: string): boolean => RESETTABLE_SET.has(name);

/** 开关只认环境变量 `DATA_RESET_ENABLED=true`（默认关闭，不用 NODE_ENV 判断；调用方传入 process.env 值） */
export const isDataResetEnabled = (value: string | undefined): boolean => value === 'true';

export interface DataResetForeignKeyEdge {
  /** 引用了其他表的表（外键所在表） */
  child: string;
  /** 被引用的表 */
  parent: string;
}

export interface DataResetClosure {
  /** 从勾选表出发、沿外键反向递归得到的全部表（含硬保护/未知表） */
  closure: string[];
  /** 闭包内属于可重置白名单、必须在同一批 TRUNCATE 中清空的表（按目录顺序） */
  requiredTables: string[];
  /** 闭包内需要一并清空但调用方未勾选的普通表 */
  missingTables: string[];
  /** 闭包触及的硬保护表（出现即必须拒绝） */
  hardProtectedTables: string[];
  /** 闭包内未登记在目录中的表（出现即必须拒绝，防止 schema 漂移漏删） */
  unknownTables: string[];
}

/**
 * 计算 PostgreSQL 外键引用闭包。
 *
 * TRUNCATE 一张表时，所有通过外键引用它的表都必须出现在同一条 TRUNCATE 语句中
 * （否则 PostgreSQL 直接报错），因此从勾选表出发递归找出「引用已选表」的表。
 * 结果不做静默连带清空：调用方据此拒绝（触硬保护 / 未勾选）或要求补勾。
 */
export function computeDataResetClosure(
  selected: readonly string[],
  edges: readonly DataResetForeignKeyEdge[],
): DataResetClosure {
  const closure = new Set<string>(selected);
  let changed = true;
  while (changed) {
    changed = false;
    for (const edge of edges) {
      if (closure.has(edge.parent) && !closure.has(edge.child)) {
        closure.add(edge.child);
        changed = true;
      }
    }
  }

  const closureList = Array.from(closure);
  const requiredTables = DATA_RESET_RESETTABLE_TABLES.filter((name) => closure.has(name));
  const selectedSet = new Set(selected);
  const missingTables = requiredTables.filter((name) => !selectedSet.has(name));
  const hardProtectedTables = closureList.filter((name) => HARD_PROTECTED_SET.has(name));
  const unknownTables = closureList.filter(
    (name) => !RESETTABLE_SET.has(name) && !HARD_PROTECTED_SET.has(name),
  );
  return {
    closure: closureList,
    requiredTables,
    missingTables,
    hardProtectedTables,
    unknownTables,
  };
}

// ============================================
// tRPC 返回契约类型（API 与 Admin 共享）
// ============================================

export interface DataResetTableStatus {
  name: string;
  comment: string;
  rows: number;
}

export interface DataResetGroupStatus {
  key: DataResetGroupDef['key'];
  name: string;
  desc: string;
  tables: DataResetTableStatus[];
}

export interface DataResetStatusResult {
  enabled: boolean;
  groups: DataResetGroupStatus[];
  presetTestTables: string[];
  confirmText: string;
}

export interface DataResetTableResult {
  name: string;
  comment: string;
  rows: number;
  status: 'cleared' | 'failed';
  message?: string;
}

export interface DataResetResult {
  ok: boolean;
  rolledBack: boolean;
  tables: DataResetTableResult[];
}

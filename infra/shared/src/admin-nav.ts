/**
 * 管理后台信息架构（IA）单一来源。
 *
 * 三处消费，禁止各自硬编码：
 *   1. apps/admin 菜单渲染（AdminLayout）
 *   2. apps/admin 路由表 + 路由级权限守卫（App.tsx）
 *   3. apps/admin 角色权限勾选树（PermissionCheckboxGroup）
 *
 * 判定链只有一条：**页面可见 ⇔ 用户持有该页 permission**。
 * 组没有独立权限（旧 menu:<group> 的「整组放行」会导致菜单可见但页面 403，已废弃）。
 *
 * 漂移防护：
 *   - `GRANT_GROUPS` 是「可授予权限」的唯一清单，本文件声明的每个 permission 必须在其中存在
 *     （admin-nav.spec.ts 静态校验）；
 *   - API 启动期用数据库 permissions 表做双向校验（见 AdminNavConsistencyService）。
 */

/** 权限判定所需的最小用户形状（与 JwtStrategy.validate 返回一致） */
export interface NavPermissionUser {
  permissions?: string[];
  roles?: Array<{ slug?: string } | null> | null;
}

export interface AdminNavLeaf {
  /** 路由 path，必须与 App.tsx 的 <Route path> 严格一致（相对 AdminLayout 根） */
  key: string;
  label: string;
  icon: string;
  /**
   * 页面可见所需权限：
   *   null      = 登录即可见（仅工作台）
   *   string    = 精确匹配
   *   string[]  = 任一命中即可（多域页面，如 /settings 按配置域分权）
   */
  permission: string | string[] | null;
  /** 组内二级分区（映射 antd Menu 的 ItemGroup），缺省归入组默认区 */
  section?: string;
}

export interface AdminNavGroup {
  key: string;
  label: string;
  icon: string;
  /** 组内二级分区定义（顺序即渲染顺序） */
  sections?: Array<{ key: string; label: string }>;
  pages: AdminNavLeaf[];
}

export type AdminNavEntry = AdminNavGroup | AdminNavLeaf;

/** 组 vs 叶子判别：组一定有 pages */
export const isNavGroup = (entry: AdminNavEntry): entry is AdminNavGroup =>
  Array.isArray((entry as AdminNavGroup).pages);

/**
 * 2026-12-10 IA 重组（业务域重排）：12 个一级入口收敛心智——
 *   - 老板入口三合一（工作台外的「经营洞察助手」顶级叶子并回「经营」组）；
 *   - 原「交易」杂物间拆为「商城」（交易+POS+资金）与「门店与渠道」（门店/人员/渠道/获客码）；
 *   - 原「内容与获客」拆解：内容六页并入「营销与内容」sections，码工具四页归「门店与渠道·获客码」；
 *   - 「客服与销售」瘦身（员工管理挪门店与渠道）；任务域单列成组（2026-12-10 二次拍板：
 *     销售任务只是任务的一种——规则→任务→场景→效果四页闭环成「任务」组，Copilot 报表随入，
 *     余下 KF 四页成「客服」组）；「会员与积分」更名「会员体系」；
 *   - LLM 接入从系统设置挪回「AI 与自动化」，偏好题目配置（rules 域配置）归系统设置·运维；
 *   - 一物一码按「流水与同步 / 中台字典 / 本地规则」分区。
 * ⚠️ 页面 key 与 permission 字符串一律未动：路由表、角色已授权限、DB permissions 表零迁移。
 */
export const ADMIN_NAV: AdminNavEntry[] = [
  { key: '/dashboard', label: '工作台', icon: 'DashboardOutlined', permission: null },
  // 老板视角一组收齐：经营看板（看结果）/ AI 效率（管 AI 的人，原「运营看板」2026-11-19 改名）/
  // 经营洞察助手（对话入口；2026-11-19 曾提为顶级叶子，2026-12-10 IA 重组收回本组）
  {
    key: 'boards',
    label: '经营',
    icon: 'FundOutlined',
    pages: [
      { key: '/insight', label: '经营看板', icon: 'FundOutlined', permission: 'insight:read' },
      {
        key: '/opsboard',
        label: 'AI 效率',
        icon: 'DashboardOutlined',
        permission: 'opsboard:read',
      },
      {
        key: '/agent-chat',
        label: '经营洞察助手',
        icon: 'MessageOutlined',
        permission: 'agentchat:read',
      },
    ],
  },
  {
    key: 'customers',
    label: '客户',
    icon: 'TeamOutlined',
    pages: [
      { key: '/customers', label: '客户管理', icon: 'UserOutlined', permission: 'contact:read' },
      // 标签在前：SegmentConditionSchema 有 type:'tag' 条件，标签是分群的输入
      {
        key: '/customer-tags',
        label: '客户标签',
        icon: 'TagsOutlined',
        permission: 'contacttag:read',
      },
      {
        key: '/segments',
        label: '客户分群',
        icon: 'PartitionOutlined',
        permission: 'segment:read',
      },
      { key: '/kf/memories', label: '客户记忆', icon: 'BulbOutlined', permission: 'contact:read' },
    ],
  },
  {
    key: 'commerce',
    label: '商城',
    icon: 'ShoppingOutlined',
    sections: [{ key: 'fund', label: '资金' }],
    pages: [
      { key: '/products', label: '商品管理', icon: 'ShoppingOutlined', permission: 'product:read' },
      { key: '/orders', label: '订单管理', icon: 'FileTextOutlined', permission: 'order:read' },
      {
        key: '/skin-service-items',
        label: '护肤服务',
        icon: 'HighlightOutlined',
        // 测肤到店服务项目（A-P3）：报告推荐 service 项的运营配置
        permission: 'skinServiceItem:read',
      },
      {
        key: '/external-orders',
        label: '公域订单',
        icon: 'FileTextOutlined',
        permission: 'externalOrder:read',
      },
      { key: '/pos', label: '收银台', icon: 'ScanOutlined', permission: 'pos:operate' },
      {
        key: '/merchants',
        label: '商户进件',
        icon: 'IdcardOutlined',
        // 支付基建（M6 真实资金分账前置）；M5/M6 分账执行与对账单落地后考虑升独立「资金」组
        permission: 'merchant:read',
        section: 'fund',
      },
      // 第 2 步三方记账与对账单（只记账不真动账，管理端页面 2B 接入）
      {
        key: '/settlement/rules',
        label: '分账规则',
        icon: 'FundOutlined',
        permission: 'settlement:read',
        section: 'fund',
      },
      {
        key: '/settlement/ledgers',
        label: '记账流水',
        icon: 'CreditCardOutlined',
        permission: 'settlement:read',
        section: 'fund',
      },
      {
        key: '/settlement/statements',
        label: '对账单',
        icon: 'AuditOutlined',
        permission: 'settlement:read',
        section: 'fund',
      },
      // 第 3 步批 3B：真实分账执行侧（开关默认关闭，页面只读展示与手动触发）
      {
        key: '/settlement/profit-sharing',
        label: '分账执行',
        icon: 'ThunderboltOutlined',
        permission: 'settlement:read',
        section: 'fund',
      },
      {
        key: '/settlement/profit-sharing/returns',
        label: '分账回退',
        icon: 'ShareAltOutlined',
        permission: 'settlement:read',
        section: 'fund',
      },
      {
        key: '/settlement/profit-sharing/bills',
        label: '分账账单',
        icon: 'FileSearchOutlined',
        permission: 'settlement:read',
        section: 'fund',
      },
    ],
  },
  {
    key: 'stores',
    label: '门店与渠道',
    icon: 'ShopOutlined',
    sections: [
      { key: 'store-staff', label: '门店与人员' },
      { key: 'codes', label: '获客码' },
    ],
    pages: [
      {
        key: '/stores',
        label: '门店管理',
        icon: 'ShopOutlined',
        permission: 'store:read',
        section: 'store-staff',
      },
      {
        key: '/employees',
        label: '员工管理',
        icon: 'TeamOutlined',
        // 2026-12-10 从「客服与销售」挪入：员工=企微成员，门店归因（美容师配对/部门映射）
        // 与之同线；原 2026-11-19 挂客服组是「渠道与集成」撤销时的权宜
        permission: 'employee:read',
        section: 'store-staff',
      },
      // 企微部门↔门店映射（区域码强化）：部门绑定门店后才能批量生成门店活码
      {
        key: '/wecom-dept-mapping',
        label: '企微部门映射',
        icon: 'PartitionOutlined',
        permission: 'channel:read',
        section: 'store-staff',
      },
      // 渠道门店线（A-P3 / C4）：顾客↔门店绑定、美容师↔企微成员配对、到店券核销记账
      {
        key: '/beautician-pairing',
        label: '美容师配对',
        icon: 'TeamOutlined',
        permission: 'channel:read',
        section: 'store-staff',
      },
      // 美导与门店（item 124）：只读查询美导归属经销商与下辖门店（一物一码开放通道）
      {
        key: '/guide-stores',
        label: '美导与门店',
        icon: 'TeamOutlined',
        permission: 'channel:read',
        section: 'store-staff',
      },
      {
        key: '/channel-bindings',
        label: '渠道绑定',
        icon: 'ClusterOutlined',
        permission: 'channel:read',
        section: 'store-staff',
      },
      {
        key: '/store-visits',
        label: '到店单与应结',
        icon: 'AuditOutlined',
        permission: 'channel:read',
        section: 'store-staff',
      },
      {
        key: '/live-codes',
        label: '企微活码',
        icon: 'QrcodeOutlined',
        permission: 'livecode:read',
        section: 'codes',
      },
      {
        key: '/welcome-settings',
        label: '加好友欢迎语',
        icon: 'MessageOutlined',
        permission: 'livecode:read',
        section: 'codes',
      },
      // 门店活码批量生成（区域码强化）：一店一码多人接待，依赖企微部门映射
      {
        key: '/live-code-batch',
        label: '门店活码批量',
        icon: 'TeamOutlined',
        permission: 'livecode:read',
        section: 'codes',
      },
      {
        key: '/area-codes',
        label: '区域码',
        icon: 'EnvironmentOutlined',
        permission: 'areacode:read',
        section: 'codes',
      },
      {
        key: '/qr-material',
        label: '小程序物料',
        icon: 'TagOutlined',
        permission: 'material:read',
        section: 'codes',
      },
    ],
  },
  {
    key: 'membership',
    // 2026-12-10 更名「会员体系」：等级/成长值/积分/礼品是一套体系，不只积分两件事
    label: '会员体系',
    icon: 'GiftOutlined',
    pages: [
      { key: '/points', label: '会员积分', icon: 'GiftOutlined', permission: 'points:read' },
      { key: '/levels', label: '会员等级', icon: 'TeamOutlined', permission: 'level:read' },
      { key: '/gifts', label: '礼品管理', icon: 'GiftOutlined', permission: 'gift:read' },
      // 预留：美容师积分钱包（M2 员工积分，2026-11-29 积分变革方案）
    ],
  },
  {
    // 营销与内容（2026-12-10 合组）：策略引擎（F13）+ 群发触达（F11）+ 兑换卡 +
    // 内容生产（原「内容与获客」的内容六页），运营生产视角的一个闭环
    key: 'marketing',
    label: '营销与内容',
    icon: 'RocketOutlined',
    sections: [
      { key: 'marketing', label: '营销' },
      { key: 'content', label: '内容' },
    ],
    pages: [
      {
        key: '/marketing-strategies',
        label: '营销策略',
        icon: 'ThunderboltOutlined',
        permission: 'marketingStrategy:read',
        section: 'marketing',
      },
      {
        key: '/marketing-runs',
        label: '营销记录',
        icon: 'FieldTimeOutlined',
        permission: 'marketingRun:read',
        section: 'marketing',
      },
      {
        key: '/referral-relations',
        label: '推荐关系',
        icon: 'ShareAltOutlined',
        permission: 'referral:read',
        section: 'marketing',
      },
      {
        key: '/campaigns',
        label: '计划群发',
        icon: 'NotificationOutlined',
        permission: 'campaign:read',
        section: 'marketing',
      },
      {
        key: '/coupon-templates',
        label: '兑换卡',
        icon: 'CreditCardOutlined',
        permission: 'coupon:read',
        section: 'marketing',
      },
      {
        key: '/coupon-records',
        label: '发卡记录',
        icon: 'AuditOutlined',
        permission: 'coupon:read',
        section: 'marketing',
      },
      {
        key: '/content-assets',
        label: '素材库',
        icon: 'PictureOutlined',
        permission: 'content:read',
        section: 'content',
      },
      {
        key: '/content-tasks',
        label: '内容任务',
        icon: 'BulbOutlined',
        permission: 'content:read',
        section: 'content',
      },
      {
        key: '/style-templates',
        label: '风格模板',
        icon: 'BgColorsOutlined',
        permission: 'content:read',
        section: 'content',
      },
      {
        key: '/moment-drafts',
        label: '朋友圈内容',
        icon: 'EditOutlined',
        permission: 'moment:read',
        section: 'content',
      },
      {
        key: '/articles',
        label: '资讯管理',
        icon: 'FileTextOutlined',
        permission: 'article:read',
        section: 'content',
      },
      {
        key: '/article-comments',
        label: '评论管理',
        icon: 'MessageOutlined',
        permission: 'article:read',
        section: 'content',
      },
      {
        key: '/skin-tips',
        label: '护肤 Tips',
        icon: 'StarOutlined',
        // 小程序首页「今日一句」兜底位运营库（2026-12-10）：tips 池供给
        permission: 'skinTip:read',
        section: 'content',
      },
    ],
  },
  {
    // 任务域单列（2026-12-10 二次拍板）：销售任务只是任务的一种（顾客回访/复购），
    // 按「规则→任务→场景→效果」闭环成组；营销任务/办事任务（B-P3）等新类型落地后进本组
    key: 'tasks',
    label: '任务',
    icon: 'FieldTimeOutlined',
    pages: [
      {
        key: '/copilot-tasks',
        // 原「销售任务」：任务实例列表（任务类型会随任务域扩容增多，先按中立名挂）
        label: '任务列表',
        icon: 'ThunderboltOutlined',
        permission: 'copilottask:read',
      },
      // M4-A 拍板④：员工任务规则登记表（顾客回访类规则开关+参数级，货规则族不接入）
      {
        key: '/staff-task-rules',
        label: '员工任务规则',
        icon: 'BulbOutlined',
        permission: 'stafftaskrule:read',
      },
      {
        key: '/service-scenarios',
        label: '服务场景',
        icon: 'ScheduleOutlined',
        permission: 'serviceScenario:read',
      },
      {
        key: '/copilot',
        label: 'Copilot 报表',
        icon: 'DashboardOutlined',
        permission: 'copilot:read',
      },
    ],
  },
  {
    // 2026-12-10 更名「客服」：任务域单列后本组只剩 KF 接待四页
    key: 'service',
    label: '客服',
    icon: 'CustomerServiceOutlined',
    pages: [
      {
        key: '/kf/sessions',
        label: '客服会话',
        icon: 'MessageOutlined',
        permission: 'kf:read',
      },
      {
        key: '/kf/queue',
        label: '待接入队列',
        icon: 'ClockCircleOutlined',
        permission: 'kf:read',
      },
      {
        key: '/kf/accounts',
        label: '客服账号',
        icon: 'CustomerServiceOutlined',
        permission: 'kf:read',
      },
      {
        key: '/kf/style',
        label: '语气风格',
        icon: 'SoundOutlined',
        permission: 'styleTraining:read',
      },
    ],
  },
  {
    key: 'itemcode',
    label: '一物一码',
    icon: 'QrcodeOutlined',
    sections: [
      { key: 'flow', label: '流水与同步' },
      { key: 'dict', label: '中台字典' },
      { key: 'local', label: '本地规则' },
    ],
    pages: [
      {
        key: '/itemcode/sync',
        label: '同步状态',
        icon: 'SyncOutlined',
        permission: 'itemcode:read',
        section: 'flow',
      },
      // A-P1 扫码领取的本地账（只读；对账差异页随 A-P1 后续追加，同归本区）
      {
        key: '/itemcode/claims',
        label: '核销流水',
        icon: 'AuditOutlined',
        permission: 'itemcode:read',
        section: 'flow',
      },
      {
        key: '/itemcode/inbox',
        label: '事件收件箱',
        icon: 'InboxOutlined',
        permission: 'itemcode:read',
        section: 'flow',
      },
      // M3-R 入站事件死信视图（itemcode_events；DEAD_LETTER/FAILED 死因 + 重放）
      {
        key: '/itemcode/events',
        label: '入站事件死信',
        icon: 'StopOutlined',
        permission: 'itemcode:read',
        section: 'flow',
      },
      // 四类字典只读视图：数据源在中台，本地是缓存（编辑会被下次同步覆盖，故不设编辑入口）
      {
        key: '/itemcode/dealers',
        label: '经销商',
        icon: 'TeamOutlined',
        permission: 'itemcode:read',
        section: 'dict',
      },
      {
        key: '/itemcode/stores',
        label: '同步门店',
        icon: 'ShoppingOutlined',
        permission: 'itemcode:read',
        section: 'dict',
      },
      {
        key: '/itemcode/experts',
        label: '美容师',
        icon: 'UserOutlined',
        permission: 'itemcode:read',
        section: 'dict',
      },
      {
        key: '/itemcode/products',
        label: '产品字典',
        icon: 'GiftOutlined',
        permission: 'itemcode:read',
        section: 'dict',
      },
      // 产品类别（商城自建）：配积分倍率，同步产品归类后按 售价 × 倍率 算扫码积分（2026-12-01 积分主权迁商城）
      {
        key: '/itemcode/categories',
        label: '产品类别',
        icon: 'TagsOutlined',
        permission: 'itemcode:read',
        section: 'local',
      },
    ],
  },
  {
    key: 'ai',
    label: 'AI 与自动化',
    icon: 'RobotOutlined',
    pages: [
      {
        key: '/llm-configs',
        label: 'LLM 接入',
        icon: 'ApiOutlined',
        // 2026-12-10 从「系统设置」挪入；排首位——LLM 凭据是 Agent/知识库/触发器的接入前提
        permission: 'llmconfig:read',
      },
      {
        key: '/agent-profiles',
        label: 'Agent 配置',
        icon: 'RobotOutlined',
        permission: 'agentprofile:read',
      },
      {
        key: '/agent-triggers',
        label: '定时触发器',
        icon: 'ClockCircleOutlined',
        permission: 'agenttrigger:read',
      },
      { key: '/knowledge', label: '知识库', icon: 'BookOutlined', permission: 'knowledge:read' },
      {
        key: '/llm-usage',
        label: 'AI 用量',
        icon: 'BarChartOutlined',
        permission: 'llmusage:read',
      },
      {
        key: '/agent-runs',
        label: '执行审计',
        icon: 'FileSearchOutlined',
        permission: 'agentrun:read',
      },
    ],
  },
  {
    key: 'system',
    label: '系统设置',
    icon: 'SettingOutlined',
    sections: [
      { key: 'ops', label: '运维' },
      { key: 'accounts', label: '账号与权限' },
    ],
    pages: [
      {
        key: '/system',
        label: '系统体检',
        icon: 'ApiOutlined',
        permission: 'system:read',
        section: 'ops',
      },
      {
        key: '/settings',
        label: '平台参数',
        icon: 'SettingOutlined',
        // 七个配置域任一可读即可进入（页内 Tab 与分组卡片再按域裁剪）；
        // kf 域（微信客服接入与接待策略）2026-11-19 回归本页；
        // itemcode 域（一物一码中台）2026-11-30 独立成域，不属微信生态；
        // payment 域（微信支付直连 / 服务商）2026-12-20 自 channel 拆出独立成域
        permission: [
          'setting:base:read',
          'setting:channel:read',
          'setting:payment:read',
          'setting:ai:read',
          'setting:kf:read',
          'setting:rules:read',
          'setting:itemcode:read',
        ],
        section: 'ops',
      },
      {
        key: '/preference-questions',
        label: '偏好题目配置',
        icon: 'FormOutlined',
        // 小程序偏好引导题目（客户自述偏好的题面配置）；2026-12-10 从「客户」挪入：
        // 本质是 rules 域配置，与平台参数同域（写权限走 setting:rules:update）
        permission: 'setting:rules:read',
        section: 'ops',
      },
      {
        key: '/wecom/messages',
        label: '企微消息记录',
        icon: 'MessageOutlined',
        permission: 'event:read',
        section: 'ops',
      },
      {
        key: '/wecom/events',
        label: '企微事件记录',
        icon: 'ThunderboltOutlined',
        permission: 'event:read',
        section: 'ops',
      },
      {
        key: '/notify/records',
        label: '通知推送记录',
        icon: 'SoundOutlined',
        permission: 'notify:read',
        section: 'ops',
      },
      {
        key: '/admins',
        label: '管理员',
        icon: 'SafetyCertificateOutlined',
        permission: 'admin:read',
        section: 'accounts',
      },
      {
        key: '/roles',
        label: '角色权限',
        icon: 'TeamOutlined',
        permission: 'role:read',
        section: 'accounts',
      },
    ],
  },
];

/** 拍平所有页面（顺序即菜单顺序） */
export const ADMIN_NAV_PAGES: AdminNavLeaf[] = ADMIN_NAV.flatMap((entry) =>
  isNavGroup(entry) ? entry.pages : [entry],
);

/** 页面声明的全部权限字符串（拍平数组形式） */
export const ADMIN_NAV_PERMISSIONS: string[] = Array.from(
  new Set(
    ADMIN_NAV_PAGES.flatMap((page) =>
      page.permission === null
        ? []
        : Array.isArray(page.permission)
          ? page.permission
          : [page.permission],
    ),
  ),
);

/** 是否 super_admin（整站放行，不受权限清单限制） */
export const isSuperAdminUser = (user?: NavPermissionUser | null): boolean =>
  Boolean(user?.roles?.some((r) => r?.slug === 'super_admin'));

/** 单个页面权限判定（null = 登录即可见） */
export const canSeeNavPage = (page: AdminNavLeaf, user?: NavPermissionUser | null): boolean => {
  if (page.permission === null) return true;
  if (isSuperAdminUser(user)) return true;
  const owned = user?.permissions ?? [];
  return Array.isArray(page.permission)
    ? page.permission.some((p) => owned.includes(p))
    : owned.includes(page.permission);
};

/**
 * 解析当前路径应高亮的菜单项。
 * 取「最长前缀命中」——`/kf/sessions/xxx` 命中 `/kf/sessions` 而非 `/kf/style` 之外的任何短前缀。
 */
export const resolveNavSelectedKey = (
  pathname: string,
  pages: AdminNavLeaf[] = ADMIN_NAV_PAGES,
): string => {
  let best = '';
  for (const page of pages) {
    if (pathname === page.key || pathname.startsWith(`${page.key}/`)) {
      if (page.key.length > best.length) best = page.key;
    }
  }
  return best || pathname;
};

/** 解析当前路径所属的组 key（用于默认展开；返回全部命中组，修复原实现只展开首个组） */
export const resolveNavOpenKeys = (
  pathname: string,
  entries: AdminNavEntry[] = ADMIN_NAV,
): string[] => {
  const keys: string[] = [];
  for (const entry of entries) {
    if (!isNavGroup(entry)) continue;
    if (entry.pages.some((p) => pathname === p.key || pathname.startsWith(`${p.key}/`))) {
      keys.push(entry.key);
    }
  }
  return keys;
};

// ============================================
// 可授予权限清单（角色勾选树唯一来源）
//
// 与 ADMIN_NAV 的关系：ADMIN_NAV 决定「页面能否进入」，
// GRANT_GROUPS 决定「角色页能勾选什么」。两者由 admin-nav.spec.ts 静态对齐，
// 并由 API 启动期与 permissions 表做双向校验（僵尸权限告警）。
// ============================================

export interface GrantActionDef {
  action: string;
  label: string;
  hint?: string;
}

export interface GrantResourceDef {
  /** 权限资源名（`${resource}:${action}` 的前半段） */
  resource: string;
  label: string;
  actions: GrantActionDef[];
}

export interface GrantGroupDef {
  /** 对齐 ADMIN_NAV 组 key；'ungrouped' 为兜底 */
  key: string;
  label: string;
  resources: GrantResourceDef[];
}

const CRUD = (
  labels: Partial<Record<'create' | 'read' | 'update' | 'delete', string>> = {},
): GrantActionDef[] => [
  { action: 'read', label: labels.read ?? '查看' },
  { action: 'create', label: labels.create ?? '新建' },
  { action: 'update', label: labels.update ?? '编辑' },
  { action: 'delete', label: labels.delete ?? '删除' },
];

const SETTING_DOMAIN_ACTIONS: GrantActionDef[] = [
  { action: 'read', label: '查看' },
  { action: 'update', label: '编辑' },
];

export const GRANT_GROUPS: GrantGroupDef[] = [
  {
    key: 'boards',
    label: '经营',
    resources: [
      { resource: 'insight', label: '经营看板', actions: [{ action: 'read', label: '查看' }] },
      {
        resource: 'opsboard',
        label: 'AI 效率（含 AI 用量成本，原「运营看板」）',
        actions: [{ action: 'read', label: '查看' }],
      },
      {
        resource: 'agentchat',
        label: '经营洞察助手',
        actions: [{ action: 'read', label: '使用聊天 / 企微机器人' }],
      },
    ],
  },
  {
    key: 'customers',
    label: '客户',
    resources: [
      { resource: 'contact', label: '客户', actions: [{ action: 'read', label: '查看' }] },
      {
        resource: 'contacttag',
        label: '客户标签',
        actions: [
          { action: 'read', label: '查看' },
          { action: 'write', label: '打标 / 代处理（含调整客户归属）' },
        ],
      },
      { resource: 'segment', label: '客户分群', actions: CRUD() },
    ],
  },
  {
    key: 'commerce',
    label: '商城',
    resources: [
      {
        resource: 'order',
        label: '订单',
        actions: [
          { action: 'read', label: '查看' },
          { action: 'ship', label: '发货' },
          { action: 'refund', label: '退款' },
          { action: 'cancel', label: '取消 / 退积分' },
        ],
      },
      { resource: 'product', label: '商品', actions: CRUD() },
      {
        resource: 'skinServiceItem',
        label: '护肤服务（到店服务推荐项）',
        actions: CRUD(),
      },
      {
        resource: 'externalOrder',
        label: '公域订单',
        actions: [
          { action: 'read', label: '查看' },
          { action: 'import', label: '导入核销' },
        ],
      },
      {
        resource: 'merchant',
        label: '商户进件',
        actions: [
          { action: 'read', label: '查看' },
          { action: 'manage', label: '进件管理' },
        ],
      },
      {
        resource: 'pos',
        label: '收银台',
        actions: [{ action: 'operate', label: '开单 / 交付确认' }],
      },
      {
        resource: 'settlement',
        label: '分账管理（三方记账 / 对账单）',
        actions: [
          { action: 'read', label: '查看分账规则 / 流水 / 对账单' },
          { action: 'manage', label: '规则维护 / 线下结算 / 补记' },
        ],
      },
    ],
  },
  {
    // 门店与渠道（2026-12-10 新组）：门店/员工/渠道归因 + 获客码工具
    key: 'stores',
    label: '门店与渠道',
    resources: [
      { resource: 'store', label: '门店', actions: CRUD() },
      {
        resource: 'employee',
        label: '员工（企微通讯录同步 / 顾问分配）',
        actions: [
          { action: 'read', label: '查看' },
          { action: 'create', label: '新建 / 从企微同步' },
          { action: 'update', label: '编辑' },
          { action: 'delete', label: '删除' },
        ],
      },
      {
        resource: 'channel',
        label: '渠道（绑定 / 美容师配对 / 到店单与应结凭证）',
        actions: [
          { action: 'read', label: '查看' },
          { action: 'update', label: '代客换绑 / 手工指认 / 员工手机号维护' },
        ],
      },
      {
        resource: 'areacode',
        label: '区域码（扫码就近匹配门店）',
        actions: CRUD(),
      },
      { resource: 'livecode', label: '企微活码（含门店活码批量）', actions: CRUD() },
      {
        resource: 'material',
        label: '小程序物料',
        actions: [{ action: 'read', label: '生成小程序码' }],
      },
    ],
  },
  {
    key: 'membership',
    label: '会员体系',
    resources: [
      {
        resource: 'points',
        label: '积分',
        actions: [
          { action: 'read', label: '查看' },
          { action: 'adjust', label: '手动调分' },
        ],
      },
      { resource: 'level', label: '会员等级', actions: CRUD() },
      { resource: 'gift', label: '礼品', actions: CRUD() },
    ],
  },
  {
    key: 'marketing',
    label: '营销与内容',
    resources: [
      { resource: 'marketingStrategy', label: '营销策略', actions: CRUD() },
      {
        resource: 'marketingRun',
        label: '营销记录',
        actions: [{ action: 'read', label: '查看' }],
      },
      {
        resource: 'referral',
        label: '推荐关系',
        actions: [{ action: 'read', label: '查看' }],
      },
      { resource: 'campaign', label: '计划群发', actions: CRUD() },
      { resource: 'coupon', label: '兑换卡 / 发卡记录', actions: CRUD() },
      {
        resource: 'content',
        label: '素材库 / 内容任务 / 风格模板',
        actions: [
          { action: 'read', label: '查看' },
          { action: 'create', label: '新建' },
          { action: 'update', label: '编辑' },
          { action: 'delete', label: '删除' },
          { action: 'publish', label: '发布' },
        ],
      },
      { resource: 'moment', label: '朋友圈内容', actions: CRUD() },
      { resource: 'article', label: '资讯', actions: CRUD() },
      { resource: 'skinTip', label: '护肤 Tips（今日一句兜底位）', actions: CRUD() },
    ],
  },
  {
    key: 'tasks',
    label: '任务',
    resources: [
      {
        resource: 'copilottask',
        label: '任务列表（顾客回访/复购，原销售任务）',
        actions: [
          { action: 'read', label: '查看' },
          { action: 'write', label: '新建 / 改状态' },
        ],
      },
      {
        resource: 'stafftaskrule',
        label: '员工任务规则（顾客回访类，登记表只开/停与调参）',
        actions: [
          { action: 'read', label: '查看' },
          { action: 'update', label: '启停 / 延迟分钟 / 派给谁 / 标题模板' },
        ],
      },
      {
        resource: 'serviceScenario',
        label: '服务场景（提醒文案配置）',
        actions: [
          { action: 'read', label: '查看' },
          { action: 'update', label: '编辑（启停/偏移/模板）' },
        ],
      },
      { resource: 'copilot', label: 'Copilot 报表', actions: [{ action: 'read', label: '查看' }] },
    ],
  },
  {
    key: 'service',
    label: '客服',
    resources: [
      {
        resource: 'kf',
        label: '客服会话 / 客服账号',
        actions: [
          { action: 'read', label: '查看会话与账号' },
          { action: 'write', label: '接管 / 发消息 / 关闭会话' },
        ],
      },
      { resource: 'styleTraining', label: '语气风格', actions: CRUD() },
    ],
  },
  {
    key: 'ai',
    label: 'AI 与自动化',
    resources: [
      { resource: 'llmconfig', label: 'LLM 接入', actions: CRUD() },
      {
        resource: 'agentprofile',
        label: 'Agent 配置（含工具清单 Tab）',
        actions: CRUD(),
      },
      { resource: 'agenttrigger', label: '定时触发器', actions: CRUD() },
      { resource: 'agentrun', label: '执行审计', actions: [{ action: 'read', label: '查看' }] },
      { resource: 'knowledge', label: '知识库', actions: CRUD() },
      { resource: 'llmusage', label: 'AI 用量', actions: [{ action: 'read', label: '查看' }] },
    ],
  },
  {
    key: 'itemcode',
    label: '一物一码',
    resources: [
      {
        resource: 'itemcode',
        label: '一物一码对接（同步状态 / 字典数据 / 手动同步）',
        actions: [
          { action: 'read', label: '查看同步状态与字典数据' },
          { action: 'update', label: '触发同步' },
        ],
      },
    ],
  },
  {
    key: 'system',
    label: '系统设置',
    resources: [
      { resource: 'system', label: '系统体检', actions: [{ action: 'read', label: '查看' }] },
      {
        resource: 'setting:base',
        label: '平台参数 · 基础设施（公网地址 / 文件存储）',
        actions: SETTING_DOMAIN_ACTIONS,
      },
      {
        resource: 'setting:channel',
        label: '平台参数 · 渠道凭据（小程序 / 企微 / 侧边栏）',
        actions: SETTING_DOMAIN_ACTIONS,
      },
      {
        resource: 'setting:payment',
        label: '平台参数 · 支付设置（微信支付直连 / 服务商 / 进件 / 分账凭据）',
        actions: SETTING_DOMAIN_ACTIONS,
      },
      {
        resource: 'setting:ai',
        label: '平台参数 · AI（LLM / 向量 / 领域包 / 机器人 / 商城导购）',
        actions: SETTING_DOMAIN_ACTIONS,
      },
      {
        resource: 'setting:rules',
        label: '平台参数 · 业务规则（积分 / 生命周期 / 画像 / 内容 / 群发 / 自动化开关）',
        actions: SETTING_DOMAIN_ACTIONS,
      },
      {
        resource: 'setting:kf',
        label: '平台参数 · 微信客服（接入凭据 / 接待策略 / 话术 / 合规 / 媒体回执）',
        actions: SETTING_DOMAIN_ACTIONS,
      },
      {
        resource: 'setting:itemcode',
        label: '平台参数 · 一物一码中台（中台地址 / 对接凭据 / 开关）',
        actions: SETTING_DOMAIN_ACTIONS,
      },
      {
        resource: 'event',
        label: '企微消息 / 事件记录',
        actions: [{ action: 'read', label: '查看' }],
      },
      {
        resource: 'notify',
        label: '通知推送（员工企微应用消息）',
        actions: [
          { action: 'read', label: '查看通知推送记录' },
          { action: 'update', label: '重试 / 发送测试通知' },
        ],
      },
      {
        resource: 'admin',
        label: '管理员',
        actions: [
          { action: 'read', label: '查看' },
          { action: 'create', label: '新建' },
          { action: 'update', label: '编辑 / 启停' },
          { action: 'delete', label: '删除' },
          { action: 'manage_roles', label: '分配角色' },
        ],
      },
      { resource: 'role', label: '角色', actions: CRUD() },
    ],
  },
];

/** 可授予的全部权限字符串（布局顺序拍平） */
export const GRANT_PERMISSIONS: string[] = GRANT_GROUPS.flatMap((group) =>
  group.resources.flatMap((r) => r.actions.map((a) => `${r.resource}:${a.action}`)),
);

/**
 * 刻意不进入菜单的页面权限（有页面、有权限，但 ADMIN_NAV 不列）。
 * 供 spec 的「孤立 read 权限」检查豁免，避免每次都要改断言。
 * 当前无豁免项（settlement:read 已于第 2 步批 2B 接入 ADMIN_NAV「商城 → 资金」）。
 */
export const NON_NAV_PAGE_PERMISSIONS: string[] = [];

/** permission 字符串 → 中文说明（供旧数据/兜底展示） */
export const GRANT_PERMISSION_LABELS: Record<string, string> = Object.fromEntries(
  GRANT_PERMISSIONS.map((permission) => {
    const resource = permission.slice(0, permission.lastIndexOf(':'));
    const action = permission.slice(permission.lastIndexOf(':') + 1);
    const res = GRANT_GROUPS.flatMap((g) => g.resources).find((r) => r.resource === resource);
    const act = res?.actions.find((a) => a.action === action);
    return [permission, `${res?.label ?? resource} · ${act?.label ?? action}`];
  }),
);

// ============================================
// RBAC 迁移映射（旧 menu:* → 新资源权限）
//
// 2026-10-25 菜单/权限收口的一次性迁移表。放在 shared 而不是迁移脚本里，
// 是为了让迁移脚本与 spec 共用同一份数据（否则两处漂移，测的与实际跑的不是一个东西）。
// 迁移完成后本表可删除；保留至今仅为兼容未迁移的实例。
// ============================================

export const MENU_PERMISSION_MIGRATION_MAP: Record<string, string[]> = {
  'menu:insight': ['agentchat:read', 'llmusage:read', 'copilot:read', 'agentrun:read'],
  'menu:customer': ['contact:read', 'segment:read', 'contacttag:read'],
  'menu:commerce': ['order:read', 'product:read', 'externalOrder:read'],
  'menu:membership': ['points:read', 'level:read', 'gift:read', 'coupon:read'],
  'menu:marketing': [
    'content:read',
    'moment:read',
    'campaign:read',
    'article:read',
    'livecode:read',
    'material:read',
    'marketingStrategy:read',
    'marketingRun:read',
  ],
  'menu:service': ['kf:read', 'copilottask:read', 'copilot:read', 'styleTraining:read'],
  'menu:ai': [
    'llmconfig:read',
    'agentprofile:read',
    'agenttrigger:read',
    'knowledge:read',
    'llmusage:read',
    'agentrun:read',
  ],
  'menu:settings': [
    'system:read',
    'setting:base:read',
    'setting:channel:read',
    'setting:payment:read',
    'setting:ai:read',
    'setting:kf:read',
    'setting:rules:read',
    'event:read',
    'admin:read',
    'role:read',
  ],
  'menu:wecom': ['employee:read', 'event:read'],
  'menu:admins': ['admin:read'],
  'menu:roles': ['role:read'],
  'menu:agentchat': ['agentchat:read'],
  'menu:llmusage': ['llmusage:read'],
  'menu:copilotanalytics': ['copilot:read'],
  'menu:kf': ['kf:read'],
  'menu:copilot': ['copilot:read'],
  'menu:articles': ['article:read'],
  'menu:livecode': ['livecode:read'],
  'menu:material': ['material:read'],
  'menu:moment': ['moment:read'],
  'menu:landingstats': [],
  'menu:llmconfig': ['llmconfig:read'],
  'menu:agentprofile': ['agentprofile:read'],
  'menu:agenttrigger': ['agenttrigger:read'],
  'menu:employees': ['employee:read'],
  'menu:agents': [],
  'menu:landinglead': [],
};

/** 旧全局 setting:read/update → 6 个配置域（保持原可见范围不变；payment 2026-12-20 自 channel 拆出） */
export const SETTING_DOMAIN_KEYS = ['base', 'channel', 'payment', 'ai', 'kf', 'rules'] as const;

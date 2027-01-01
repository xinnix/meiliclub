/**
 * 管理后台信息架构（IA）单一来源。
 *
 * 四处消费，禁止各自硬编码：
 *   1. apps/admin 菜单渲染与命令面板 / 面包屑（AdminLayout / CommandPalette）
 *   2. apps/admin 路由表 + 路由级权限守卫（App.tsx）
 *   3. apps/admin 角色权限勾选树（PermissionCheckboxGroup）
 *   4. apps/api 启动期与数据库 permissions 表的双向校验（AdminNavConsistencyService）
 *
 * 判定链：
 *   - 路由访问（canAccessNavPage）：用户持有该页 permission / anyPermissions 任一即可进入；
 *   - 侧边栏展示（canSeeNavPage）：模块开关已启用（如配置了 module）AND canAccessNavPage。
 *     即使对 super_admin，被模块开关关闭的页面也不在侧边栏展示，但直链仍受权限守卫保护可访。
 *
 * 漂移防护：
 *   - `GRANT_GROUPS` 是「可授予权限」的唯一清单，本文件声明的每个 permission 必须在其中存在
 *     （admin-nav.spec.ts 静态校验）；
 *   - API 启动期用数据库 permissions 表做双向校验（见 AdminNavConsistencyService）。
 */

import { SETUP_ACCESS_PERMISSIONS } from './setup-wizard.js';

/**
 * 实例级可选模块开关枚举（如故底座通用能力，罗丽芬实例默认隐藏，可按需通过 VITE_ENABLED_MODULES 开启）。
 * 注：contentStudio（AI 内容工坊）为美丽俱乐部核心能力，默认启用（见 DEFAULT_DISABLED_MODULES），
 * 保留在枚举中仅为兼容 VITE_ENABLED_MODULES 配置与未来按实例关闭。
 */
export const ADMIN_MODULE_KEYS = [
  'pos',
  'externalOrder',
  'contentStudio',
  'styleTraining',
] as const;

export type AdminModuleKey = (typeof ADMIN_MODULE_KEYS)[number];

/**
 * 默认关闭的可选模块列表。
 * contentStudio（AI 内容工坊）已从默认禁用列表移出 → 本地开发与生产构建默认可见；
 * 其余 3 个底座模块（pos / externalOrder / styleTraining）保持默认隐藏。
 */
export const DEFAULT_DISABLED_MODULES: readonly AdminModuleKey[] = [
  'pos',
  'externalOrder',
  'styleTraining',
];

const ADMIN_MODULE_KEY_SET = new Set<string>(ADMIN_MODULE_KEYS);

/** 权限判定所需的最小用户形状（与 JwtStrategy.validate 返回一致） */
export interface NavPermissionUser {
  permissions?: string[];
  roles?: Array<{ slug?: string; role?: { slug?: string } } | null> | null;
}

/** 聚合页子 Tab 元数据（供面包屑与 ⌘K 命令面板单源派生） */
export interface AdminNavTabMeta {
  key: string;
  label: string;
  /** 显式跳转路径；缺省时由 `${page.key}?tab=${key}` 派生 */
  path?: string;
  /** 子 Tab 权限（缺省继承所属页面权限） */
  permission?: string | readonly string[];
  /** 额外搜索关键词（如旧页面名 / 业务别名） */
  keywords?: readonly string[];
}

export interface AdminNavLeaf {
  /** 路由 path，必须与 App.tsx 的 <Route path> 严格一致（相对 AdminLayout 根） */
  key: string;
  label: string;
  icon: string;
  /**
   * 页面可见所需权限（向后兼容单权/多权写法）：
   *   null      = 登录即可见（仅工作台，除非声明了 anyPermissions）
   *   string    = 精确匹配
   *   string[]  = 任一命中即可
   */
  permission: string | string[] | null;
  /**
   * 合并多 Tab 聚合页的任一命中权限清单（与 permission 合并取并集）：
   * 只要具备任一子 Tab 的权限即可看见入口并进入页面。
   */
  anyPermissions?: readonly string[];
  /** 实例级模块开关；未开启时即使 super_admin 也不在侧边栏展示（直链仍受权限守卫保护） */
  module?: AdminModuleKey;
  /** 组内二级分区（映射 antd Menu 的 ItemGroup），缺省归入组默认区 */
  section?: string;
  /** 聚合页子 Tab 清单（用于命令面板模糊搜索直达与面包屑展示） */
  tabs?: readonly AdminNavTabMeta[];
}

/** NavPage 别名（与 AdminNavLeaf 等价） */
export type NavPage = AdminNavLeaf;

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
 * 2026-12-23 Phase 1 IA 重组 + Phase 3 盲区补齐（1 首页 + 9 业务域，共 40 项；默认可见 37 项 + 3 项模块开关）：
 *   - 经营分析（3）：经营看板 / AI 效率与 Copilot（3 Tab）/ 经营洞察助手
 *   - 客户与会员（5）：客户管理 / 标签与分群（2 Tab）/ 画像与记忆（2 Tab）/ 积分与等级（3 Tab）/ 测肤洞察
 *   - 门店与渠道（5）：门店管理 / 门店健康度 / 渠道组织与人员（5 Tab）/ 客户渠道绑定 / 获客码中心（5 Tab）
 *   - 商品与交易（3+2）：商品与服务（3 Tab）/ 订单中心（2 Tab）/ 扫码核销账单 / [pos]门店收银台 / [externalOrder]公域订单
 *   - 资金与分账（4）：商户进件 / 分账规则 / 记账与对账（3 Tab）/ 微信分账执行（3 Tab）
 *   - 营销与内容（5）：卡券中心（2 Tab）/ 营销自动化（3 Tab）/ 计划群发 / 资讯与护肤内容（4 Tab）/ AI 内容工坊（4 Tab）
 *   - 协同与客服（3+1）：客服工作台（2 Tab）/ 员工跟进任务（2 Tab）/ 客服账号与接待 / [styleTraining]AI 语气训练
 *   - AI 与自动化（3）：Agent 场景与工具（2 Tab）/ 知识库 / 自动化任务与审计（3 Tab）
 *   - 系统与集成（6）：初始化引导 / 系统设置（6 Tab）/ 集成事件与排查（2 Tab）/ 消息与通知日志（3 Tab）/ 管理员 / 角色与权限
 *
 * ⚠️ 全部既有 `resource:action` 权限键保持零变更：角色已授权限与数据库 permissions 表零迁移。
 */
export const ADMIN_NAV: AdminNavEntry[] = [
  { key: '/dashboard', label: '工作台', icon: 'DashboardOutlined', permission: null },
  {
    key: 'boards',
    label: '经营分析',
    icon: 'FundOutlined',
    pages: [
      { key: '/insight', label: '经营看板', icon: 'FundOutlined', permission: 'insight:read' },
      {
        key: '/opsboard',
        label: 'AI 效率与 Copilot',
        icon: 'DashboardOutlined',
        permission: 'opsboard:read',
        anyPermissions: ['opsboard:read', 'copilot:read', 'llmusage:read'],
        tabs: [
          {
            key: 'overview',
            label: 'AI 效率总览',
            permission: 'opsboard:read',
            keywords: ['运营看板', 'AI效率'],
          },
          {
            key: 'copilot',
            label: 'Copilot 话术报表',
            permission: 'copilot:read',
            keywords: ['话术', '报表', 'copilot'],
          },
          {
            key: 'usage',
            label: 'AI 用量与成本',
            permission: 'llmusage:read',
            keywords: ['LLM', 'token', '用量', '成本'],
          },
        ],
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
    label: '客户与会员',
    icon: 'TeamOutlined',
    pages: [
      { key: '/customers', label: '客户管理', icon: 'UserOutlined', permission: 'contact:read' },
      {
        key: '/customer-tags',
        label: '标签与分群',
        icon: 'TagsOutlined',
        permission: 'contacttag:read',
        anyPermissions: ['contacttag:read', 'segment:read'],
        tabs: [
          { key: 'tags', label: '客户标签', permission: 'contacttag:read', keywords: ['标签词表'] },
          {
            key: 'segments',
            label: '动态分群',
            permission: 'segment:read',
            keywords: ['客户分群'],
          },
        ],
      },
      {
        key: '/customer-memories',
        label: '画像与记忆',
        icon: 'BulbOutlined',
        permission: 'contact:read',
        anyPermissions: ['contact:read', 'setting:rules:read'],
        tabs: [
          { key: 'memories', label: '客户记忆', permission: 'contact:read', keywords: ['画像'] },
          {
            key: 'preferences',
            label: '偏好引导题目',
            permission: 'setting:rules:read',
            keywords: ['偏好题目'],
          },
        ],
      },
      {
        key: '/points',
        label: '积分与等级',
        icon: 'GiftOutlined',
        permission: 'points:read',
        anyPermissions: ['points:read', 'level:read', 'gift:read'],
        tabs: [
          { key: 'ledger', label: '积分账本', permission: 'points:read', keywords: ['会员积分'] },
          {
            key: 'levels',
            label: '会员等级',
            permission: 'level:read',
            keywords: ['等级', '成长值'],
          },
          { key: 'gifts', label: '积分商城礼品', permission: 'gift:read', keywords: ['礼品管理'] },
        ],
      },
      {
        key: '/skin-reports',
        label: '测肤洞察',
        icon: 'ExperimentOutlined',
        permission: 'contact:read',
      },
    ],
  },
  {
    key: 'stores',
    label: '门店与渠道',
    icon: 'ShopOutlined',
    pages: [
      { key: '/stores', label: '门店管理', icon: 'ShopOutlined', permission: 'store:read' },
      {
        key: '/store-health',
        label: '门店健康度',
        icon: 'BarChartOutlined',
        permission: 'insight:read',
      },
      {
        key: '/channel-org',
        label: '渠道组织与人员',
        icon: 'TeamOutlined',
        permission: 'employee:read',
        anyPermissions: ['employee:read', 'channel:read', 'itemcode:read'],
        tabs: [
          {
            key: 'employees',
            label: '企微员工与顾问',
            permission: 'employee:read',
            keywords: ['员工管理', '顾问'],
          },
          {
            key: 'beauticians',
            label: '美容师配对',
            permission: ['channel:read', 'itemcode:read'],
            keywords: ['美容师', '中台字典'],
          },
          {
            key: 'dealers-guides',
            label: '经销商与美导',
            permission: ['channel:read', 'itemcode:read'],
            keywords: ['美导与门店', '经销商'],
          },
          {
            key: 'dept-mapping',
            label: '企微部门映射',
            permission: 'channel:read',
            keywords: ['部门', '组织'],
          },
          {
            key: 'staff-wallet',
            label: '员工端与积分钱包',
            permission: 'employee:read',
            keywords: ['员工端账号', '企微绑定', '美容师积分', '积分钱包'],
          },
        ],
      },
      {
        key: '/channel-bindings',
        label: '客户渠道绑定',
        icon: 'ClusterOutlined',
        permission: 'channel:read',
      },
      {
        key: '/acquisition-links',
        label: '获客链接',
        icon: 'LinkOutlined',
        permission: 'acquisitionlink:read',
      },
      {
        key: '/live-codes',
        label: '获客码中心',
        icon: 'QrcodeOutlined',
        permission: 'livecode:read',
        anyPermissions: ['livecode:read', 'areacode:read', 'groupcode:read', 'material:read'],
        tabs: [
          { key: 'store', label: '门店活码', permission: 'livecode:read', keywords: ['批量活码'] },
          { key: 'wecom', label: '企微活码', permission: 'livecode:read', keywords: ['联系我'] },
          { key: 'area', label: '区域码', permission: 'areacode:read', keywords: ['就近匹配'] },
          {
            key: 'group',
            label: '门店群',
            permission: 'groupcode:read',
            keywords: ['客户群', '群活码'],
          },
          {
            key: 'welcome',
            label: '加好友欢迎语',
            permission: 'livecode:read',
            keywords: ['欢迎语'],
          },
          {
            key: 'material',
            label: '小程序物料码',
            permission: 'material:read',
            keywords: ['小程序物料', '二维码'],
          },
        ],
      },
    ],
  },
  {
    key: 'commerce',
    label: '商品与交易',
    icon: 'ShoppingOutlined',
    pages: [
      {
        key: '/products',
        label: '商品与服务',
        icon: 'ShoppingOutlined',
        permission: 'product:read',
        anyPermissions: [
          'product:read',
          'productCategory:read',
          'skinServiceItem:read',
          'itemcode:read',
          'inventory:read',
        ],
        tabs: [
          {
            key: 'products',
            label: '商城商品',
            permission: ['product:read', 'productCategory:read'],
            keywords: ['商品管理', '商品分类'],
          },
          {
            key: 'services',
            label: '护肤服务',
            permission: 'skinServiceItem:read',
            keywords: ['到店服务'],
          },
          {
            key: 'itemcode',
            label: '一物一码正品与倍率',
            permission: 'itemcode:read',
            keywords: ['产品字典', '产品类别', '积分倍率'],
          },
          {
            key: 'inventory',
            label: '库存管理',
            permission: 'inventory:read',
            keywords: ['库存', '盘点', '出入库', '售罄'],
          },
        ],
      },
      {
        key: '/orders',
        label: '订单中心',
        icon: 'FileTextOutlined',
        permission: 'order:read',
        anyPermissions: ['order:read', 'channel:read'],
        tabs: [
          { key: 'all', label: '商城与全量订单', permission: 'order:read', keywords: ['订单管理'] },
          {
            key: 'refund-requests',
            label: '售后申请',
            permission: 'order:read',
            keywords: ['退款申请', '售后审核', '退货退款'],
          },
          {
            key: 'store-visits',
            label: '到店核销单',
            permission: 'channel:read',
            keywords: ['到店单'],
          },
        ],
      },
      {
        key: '/itemcode/claims',
        label: '扫码核销账单',
        icon: 'AuditOutlined',
        permission: 'itemcode:read',
      },
      {
        key: '/pos',
        label: '门店收银台',
        icon: 'ScanOutlined',
        permission: 'pos:operate',
        module: 'pos',
      },
      {
        key: '/external-orders',
        label: '公域订单',
        icon: 'FileTextOutlined',
        permission: 'externalOrder:read',
        module: 'externalOrder',
      },
    ],
  },
  {
    key: 'finance',
    label: '资金与分账',
    icon: 'CreditCardOutlined',
    pages: [
      {
        key: '/merchants',
        label: '商户进件',
        icon: 'IdcardOutlined',
        permission: 'merchant:read',
      },
      {
        key: '/settlement/rules',
        label: '分账规则',
        icon: 'FundOutlined',
        permission: 'settlement:read',
      },
      {
        key: '/settlement/ledgers',
        label: '记账与对账',
        icon: 'CreditCardOutlined',
        permission: 'settlement:read',
        anyPermissions: ['settlement:read', 'channel:read'],
        tabs: [
          {
            key: 'ledgers',
            label: '三方记账流水',
            permission: 'settlement:read',
            keywords: ['记账流水'],
          },
          {
            key: 'store-settlements',
            label: '到店券应结凭证',
            permission: 'channel:read',
            keywords: ['应结凭证', '到店单'],
          },
          {
            key: 'statements',
            label: '批量分账',
            permission: 'settlement:read',
            keywords: ['对账单', '结算批次', '发票', '批量分账'],
          },
        ],
      },
      {
        key: '/settlement/profit-sharing',
        label: '微信分账执行',
        icon: 'ThunderboltOutlined',
        permission: 'settlement:read',
        tabs: [
          {
            key: 'orders',
            label: '分账执行单',
            permission: 'settlement:read',
            keywords: ['分账执行'],
          },
          {
            key: 'returns',
            label: '分账回退',
            permission: 'settlement:read',
            keywords: ['回退'],
          },
          {
            key: 'bills',
            label: '微信分账账单',
            permission: 'settlement:read',
            keywords: ['分账账单'],
          },
        ],
      },
    ],
  },
  {
    key: 'marketing',
    label: '营销与内容',
    icon: 'RocketOutlined',
    pages: [
      {
        key: '/welcome-gifts',
        label: '新人礼',
        icon: 'GiftOutlined',
        permission: 'welcomeGift:read',
      },
      {
        key: '/coupon-templates',
        label: '卡券中心',
        icon: 'CreditCardOutlined',
        permission: 'coupon:read',
        tabs: [
          {
            key: 'templates',
            label: '券模板管理',
            permission: 'coupon:read',
            keywords: ['兑换卡', '到店券'],
          },
          {
            key: 'records',
            label: '发券与核销记录',
            permission: 'coupon:read',
            keywords: ['发卡记录'],
          },
        ],
      },
      {
        key: '/marketing-strategies',
        label: '营销自动化',
        icon: 'ThunderboltOutlined',
        permission: 'marketingStrategy:read',
        anyPermissions: ['marketingStrategy:read', 'marketingRun:read', 'referral:read'],
        tabs: [
          {
            key: 'strategies',
            label: '营销策略',
            permission: 'marketingStrategy:read',
            keywords: ['策略'],
          },
          {
            key: 'runs',
            label: '触发记录',
            permission: 'marketingRun:read',
            keywords: ['营销记录'],
          },
          {
            key: 'referrals',
            label: '裂变推荐关系',
            permission: 'referral:read',
            keywords: ['推荐关系'],
          },
        ],
      },
      {
        key: '/campaigns',
        label: '计划群发',
        icon: 'NotificationOutlined',
        permission: 'campaign:read',
      },
      {
        key: '/articles',
        label: '资讯与护肤内容',
        icon: 'FileTextOutlined',
        permission: 'article:read',
        anyPermissions: ['article:read', 'skinTip:read'],
        tabs: [
          {
            key: 'articles',
            label: '资讯文章',
            permission: 'article:read',
            keywords: ['资讯管理'],
          },
          {
            key: 'comments',
            label: '评论审核',
            permission: 'article:read',
            keywords: ['评论管理'],
          },
          {
            key: 'skin-tips',
            label: '护肤 Tips',
            permission: 'skinTip:read',
            keywords: ['今日一句'],
          },
          {
            key: 'staff-receipts',
            label: '员工阅读与回执',
            permission: 'article:read',
            keywords: ['资讯阅读', '内容回执', '转发回执'],
          },
        ],
      },
      {
        key: '/content-tasks',
        label: 'AI 内容工坊',
        icon: 'BulbOutlined',
        permission: 'content:read',
        anyPermissions: ['content:read', 'moment:read'],
        module: 'contentStudio',
        tabs: [
          {
            key: 'tasks',
            label: '内容任务',
            permission: 'content:read',
            keywords: ['AI 选题', '生成文案', '生成内容'],
          },
          {
            key: 'moments',
            label: '朋友圈草稿',
            permission: 'moment:read',
            keywords: ['朋友圈内容', '推送朋友圈', '下发任务'],
          },
          { key: 'assets', label: '素材库', permission: 'content:read' },
          { key: 'templates', label: '风格模板', permission: 'content:read' },
        ],
      },
    ],
  },
  {
    key: 'service',
    label: '协同与客服',
    icon: 'CustomerServiceOutlined',
    pages: [
      {
        key: '/kf/sessions',
        label: '客服工作台',
        icon: 'MessageOutlined',
        permission: 'kf:read',
        tabs: [
          { key: 'queue', label: '待接入队列', permission: 'kf:read', keywords: ['人工队列'] },
          { key: 'all', label: '全部会话', permission: 'kf:read', keywords: ['客服会话'] },
        ],
      },
      {
        key: '/copilot-tasks',
        label: '员工跟进任务',
        icon: 'FieldTimeOutlined',
        permission: 'copilottask:read',
        anyPermissions: ['copilottask:read', 'stafftaskrule:read', 'serviceScenario:read'],
        tabs: [
          {
            key: 'tasks',
            label: '任务列表',
            permission: 'copilottask:read',
            keywords: ['销售任务'],
          },
          {
            key: 'rules',
            label: '任务与提醒规则',
            permission: ['stafftaskrule:read', 'serviceScenario:read'],
            keywords: ['员工任务规则', '服务场景'],
          },
        ],
      },
      {
        key: '/kf/accounts',
        label: '客服账号与接待',
        icon: 'CustomerServiceOutlined',
        permission: 'kf:read',
      },
      {
        key: '/kf/style',
        label: 'AI 语气训练',
        icon: 'SoundOutlined',
        permission: 'styleTraining:read',
        module: 'styleTraining',
      },
    ],
  },
  {
    key: 'ai',
    label: 'AI 与自动化',
    icon: 'RobotOutlined',
    pages: [
      {
        key: '/agent-profiles',
        label: 'Agent 场景与工具',
        icon: 'RobotOutlined',
        permission: 'agentprofile:read',
        tabs: [
          { key: 'profiles', label: '场景配置', permission: 'agentprofile:read' },
          { key: 'tools', label: '工具清单', permission: 'agentprofile:read' },
        ],
      },
      { key: '/knowledge', label: '知识库', icon: 'BookOutlined', permission: 'knowledge:read' },
      {
        key: '/agent-triggers',
        label: '自动化任务与审计',
        icon: 'ClockCircleOutlined',
        permission: 'agenttrigger:read',
        anyPermissions: ['agenttrigger:read', 'agentrun:read'],
        tabs: [
          { key: 'triggers', label: '定时触发器', permission: 'agenttrigger:read' },
          { key: 'runs', label: '执行审计', permission: 'agentrun:read' },
          {
            key: 'staff-runs',
            label: '员工端小芬审计',
            permission: 'agentrun:read',
            keywords: ['小芬', '员工端AI', '员工执行审计'],
          },
        ],
      },
    ],
  },
  {
    key: 'system',
    label: '系统与集成',
    icon: 'SettingOutlined',
    pages: [
      {
        key: '/setup',
        label: '初始化引导',
        icon: 'RocketOutlined',
        // 超管或任一配置/业务相关只读权限可见；页内按钮按各自权限裁剪（与后端 setup 鉴权口径一致）
        permission: [...SETUP_ACCESS_PERMISSIONS],
      },
      {
        key: '/settings',
        label: '系统设置',
        icon: 'SettingOutlined',
        permission: [
          'system:read',
          'setting:base:read',
          'setting:channel:read',
          'setting:payment:read',
          'setting:ai:read',
          'setting:kf:read',
          'setting:rules:read',
          'setting:itemcode:read',
          'setting:masterdata:read',
          'llmconfig:read',
          'itemcode:read',
          'system:reset',
        ],
        tabs: [
          {
            key: 'overview',
            label: '配置总览与系统体检',
            path: '/settings/overview',
            keywords: ['系统体检', '配置总览', '健康检查'],
          },
          {
            key: 'wechat',
            label: '微信与企微',
            path: '/settings/wechat',
            permission: ['setting:channel:read', 'setting:kf:read'],
            keywords: ['微信生态', '客服接待', '企微'],
          },
          {
            key: 'payment',
            label: '支付与分账参数',
            path: '/settings/payment',
            permission: 'setting:payment:read',
            keywords: ['支付设置', '微信支付', '服务商'],
          },
          {
            key: 'ai',
            label: 'AI 与模型接入',
            path: '/settings/ai',
            permission: ['setting:ai:read', 'llmconfig:read'],
            keywords: ['LLM 接入', 'AI 参数', '大模型'],
          },
          {
            key: 'itemcode',
            label: '一物一码对接',
            path: '/settings/itemcode',
            permission: ['setting:itemcode:read', 'itemcode:read'],
            keywords: ['同步状态', '一物一码'],
          },
          {
            key: 'base',
            label: '基础与业务规则',
            path: '/settings/base',
            permission: ['setting:base:read', 'setting:rules:read'],
            keywords: ['基础与存储', '业务规则'],
          },
          {
            key: 'masterdata',
            label: '主数据托管模式',
            path: '/settings/masterdata',
            permission: 'setting:masterdata:read',
            keywords: ['主数据', 'Mono', 'LOCAL', '托管模式'],
          },
          {
            key: 'reset-data',
            label: '数据重置',
            path: '/settings/reset-data',
            permission: 'system:reset',
            keywords: ['数据重置', '清空测试数据', '初始化', 'resetdb'],
          },
        ],
      },
      {
        key: '/itemcode/inbox',
        label: '集成事件与排查',
        icon: 'InboxOutlined',
        permission: 'itemcode:read',
        tabs: [
          { key: 'inbox', label: '入站事件收件箱', permission: 'itemcode:read' },
          {
            key: 'dead-letter',
            label: '入站死信与重放',
            permission: 'itemcode:read',
            keywords: ['入站事件死信', '死信'],
          },
        ],
      },
      {
        key: '/notify/records',
        label: '消息与通知日志',
        icon: 'SoundOutlined',
        permission: 'notify:read',
        anyPermissions: ['notify:read', 'event:read'],
        tabs: [
          {
            key: 'notify',
            label: '企微应用推送记录',
            permission: 'notify:read',
            keywords: ['通知推送记录'],
          },
          {
            key: 'events',
            label: '企微回调事件',
            permission: 'event:read',
            keywords: ['企微事件记录'],
          },
          {
            key: 'messages',
            label: '企微原始消息',
            permission: 'event:read',
            keywords: ['企微消息记录'],
          },
        ],
      },
      {
        key: '/admins',
        label: '管理员',
        icon: 'SafetyCertificateOutlined',
        permission: 'admin:read',
      },
      {
        key: '/roles',
        label: '角色与权限',
        icon: 'TeamOutlined',
        permission: 'role:read',
      },
    ],
  },
];

/** 拍平所有页面（顺序即菜单顺序） */
export const ADMIN_NAV_PAGES: AdminNavLeaf[] = ADMIN_NAV.flatMap((entry) =>
  isNavGroup(entry) ? entry.pages : [entry],
);

/** 提取单个页面声明的全部权限字符串（合并 permission 与 anyPermissions） */
export const getNavPagePermissions = (
  page: Pick<AdminNavLeaf, 'permission' | 'anyPermissions'>,
): string[] => {
  const result: string[] = [];
  if (page.permission !== null && page.permission !== undefined) {
    if (Array.isArray(page.permission)) result.push(...page.permission);
    else result.push(page.permission);
  }
  if (page.anyPermissions?.length) {
    result.push(...page.anyPermissions);
  }
  return Array.from(new Set(result));
};

/** 页面声明的全部权限字符串（拍平去重数组） */
export const ADMIN_NAV_PERMISSIONS: string[] = Array.from(
  new Set(ADMIN_NAV_PAGES.flatMap((page) => getNavPagePermissions(page))),
);

/**
 * 解析环境变量中的模块开关配置（如 `VITE_ENABLED_MODULES`）：
 *   - 空值/空白 → 空集合（DEFAULT_DISABLED_MODULES 中的模块保持默认关闭）
 *   - `'all'` 或 `'*'` → 全部可选模块开启
 *   - 逗号分隔模块名 → 显式开启对应模块（自动忽略空白与未知名称）
 */
export const parseEnabledModules = (envValue?: string | null): Set<AdminModuleKey> => {
  const result = new Set<AdminModuleKey>();
  if (!envValue) return result;
  const tokens = envValue
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  for (const token of tokens) {
    const lower = token.toLowerCase();
    if (lower === 'all' || token === '*') {
      for (const key of ADMIN_MODULE_KEYS) result.add(key);
      return result;
    }
    if (ADMIN_MODULE_KEY_SET.has(token)) {
      result.add(token as AdminModuleKey);
    }
  }
  return result;
};

/** 判断页面所属实例模块是否启用（未挂 module 的页面恒启用；默认关闭的模块需在 enabledModules 中显式开启） */
export const isNavPageModuleEnabled = (
  page: Pick<AdminNavLeaf, 'module'>,
  enabledModules?: ReadonlySet<AdminModuleKey>,
): boolean => {
  if (!page.module) return true;
  if (!DEFAULT_DISABLED_MODULES.includes(page.module)) return true;
  return enabledModules ? enabledModules.has(page.module) : false;
};

/** 是否 super_admin（整站放行权限判定，但仍受实例级模块开关隐藏控制） */
export const isSuperAdminUser = (user?: NavPermissionUser | null): boolean =>
  Boolean(user?.roles?.some((r) => r?.slug === 'super_admin' || r?.role?.slug === 'super_admin'));

/** 单个页面权限判定（不含模块开关过滤，用于路由守卫直链鉴权） */
export const canAccessNavPage = (
  page: Pick<AdminNavLeaf, 'permission' | 'anyPermissions'>,
  user?: NavPermissionUser | null,
): boolean => {
  const required = getNavPagePermissions(page);
  if (required.length === 0) return true;
  if (isSuperAdminUser(user)) return true;
  const owned = user?.permissions ?? [];
  return required.some((p) => owned.includes(p));
};

/**
 * 单个页面可见性判定（用于侧边栏导航与命令面板）：
 *   - 当传入 `enabledModules` 时：先检查模块开关，**即使对 super_admin，被模块开关关闭的页面也不可见**；
 *   - 未传入 `enabledModules` 时：只做权限判定（兼容既有权限单测与路由直链守卫）。
 */
export const canSeeNavPage = (
  page: Pick<AdminNavLeaf, 'permission' | 'anyPermissions' | 'module'>,
  user?: NavPermissionUser | null,
  enabledModules?: ReadonlySet<AdminModuleKey>,
): boolean => {
  if (enabledModules !== undefined && !isNavPageModuleEnabled(page, enabledModules)) {
    return false;
  }
  return canAccessNavPage(page, user);
};

/** 判断聚合页下的单个子 Tab 对当前用户是否可见 */
export const canSeeNavTab = (
  tab: Pick<AdminNavTabMeta, 'permission'>,
  page: Pick<AdminNavLeaf, 'permission' | 'anyPermissions'>,
  user?: NavPermissionUser | null,
): boolean => {
  if (isSuperAdminUser(user)) return true;
  if (!tab.permission) return canAccessNavPage(page, user);
  const owned = user?.permissions ?? [];
  return typeof tab.permission === 'string'
    ? owned.includes(tab.permission)
    : tab.permission.some((p) => owned.includes(p));
};

/**
 * 解析当前路径应高亮的菜单项。
 * 取「最长前缀命中」——`/kf/sessions/xxx` 命中 `/kf/sessions` 而非短前缀。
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

/** 解析当前路径所属的组 key（用于默认/自动展开；返回全部命中组） */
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
    label: '经营分析',
    resources: [
      {
        resource: 'insight',
        label: '经营看板 / 门店健康度',
        actions: [{ action: 'read', label: '查看' }],
      },
      {
        resource: 'opsboard',
        label: 'AI 效率总览（原「运营看板」）',
        actions: [{ action: 'read', label: '查看' }],
      },
      {
        resource: 'copilot',
        label: 'Copilot 话术报表',
        actions: [{ action: 'read', label: '查看' }],
      },
      {
        resource: 'llmusage',
        label: 'AI 用量与成本',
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
    label: '客户与会员',
    resources: [
      {
        resource: 'contact',
        label: '客户管理 / 客户记忆',
        actions: [{ action: 'read', label: '查看' }],
      },
      {
        resource: 'contacttag',
        label: '客户标签',
        actions: [
          { action: 'read', label: '查看' },
          { action: 'write', label: '打标 / 代处理（含调整客户归属）' },
          { action: 'review', label: '审批 AI 建议标签' },
        ],
      },
      { resource: 'segment', label: '动态分群', actions: CRUD() },
      {
        resource: 'points',
        label: '积分账本',
        actions: [
          { action: 'read', label: '查看' },
          { action: 'adjust', label: '手动调分' },
        ],
      },
      { resource: 'level', label: '会员等级', actions: CRUD() },
      { resource: 'gift', label: '积分商城礼品', actions: CRUD() },
    ],
  },
  {
    key: 'stores',
    label: '门店与渠道',
    resources: [
      { resource: 'store', label: '门店管理', actions: CRUD() },
      {
        resource: 'employee',
        label: '企微员工与顾问（通讯录同步 / 顾问分配）',
        actions: [
          { action: 'read', label: '查看' },
          { action: 'create', label: '新建 / 从企微同步' },
          { action: 'update', label: '编辑' },
          { action: 'delete', label: '删除' },
        ],
      },
      {
        resource: 'channel',
        label: '渠道组织与绑定（美容师配对 / 部门映射 / 到店单与应结凭证）',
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
      {
        resource: 'groupcode',
        label: '门店客户群（群活码 / 满员自动建群）',
        actions: CRUD(),
      },
      {
        resource: 'acquisitionlink',
        label: '获客链接（企微获客助手加好友链接 / 活动归因）',
        actions: CRUD(),
      },
      { resource: 'livecode', label: '活码与加好友欢迎语（门店活码 / 企微活码）', actions: CRUD() },
      {
        resource: 'material',
        label: '小程序物料码',
        actions: [{ action: 'read', label: '生成小程序码' }],
      },
    ],
  },
  {
    key: 'commerce',
    label: '商品与交易',
    resources: [
      { resource: 'product', label: '商城商品', actions: CRUD() },
      {
        resource: 'inventory',
        label: '库存管理（库存总览 / 盘点与出入库 / 流水）',
        actions: [
          { action: 'read', label: '查看库存与流水' },
          { action: 'adjust', label: '调整库存' },
        ],
      },
      {
        resource: 'productCategory',
        label: '商城商品分类（分类管理 / 分账类目）',
        actions: CRUD(),
      },
      {
        resource: 'skinServiceItem',
        label: '护肤服务（到店服务推荐项）',
        actions: CRUD(),
      },
      {
        resource: 'order',
        label: '订单中心',
        actions: [
          { action: 'read', label: '查看' },
          { action: 'ship', label: '发货' },
          { action: 'refund', label: '退款' },
          { action: 'cancel', label: '取消 / 退积分' },
        ],
      },
      {
        resource: 'pos',
        label: '门店收银台',
        actions: [{ action: 'operate', label: '开单 / 交付确认' }],
      },
      {
        resource: 'externalOrder',
        label: '公域订单',
        actions: [
          { action: 'read', label: '查看' },
          { action: 'import', label: '导入核销' },
        ],
      },
    ],
  },
  {
    key: 'finance',
    label: '资金与分账',
    resources: [
      {
        resource: 'merchant',
        label: '商户进件',
        actions: [
          { action: 'read', label: '查看' },
          { action: 'manage', label: '进件管理' },
        ],
      },
      {
        resource: 'settlement',
        label: '分账管理（分账规则 / 记账与对账 / 微信分账执行）',
        actions: [
          { action: 'read', label: '查看分账规则 / 流水 / 对账单 / 执行单' },
          { action: 'manage', label: '规则维护 / 线下结算 / 补记 / 分账执行' },
        ],
      },
    ],
  },
  {
    key: 'marketing',
    label: '营销与内容',
    resources: [
      {
        resource: 'welcomeGift',
        label: '新人礼（活动配置 / 多券组合 / 领取记录）',
        actions: CRUD(),
      },
      { resource: 'coupon', label: '卡券中心（券模板 / 发券与核销记录）', actions: CRUD() },
      { resource: 'marketingStrategy', label: '营销策略', actions: CRUD() },
      {
        resource: 'marketingRun',
        label: '营销触发记录',
        actions: [{ action: 'read', label: '查看' }],
      },
      {
        resource: 'referral',
        label: '裂变推荐关系',
        actions: [{ action: 'read', label: '查看' }],
      },
      { resource: 'campaign', label: '计划群发', actions: CRUD() },
      { resource: 'article', label: '资讯文章与评论审核', actions: CRUD() },
      { resource: 'skinTip', label: '护肤 Tips（今日一句兜底位）', actions: CRUD() },
      {
        resource: 'content',
        label: 'AI 内容工坊（内容任务 / 素材库 / 风格模板）',
        actions: [
          { action: 'read', label: '查看' },
          { action: 'create', label: '新建' },
          { action: 'update', label: '编辑' },
          { action: 'delete', label: '删除' },
          { action: 'publish', label: '发布' },
        ],
      },
      { resource: 'moment', label: '朋友圈草稿', actions: CRUD() },
    ],
  },
  {
    key: 'service',
    label: '协同与客服',
    resources: [
      {
        resource: 'kf',
        label: '客服工作台 / 客服账号与接待',
        actions: [
          { action: 'read', label: '查看会话与账号' },
          { action: 'write', label: '接管 / 发消息 / 关闭会话' },
        ],
      },
      {
        resource: 'copilottask',
        label: '员工跟进任务（顾客回访/复购）',
        actions: [
          { action: 'read', label: '查看' },
          { action: 'write', label: '新建 / 改状态' },
        ],
      },
      {
        resource: 'stafftaskrule',
        label: '员工任务规则（触发登记表增删改查）',
        actions: [
          { action: 'read', label: '查看' },
          { action: 'update', label: '新增 / 编辑 / 删除 / 启停 / 参数配置' },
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
      { resource: 'styleTraining', label: 'AI 语气训练', actions: CRUD() },
    ],
  },
  {
    key: 'ai',
    label: 'AI 与自动化',
    resources: [
      {
        resource: 'agentprofile',
        label: 'Agent 场景与工具',
        actions: CRUD(),
      },
      { resource: 'knowledge', label: '知识库', actions: CRUD() },
      { resource: 'agenttrigger', label: '定时触发器', actions: CRUD() },
      { resource: 'agentrun', label: '执行审计', actions: [{ action: 'read', label: '查看' }] },
    ],
  },
  {
    key: 'system',
    label: '系统与集成',
    resources: [
      {
        resource: 'system',
        label: '系统体检与数据重置',
        actions: [
          { action: 'read', label: '查看系统体检' },
          { action: 'reset', label: '数据重置（清空测试数据，仅超管可用）' },
        ],
      },
      {
        resource: 'setting:base',
        label: '系统设置 · 基础设施（公网地址 / 文件存储）',
        actions: SETTING_DOMAIN_ACTIONS,
      },
      {
        resource: 'setting:channel',
        label: '系统设置 · 微信与企微渠道凭据（小程序 / 企微 / 侧边栏）',
        actions: SETTING_DOMAIN_ACTIONS,
      },
      {
        resource: 'setting:kf',
        label: '系统设置 · 微信客服（接入凭据 / 接待策略 / 话术 / 合规 / 媒体回执）',
        actions: SETTING_DOMAIN_ACTIONS,
      },
      {
        resource: 'setting:payment',
        label: '系统设置 · 支付与分账参数（微信支付直连 / 服务商 / 进件 / 分账凭据）',
        actions: SETTING_DOMAIN_ACTIONS,
      },
      {
        resource: 'setting:ai',
        label: '系统设置 · AI 参数（LLM / 向量 / 领域包 / 机器人 / 商城导购）',
        actions: SETTING_DOMAIN_ACTIONS,
      },
      { resource: 'llmconfig', label: 'AI 模型接入（LLM 配置）', actions: CRUD() },
      {
        resource: 'setting:itemcode',
        label: '系统设置 · 一物一码对接参数（中台地址 / 对接凭据 / 开关）',
        actions: SETTING_DOMAIN_ACTIONS,
      },
      {
        resource: 'setting:rules',
        label: '系统设置 · 业务规则与偏好题目（积分 / 生命周期 / 画像 / 内容 / 群发 / 自动化开关）',
        actions: SETTING_DOMAIN_ACTIONS,
      },
      {
        resource: 'setting:masterdata',
        label: '系统设置 · 主数据托管模式（LOCAL 本地可改 / MONO 只读同步，仅超管）',
        actions: SETTING_DOMAIN_ACTIONS,
      },
      {
        resource: 'itemcode',
        label: '一物一码集成（同步状态 / 正品目录与倍率 / 扫码核销账单 / 事件排查）',
        actions: [
          { action: 'read', label: '查看同步状态、字典与事件数据' },
          { action: 'update', label: '触发同步 / 重放事件' },
        ],
      },
      {
        resource: 'notify',
        label: '企微应用推送记录',
        actions: [
          { action: 'read', label: '查看通知推送记录' },
          { action: 'update', label: '重试 / 发送测试通知' },
        ],
      },
      {
        resource: 'event',
        label: '企微回调事件 / 原始消息',
        actions: [{ action: 'read', label: '查看' }],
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
      { resource: 'role', label: '角色与权限', actions: CRUD() },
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

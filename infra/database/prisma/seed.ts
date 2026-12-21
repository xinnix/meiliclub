import * as bcrypt from 'bcryptjs';
import { PrismaClient, Prisma } from '@meiliclub/database';
import { STAFF_TASK_RULE_DEFS } from '@meiliclub/shared';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error('DATABASE_URL environment variable is not set');
}

const pool = new Pool({ connectionString });
const adapter = new PrismaPg(pool);

const prisma = new PrismaClient({ adapter });

async function main() {
  console.log('🌱 Starting seed...');

  // ============================================
  // 1. Permissions
  // ============================================
  console.log('Creating permissions...');

  // 清理已废弃权限（2026-10-25 收口：menu:* 全域废弃 + Dify agent 脚手架遗留）
  //
  // 只清「没有角色在用」的僵尸权限；仍在用的（如 menu:kf 尚待迁移脚本处理）
  // 由 scripts/rbac-migrate-nav.ts 迁移完再删，避免这一步把线上角色权限清空。
  const ZOMBIE_RESOURCE_LIST = ['agent', 'landinglead', 'landingstats', 'wecom', 'user'];
  const zombiePermissions = await prisma.permission.findMany({
    where: {
      OR: [
        { resource: { in: ZOMBIE_RESOURCE_LIST } },
        { resource: 'setting', action: { in: ['create', 'delete'] } },
        { resource: 'menu', action: 'agents' },
      ],
    },
    select: { id: true },
  });
  if (zombiePermissions.length > 0) {
    const ids = zombiePermissions.map((p) => p.id);
    await prisma.rolePermission.deleteMany({ where: { permissionId: { in: ids } } });
    await prisma.permission.deleteMany({ where: { id: { in: ids } } });
    console.log(`♻️  Removed ${ids.length} zombie permissions`);
  }

  const permissions = await Promise.all([
    // Admin CRUD
    ...['create', 'read', 'update', 'delete'].map((action) =>
      prisma.permission.upsert({
        where: { resource_action: { resource: 'admin', action } },
        update: {},
        create: {
          resource: 'admin',
          action,
          description: {
            create: '创建管理员',
            read: '查看管理员',
            update: '更新管理员',
            delete: '删除管理员',
          }[action],
        },
      }),
    ),

    // Role CRUD
    ...['create', 'read', 'update', 'delete'].map((action) =>
      prisma.permission.upsert({
        where: { resource_action: { resource: 'role', action } },
        update: {},
        create: {
          resource: 'role',
          action,
          description: {
            create: '创建角色',
            read: '查看角色',
            update: '更新角色',
            delete: '删除角色',
          }[action],
        },
      }),
    ),

    // 平台参数：按配置域分权（setting:<domain>:read|update）
    // domain 与 shared settings-catalog 的 SETTING_GROUPS.domain 一一对应；
    // 客服主管只该拿到 kf，技术拿 base/channel/ai，运营拿 rules。
    ...[
      ['base', '基础设施（公网地址 / 文件存储）'],
      ['channel', '渠道凭据（小程序 / 企微 / 侧边栏）'],
      ['payment', '支付设置（微信支付直连 / 服务商 / 进件 / 分账凭据）'],
      ['ai', 'AI 能力（LLM / 向量 / 领域包 / 机器人）'],
      ['kf', '客服策略'],
      ['rules', '业务规则（积分 / 生命周期 / 画像 / 内容 / 群发）'],
      ['itemcode', '一物一码中台（中台地址 / 对接凭据 / 开关）'],
    ].flatMap(([domain, label]) =>
      [
        ['read', '查看'],
        ['update', '编辑'],
      ].map(([action, verb]) =>
        prisma.permission.upsert({
          where: { resource_action: { resource: `setting:${domain}`, action } },
          update: {},
          create: {
            resource: `setting:${domain}`,
            action,
            description: `${verb}${label}`,
          },
        }),
      ),
    ),

    // Product CRUD
    ...['create', 'read', 'update', 'delete'].map((action) =>
      prisma.permission.upsert({
        where: { resource_action: { resource: 'product', action } },
        update: {},
        create: {
          resource: 'product',
          action,
          description: {
            create: '创建商品',
            read: '查看商品',
            update: '更新商品',
            delete: '删除商品',
          }[action],
        },
      }),
    ),

    // SkinServiceItem CRUD（测肤到店服务项目，A-P3）
    ...['create', 'read', 'update', 'delete'].map((action) =>
      prisma.permission.upsert({
        where: { resource_action: { resource: 'skinServiceItem', action } },
        update: {},
        create: {
          resource: 'skinServiceItem',
          action,
          description: {
            create: '创建测肤项目',
            read: '查看测肤项目',
            update: '更新测肤项目',
            delete: '删除测肤项目',
          }[action],
        },
      }),
    ),

    // SkinTip CRUD（护肤 tips 库，今日一句兜底位，2026-12-10）
    ...['create', 'read', 'update', 'delete'].map((action) =>
      prisma.permission.upsert({
        where: { resource_action: { resource: 'skinTip', action } },
        update: {},
        create: {
          resource: 'skinTip',
          action,
          description: {
            create: '创建护肤 tips',
            read: '查看护肤 tips',
            update: '更新护肤 tips',
            delete: '删除护肤 tips',
          }[action],
        },
      }),
    ),

    // LlmUsage read（AI 用量页；2026-12-04 修复导航声明但缺 seed 的启动告警）
    prisma.permission.upsert({
      where: { resource_action: { resource: 'llmusage', action: 'read' } },
      update: {},
      create: { resource: 'llmusage', action: 'read', description: '查看 AI 用量' },
    }),

    // Notify 通知推送记录（2026-12-21 通知中心 P0）
    ...[
      ['read', '查看通知推送记录'],
      ['update', '重试通知推送 / 发送测试通知'],
    ].map(([action, description]) =>
      prisma.permission.upsert({
        where: { resource_action: { resource: 'notify', action } },
        update: {},
        create: { resource: 'notify', action, description },
      }),
    ),

    // Order 权限
    ...['read', 'ship', 'refund', 'cancel'].map((action) =>
      prisma.permission.upsert({
        where: { resource_action: { resource: 'order', action } },
        update: {},
        create: {
          resource: 'order',
          action,
          description: {
            read: '查看订单',
            ship: '订单发货',
            refund: '订单退款',
            cancel: '取消兑换退积分',
          }[action],
        },
      }),
    ),

    // ExternalOrder 权限（公域订单导入）
    ...['read', 'import'].map((action) =>
      prisma.permission.upsert({
        where: { resource_action: { resource: 'externalOrder', action } },
        update: {},
        create: {
          resource: 'externalOrder',
          action,
          description: {
            read: '查看公域订单',
            import: '导入公域订单',
          }[action],
        },
      }),
    ),

    // Knowledge CRUD（知识库）
    ...['create', 'read', 'update', 'delete'].map((action) =>
      prisma.permission.upsert({
        where: { resource_action: { resource: 'knowledge', action } },
        update: {},
        create: {
          resource: 'knowledge',
          action,
          description: {
            create: '创建知识条目',
            read: '查看知识条目',
            update: '更新知识条目',
            delete: '删除知识条目',
          }[action],
        },
      }),
    ),

    // StyleTraining CRUD（语气风格学习：聊天记录导入与提炼批次）
    ...['create', 'read', 'update', 'delete'].map((action) =>
      prisma.permission.upsert({
        where: { resource_action: { resource: 'styleTraining', action } },
        update: {},
        create: {
          resource: 'styleTraining',
          action,
          description: {
            create: '导入聊天记录（语气学习）',
            read: '查看语气学习批次',
            update: '编辑/生效/回滚语气批次',
            delete: '删除语气批次',
          }[action],
        },
      }),
    ),

    // Coupon CRUD（兑换卡）
    ...['create', 'read', 'update', 'delete'].map((action) =>
      prisma.permission.upsert({
        where: { resource_action: { resource: 'coupon', action } },
        update: {},
        create: {
          resource: 'coupon',
          action,
          description: {
            create: '创建兑换卡模板',
            read: '查看兑换卡',
            update: '更新兑换卡模板',
            delete: '删除兑换卡模板',
          }[action],
        },
      }),
    ),

    // Gift CRUD（积分礼品）
    ...['create', 'read', 'update', 'delete'].map((action) =>
      prisma.permission.upsert({
        where: { resource_action: { resource: 'gift', action } },
        update: {},
        create: {
          resource: 'gift',
          action,
          description: {
            create: '创建礼品',
            read: '查看礼品',
            update: '更新礼品',
            delete: '删除礼品',
          }[action],
        },
      }),
    ),

    // Store CRUD（门店）
    ...['create', 'read', 'update', 'delete'].map((action) =>
      prisma.permission.upsert({
        where: { resource_action: { resource: 'store', action } },
        update: {},
        create: {
          resource: 'store',
          action,
          description: {
            create: '创建门店',
            read: '查看门店',
            update: '更新门店',
            delete: '删除门店',
          }[action],
        },
      }),
    ),

    // POS 收银台（门店开单 / 交付确认）
    prisma.permission.upsert({
      where: { resource_action: { resource: 'pos', action: 'operate' } },
      update: {},
      create: {
        resource: 'pos',
        action: 'operate',
        description: '收银台：开单 / 生成领取码 / 确认交付',
      },
    }),

    // 看板（经营看板 = 老板看结果；运营看板 = 运营看效率，含 LLM 成本）
    prisma.permission.upsert({
      where: { resource_action: { resource: 'insight', action: 'read' } },
      update: {},
      create: {
        resource: 'insight',
        action: 'read',
        description: '经营看板：营收 / 订单 / 复购 / 门店维度（老板视角）',
      },
    }),
    prisma.permission.upsert({
      where: { resource_action: { resource: 'opsboard', action: 'read' } },
      update: {},
      create: {
        resource: 'opsboard',
        action: 'read',
        description: '运营看板：采纳率 / AI 用量成本 / 执行审计（含 LLM 成本）',
      },
    }),

    // Article CRUD（资讯内容）
    ...['create', 'read', 'update', 'delete'].map((action) =>
      prisma.permission.upsert({
        where: { resource_action: { resource: 'article', action } },
        update: {},
        create: {
          resource: 'article',
          action,
          description: {
            create: '创建文章',
            read: '查看文章',
            update: '更新文章',
            delete: '删除文章',
          }[action],
        },
      }),
    ),

    // Level CRUD（会员等级）
    ...['create', 'read', 'update', 'delete'].map((action) =>
      prisma.permission.upsert({
        where: { resource_action: { resource: 'level', action } },
        update: {},
        create: {
          resource: 'level',
          action,
          description: {
            create: '创建等级',
            read: '查看等级',
            update: '更新等级',
            delete: '删除等级',
          }[action],
        },
      }),
    ),

    // Points 权限（积分流水查看 + 手动调分）
    ...['read', 'adjust'].map((action) =>
      prisma.permission.upsert({
        where: { resource_action: { resource: 'points', action } },
        update: {},
        create: {
          resource: 'points',
          action,
          description: {
            read: '查看积分流水',
            adjust: '手动调分',
          }[action],
        },
      }),
    ),

    // LiveCode CRUD（企微活码）
    ...['create', 'read', 'update', 'delete'].map((action) =>
      prisma.permission.upsert({
        where: { resource_action: { resource: 'livecode', action } },
        update: {},
        create: {
          resource: 'livecode',
          action,
          description: {
            create: '创建活码',
            read: '查看活码',
            update: '更新活码',
            delete: '删除活码',
          }[action],
        },
      }),
    ),

    // AreaCode CRUD（区域码：扫码就近匹配门店）
    ...['create', 'read', 'update', 'delete'].map((action) =>
      prisma.permission.upsert({
        where: { resource_action: { resource: 'areacode', action } },
        update: {},
        create: {
          resource: 'areacode',
          action,
          description: {
            create: '创建区域码',
            read: '查看区域码',
            update: '更新区域码',
            delete: '删除区域码',
          }[action],
        },
      }),
    ),

    // Material（带参小程序码物料，只读工具）
    prisma.permission.upsert({
      where: { resource_action: { resource: 'material', action: 'read' } },
      update: {},
      create: { resource: 'material', action: 'read', description: '生成带参小程序码物料' },
    }),

    // AgentProfile CRUD（统一 AI 配置；资源名不可用 'agent'——上方 Dify 清理块会删 resource:'agent'）
    ...['create', 'read', 'update', 'delete'].map((action) =>
      prisma.permission.upsert({
        where: { resource_action: { resource: 'agentprofile', action } },
        update: {},
        create: {
          resource: 'agentprofile',
          action,
          description: {
            create: '创建 AI 场景配置',
            read: '查看 AI 场景配置',
            update: '更新 AI 场景配置',
            delete: '删除 AI 场景配置',
          }[action],
        },
      }),
    ),

    // AgentTrigger CRUD（Agent 定时触发器，三期）+ AgentRun 只读审计
    ...['create', 'read', 'update', 'delete'].map((action) =>
      prisma.permission.upsert({
        where: { resource_action: { resource: 'agenttrigger', action } },
        update: {},
        create: {
          resource: 'agenttrigger',
          action,
          description: {
            create: '创建定时触发器',
            read: '查看定时触发器',
            update: '更新定时触发器',
            delete: '删除定时触发器',
          }[action],
        },
      }),
    ),
    prisma.permission.upsert({
      where: { resource_action: { resource: 'agentrun', action: 'read' } },
      update: {},
      create: { resource: 'agentrun', action: 'read', description: '查看执行审计' },
    }),

    // LlmConfig CRUD（LLM 接入实体，供 AI 场景选择）
    ...['create', 'read', 'update', 'delete'].map((action) =>
      prisma.permission.upsert({
        where: { resource_action: { resource: 'llmconfig', action } },
        update: {},
        create: {
          resource: 'llmconfig',
          action,
          description: {
            create: '创建 LLM 接入',
            read: '查看 LLM 接入',
            update: '更新 LLM 接入',
            delete: '删除 LLM 接入',
          }[action],
        },
      }),
    ),

    // MomentDraft CRUD（朋友圈草稿：AI 生成辅助 + 人工下发）
    ...['create', 'read', 'update', 'delete'].map((action) =>
      prisma.permission.upsert({
        where: { resource_action: { resource: 'moment', action } },
        update: {},
        create: {
          resource: 'moment',
          action,
          description: {
            create: '创建朋友圈草稿',
            read: '查看朋友圈草稿',
            update: '更新朋友圈草稿',
            delete: '删除朋友圈草稿',
          }[action],
        },
      }),
    ),

    // ContentAsset CRUD（内容素材库：F10 P1，图片/视频/文档）
    ...['create', 'read', 'update', 'delete'].map((action) =>
      prisma.permission.upsert({
        where: { resource_action: { resource: 'content', action } },
        update: {},
        create: {
          resource: 'content',
          action,
          description: {
            create: '上传内容素材',
            read: '查看内容素材',
            update: '更新内容素材',
            delete: '删除内容素材',
          }[action],
        },
      }),
    ),

    // content:publish（内容任务转朋友圈草稿：F10 P2，下发类动作单独授权，对齐 moment:update 先例）
    prisma.permission.upsert({
      where: { resource_action: { resource: 'content', action: 'publish' } },
      update: {},
      create: { resource: 'content', action: 'publish', description: '内容任务转朋友圈草稿' },
    }),

    // ContactTag（客户标签：聚合查看 + 手动打标）
    ...(['read', 'write'] as const).map((action) =>
      prisma.permission.upsert({
        where: { resource_action: { resource: 'contacttag', action } },
        update: {},
        create: {
          resource: 'contacttag',
          action,
          description: action === 'read' ? '查看客户标签' : '打标/移除客户标签',
        },
      }),
    ),

    // contacttag:review（标签词表待审词批准/拒绝：受控运营轴，对齐 content:publish 单动作先例）
    prisma.permission.upsert({
      where: { resource_action: { resource: 'contacttag', action: 'review' } },
      update: {},
      create: { resource: 'contacttag', action: 'review', description: '批准/拒绝 AI 建议标签' },
    }),

    // CopilotTask（跟进任务：督视角查看 + 代处理）
    ...(['read', 'write'] as const).map((action) =>
      prisma.permission.upsert({
        where: { resource_action: { resource: 'copilottask', action } },
        update: {},
        create: {
          resource: 'copilottask',
          action,
          description: action === 'read' ? '查看跟进任务' : '代处理跟进任务',
        },
      }),
    ),

    // StaffTaskRule（员工任务规则登记表：顾客回访类规则启停/参数，M4-A 开关+参数级）
    ...(['read', 'update'] as const).map((action) =>
      prisma.permission.upsert({
        where: { resource_action: { resource: 'stafftaskrule', action } },
        update: {},
        create: {
          resource: 'stafftaskrule',
          action,
          description: {
            read: '查看员工任务规则',
            update: '启停/调参员工任务规则（延迟/派给谁/标题模板）',
          }[action],
        },
      }),
    ),

    // Employee CRUD（销售顾问）
    ...['create', 'read', 'update', 'delete'].map((action) =>
      prisma.permission.upsert({
        where: { resource_action: { resource: 'employee', action } },
        update: {},
        create: {
          resource: 'employee',
          action,
          description: {
            create: '创建员工',
            read: '查看员工',
            update: '更新员工',
            delete: '删除员工',
          }[action],
        },
      }),
    ),

    // Channel（渠道绑定 / 美容师配对 / 到店单与应结凭证；A-P3 C4）
    // read=查看三页；update=代客换绑 / 手工指认 / 员工手机号维护 / 自动配对
    ...['read', 'update'].map((action) =>
      prisma.permission.upsert({
        where: { resource_action: { resource: 'channel', action } },
        update: {},
        create: {
          resource: 'channel',
          action,
          description: {
            read: '查看渠道绑定 / 美容师配对 / 到店单与应结凭证',
            update: '代客换绑 / 手工指认 / 员工手机号维护',
          }[action],
        },
      }),
    ),

    // WecomConfig CRUD（后端 wecom.config router 使用 resource 'wecom_config'）
    ...['create', 'read', 'update', 'delete'].map((action) =>
      prisma.permission.upsert({
        where: { resource_action: { resource: 'wecom_config', action } },
        update: {},
        create: {
          resource: 'wecom_config',
          action,
          description: {
            create: '创建企微配置',
            read: '查看企微配置',
            update: '更新企微配置',
            delete: '删除企微配置',
          }[action],
        },
      }),
    ),

    // Admin 角色分配
    prisma.permission.upsert({
      where: { resource_action: { resource: 'admin', action: 'manage_roles' } },
      update: {},
      create: { resource: 'admin', action: 'manage_roles', description: '分配管理员角色' },
    }),

    // ─── 2026-10-25 菜单/权限收口：废弃全部 menu:* 权限 ───────────────────────
    //
    // 页面可见性统一落到「该页主资源的 :read」（判定链见 shared admin-nav.ts）。
    // 旧的 menu:<group> 整组放行会导致「菜单可见、点进去 403」（如 ops_test 只给
    // menu:customer 时，客户分群出现在菜单里但 segment:read 缺失），已整体移除。
    // 存量角色的菜单权限迁移见 scripts/rbac-migrate-nav.ts。
    //
    // 以下为「无 CRUD 实体但需要独立权限」的页面资源：

    // 经营洞察助手（admin 聊天页 + 企微机器人身份校验共用）
    prisma.permission.upsert({
      where: { resource_action: { resource: 'agentchat', action: 'read' } },
      update: {},
      create: { resource: 'agentchat', action: 'read', description: '使用经营洞察助手' },
    }),
    // 系统体检
    prisma.permission.upsert({
      where: { resource_action: { resource: 'system', action: 'read' } },
      update: {},
      create: { resource: 'system', action: 'read', description: '查看系统体检报告' },
    }),
    // 一物一码对接（同步状态 / 手动同步；凭据在平台参数 settings:channel 域）
    ...['read', 'update'].map((action) =>
      prisma.permission.upsert({
        where: { resource_action: { resource: 'itemcode', action } },
        update: {},
        create: {
          resource: 'itemcode',
          action,
          description: { read: '查看一物一码同步状态', update: '触发一物一码同步' }[action],
        },
      }),
    ),
    // 客服会话 / 客服账号（此前 16 个 procedure 无任何权限校验）
    ...['read', 'write'].map((action) =>
      prisma.permission.upsert({
        where: { resource_action: { resource: 'kf', action } },
        update: {},
        create: {
          resource: 'kf',
          action,
          description: action === 'read' ? '查看客服会话与账号' : '接管 / 发消息 / 关闭客服会话',
        },
      }),
    ),
    // Copilot 报表（策略效果 + 采纳率趋势，同一页两 Tab）
    prisma.permission.upsert({
      where: { resource_action: { resource: 'copilot', action: 'read' } },
      update: {},
      create: { resource: 'copilot', action: 'read', description: '查看 Copilot 报表' },
    }),
    // 增长物料（带参小程序码生成）
    prisma.permission.upsert({
      where: { resource_action: { resource: 'material', action: 'read' } },
      update: {},
      create: { resource: 'material', action: 'read', description: '生成增长物料小程序码' },
    }),

    // Contact（企微客户列表页，2026-10-15 菜单重组补齐叶子权限）
    prisma.permission.upsert({
      where: { resource_action: { resource: 'contact', action: 'read' } },
      update: {},
      create: { resource: 'contact', action: 'read', description: '查看客户' },
    }),
    // CustomerSegment CRUD（F11 自然语言客户分群，页面挂「客户」菜单组）
    ...['create', 'read', 'update', 'delete'].map((action) =>
      prisma.permission.upsert({
        where: { resource_action: { resource: 'segment', action } },
        update: {},
        create: {
          resource: 'segment',
          action,
          description: {
            create: '创建客户分群',
            read: '查看客户分群',
            update: '更新客户分群',
            delete: '删除客户分群',
          }[action],
        },
      }),
    ),
    // Campaign CRUD（F11 计划性群发，页面挂「营销」菜单组）
    ...['create', 'read', 'update', 'delete'].map((action) =>
      prisma.permission.upsert({
        where: { resource_action: { resource: 'campaign', action } },
        update: {},
        create: {
          resource: 'campaign',
          action,
          description: {
            create: '创建计划群发',
            read: '查看计划群发',
            update: '更新/排期/下发计划群发',
            delete: '删除计划群发',
          }[action],
        },
      }),
    ),
    // MarketingStrategy CRUD（F13 营销策略引擎，页面挂「营销」菜单组）
    ...['create', 'read', 'update', 'delete'].map((action) =>
      prisma.permission.upsert({
        where: { resource_action: { resource: 'marketingStrategy', action } },
        update: {},
        create: {
          resource: 'marketingStrategy',
          action,
          description: {
            create: '创建营销策略',
            read: '查看营销策略',
            update: '更新营销策略',
            delete: '删除营销策略',
          }[action],
        },
      }),
    ),
    // MarketingRun 只读（F13 营销运行记录审计）
    prisma.permission.upsert({
      where: { resource_action: { resource: 'marketingRun', action: 'read' } },
      update: {},
      create: { resource: 'marketingRun', action: 'read', description: '查看营销运行记录' },
    }),
    // Referral 只读（A-P5 推荐裂变归因审计）
    prisma.permission.upsert({
      where: { resource_action: { resource: 'referral', action: 'read' } },
      update: {},
      create: { resource: 'referral', action: 'read', description: '查看推荐关系' },
    }),
  ]);

  console.log(`✅ Created ${permissions.length} permissions`);

  // 标签词表系统初始词（意图标签，受控词表冷启动；与 apps/api copilot-generate.service.ts
  // 的 INTENT_LABELS 保持同步——跨包不 import，字面量双写）。
  // 注意：必须在 permissions Promise.all 之外 seed——该数组的返回值会进角色分配循环，
  // 混入 TagDef 行会把 tagDef.id 当 permissionId 用，FK 直接炸。
  await Promise.all(
    (['使用咨询', '价格异议', '安全顾虑', '投诉'] as const).map((name) =>
      prisma.tagDef.upsert({
        where: { name },
        update: {},
        create: { name, status: 'ACTIVE', origin: 'MANUAL', note: '意图标签系统初始词' },
      }),
    ),
  );

  // ============================================
  // 1.5 AgentProfile 初始数据（统一 AI 配置；update: {} 不覆盖运营已改值）
  // ============================================
  console.log('Seeding agent profiles...');
  await prisma.agentProfile.upsert({
    where: { sceneKey: 'kf_reception' },
    update: {},
    create: { sceneKey: 'kf_reception', name: '客服接待人设', enabled: true },
  });
  await prisma.agentProfile.upsert({
    where: { sceneKey: 'welcome_msg' },
    update: {},
    create: {
      sceneKey: 'welcome_msg',
      name: '加好友欢迎语',
      enabled: true,
      // 欢迎语 60 字内短文案，显式关 thinking（deepseek-flash 推理吃满小 maxTokens 致 content 空）
      thinkingEnabled: false,
      fallbackText:
        '您好呀～我是您的专属顾问，很高兴认识你！有任何问题随时找我，小程序里还有新人福利等你领取哦～',
    },
  });
  await prisma.agentProfile.upsert({
    where: { sceneKey: 'copilot_copy' },
    update: {},
    create: { sceneKey: 'copilot_copy', name: '侧边栏话术生成', enabled: true },
  });
  await prisma.agentProfile.upsert({
    where: { sceneKey: 'contact_tags' },
    update: {},
    create: { sceneKey: 'contact_tags', name: '用户画像总结', enabled: true },
  });
  await prisma.agentProfile.upsert({
    where: { sceneKey: 'moment_post' },
    update: {},
    create: { sceneKey: 'moment_post', name: '朋友圈文案', enabled: true },
  });
  await prisma.agentProfile.upsert({
    where: { sceneKey: 'boss_insight' },
    update: {},
    create: { sceneKey: 'boss_insight', name: '经营洞察助手', enabled: true },
  });
  await prisma.agentProfile.upsert({
    where: { sceneKey: 'staff_chat' },
    update: {},
    create: {
      sceneKey: 'staff_chat',
      name: '员工端助手（小芬）',
      enabled: true,
      // 对话问数 = 短结论 + 工具数据，显式关 thinking（deepseek thinking 吃满 maxTokens 致 content 空的既有坑）
      thinkingEnabled: false,
      // 工具白名单：员工只读查询 + save_memory（AI 写记忆走待确认，确认后才生效）+
      // 任务写操作三件套（create_tasks M5-T / urge_task + reschedule_task M4-A：
      // 权限判定全部在服务端 StaffTasksService——SELF 403、范围外 404，工具层不重复判定；
      // 拆分方案 §4.5；scope 类参数一律不进工具入参）。存量库 AgentProfile 行是运营权威，
      // upsert 不覆盖——升级环境需在管理端「Agent 配置」里补勾新工具。
      tools: {
        allow: [
          'query_inventory',
          'query_transfers',
          'search_customers',
          'get_customer',
          'query_customer_activity',
          'save_memory',
          'create_tasks',
          'urge_task',
          'reschedule_task',
          // M4-C：对话里也能口述出业绩草稿（页面麦克风走 REST /performance/draft 同源服务）
          'draft_performance',
          // H4：门店健康度问数（只读，数字来自 store_health_snapshots，T+1 每日 04:00 出昨日；
          // 范围服务端按会话身份解析，越权礼貌拒答）
          'query_store_health',
        ],
      },
    },
  });
  // B-P1 D1：早报与回访话术两个场景（枚举/对照表/种子三处已同步）
  await prisma.agentProfile.upsert({
    where: { sceneKey: 'staff_today' },
    update: {},
    create: {
      sceneKey: 'staff_today',
      name: '员工端早报',
      enabled: true,
      // 早报 = 短文本三件事，显式关 thinking（同上）
      thinkingEnabled: false,
      fallbackText: '今天有 {{count}} 件待办，最紧要的是 {{top}}，先把这件做完。',
    },
  });
  await prisma.agentProfile.upsert({
    where: { sceneKey: 'staff_script' },
    update: {},
    create: {
      sceneKey: 'staff_script',
      name: '员工端回访话术',
      enabled: true,
      thinkingEnabled: false,
    },
  });
  // M4-B：员工端晚间日报（触发器逐人生成；模型故障退模板，AgentRun 审计；枚举/对照表/种子三处已同步）
  await prisma.agentProfile.upsert({
    where: { sceneKey: 'staff_daily_report' },
    update: {},
    create: {
      sceneKey: 'staff_daily_report',
      name: '员工端晚间日报',
      enabled: true,
      thinkingEnabled: false,
    },
  });
  // M5-N2：资讯 AI 总结（枚举/对照表/种子三处已同步；失败不缓存可重试）
  await prisma.agentProfile.upsert({
    where: { sceneKey: 'staff_info_digest' },
    update: {},
    create: {
      sceneKey: 'staff_info_digest',
      name: '资讯AI总结',
      enabled: true,
      thinkingEnabled: false,
    },
  });
  // M5-M2：员工端一键成稿（营销内容改写成三平台成稿，出参结构化 JSON）
  await prisma.agentProfile.upsert({
    where: { sceneKey: 'staff_content_remix' },
    update: {},
    create: {
      sceneKey: 'staff_content_remix',
      name: '员工端一键成稿',
      enabled: true,
      thinkingEnabled: false,
    },
  });
  // M4-C：业绩口述草稿（口述文本→业绩登记草稿 JSON，只出草稿不落库，提交人手走 mono）
  await prisma.agentProfile.upsert({
    where: { sceneKey: 'staff_performance_draft' },
    update: {},
    create: {
      sceneKey: 'staff_performance_draft',
      name: '业绩口述草稿',
      enabled: true,
      // 结构化短 JSON 出参，无需推理（同 staff_chat 关 thinking 的既有坑）
      thinkingEnabled: false,
    },
  });
  await prisma.agentProfile.upsert({
    where: { sceneKey: 'kf_intent' },
    update: {},
    create: {
      sceneKey: 'kf_intent',
      name: '客服意图分类',
      enabled: true,
      // 意图分类 = 机械短 JSON 输出，无需推理（thinking 只会拖慢首响）
      thinkingEnabled: false,
    },
  });
  await prisma.agentProfile.upsert({
    where: { sceneKey: 'kf_handoff' },
    update: {},
    create: {
      sceneKey: 'kf_handoff',
      name: '客服转接交接摘要',
      enabled: true,
      // 交接摘要 = 短文本抽取，无需推理
      thinkingEnabled: false,
    },
  });
  await prisma.agentProfile.upsert({
    where: { sceneKey: 'customer_profile' },
    update: {},
    create: {
      sceneKey: 'customer_profile',
      name: '客户画像',
      enabled: true,
      // 画像一段话摘要，显式关 thinking（deepseek thinking 吃满 maxTokens 致 content 空的既有坑）
      thinkingEnabled: false,
    },
  });
  await prisma.agentProfile.upsert({
    where: { sceneKey: 'kf_query_fix' },
    update: {},
    create: {
      sceneKey: 'kf_query_fix',
      name: '客服检索查询改写',
      enabled: true,
      // 查询改写 = 机械短输出，无需推理
      thinkingEnabled: false,
    },
  });
  // KF 入站图片理解（媒体管线 L3，docs/dev/kf-media-handling-plan.md §5.5）：
  // VLM 定向客服语境描述；出参纯文本描述，显式关 thinking（deepseek thinking 吃满 maxTokens 既有坑）
  await prisma.agentProfile.upsert({
    where: { sceneKey: 'kf_media_vision' },
    update: {},
    create: {
      sceneKey: 'kf_media_vision',
      name: '客服图片理解',
      enabled: true,
      thinkingEnabled: false,
    },
  });
  // 商城导购助手（S4）：预算收紧（同步 HTTP 等待，2 轮/20s），仅 3 只读工具白名单
  await prisma.agentProfile.upsert({
    where: { sceneKey: 'mall_assistant' },
    update: {},
    create: {
      sceneKey: 'mall_assistant',
      name: '商城导购助手',
      enabled: true,
      loopParams: { maxTurns: 2, totalTimeoutMs: 20000, turnTimeoutMs: 12000 },
      tools: { allow: ['query_my_orders', 'query_my_points', 'query_my_spending'] },
    },
  });
  // 语气风格提炼（style-training）：管理端消费，从导入的历史聊天提炼商家语气画像
  await prisma.agentProfile.upsert({
    where: { sceneKey: 'style_analysis' },
    update: {},
    create: {
      sceneKey: 'style_analysis',
      name: '语气风格提炼',
      enabled: true,
      // 结构化 JSON 出参，显式关 thinking（deepseek thinking 吃满 maxTokens 致 content 空的既有坑）
      thinkingEnabled: false,
    },
  });
  // 内容物料文案生成（F10 P2）：管理端消费，产出仅内容建议、分发由运营手动触发
  await prisma.agentProfile.upsert({
    where: { sceneKey: 'content_copy' },
    update: {},
    create: {
      sceneKey: 'content_copy',
      name: '内容物料文案',
      enabled: true,
      // 结构化 JSON 出参，显式关 thinking（deepseek thinking 吃满 maxTokens 致 content 空的既有坑）
      thinkingEnabled: false,
    },
  });
  // 记忆驱动选题（F10 P2）：聚合 ContactMemory 产出群体级关注点，仅私域通道（公域硬拒在服务层）
  await prisma.agentProfile.upsert({
    where: { sceneKey: 'content_topics' },
    update: {},
    create: {
      sceneKey: 'content_topics',
      name: '记忆驱动选题',
      enabled: true,
      // 结构化 JSON 出参，显式关 thinking（同上）
      thinkingEnabled: false,
    },
  });
  // 小红书卡片组生成（F10 P3）：六原型结构化文案（渲染合成在 admin 前端），公域物料禁客户记忆
  await prisma.agentProfile.upsert({
    where: { sceneKey: 'content_carousel' },
    update: {},
    create: {
      sceneKey: 'content_carousel',
      name: '小红书卡片组',
      enabled: true,
      // 大体积结构化 JSON 出参，显式关 thinking（同上）
      thinkingEnabled: false,
    },
  });
  // 自然语言客户分群编译（F11）：NL→筛选 DSL，LLM 只产配置不执行
  await prisma.agentProfile.upsert({
    where: { sceneKey: 'customer_segment' },
    update: {},
    create: {
      sceneKey: 'customer_segment',
      name: '客户分群编译',
      enabled: true,
      // 结构化 JSON 出参，显式关 thinking（同上）
      thinkingEnabled: false,
    },
  });
  // 营销策略 AI 决策（F13）：事件触发时判断是否发放，fail-closed 只产建议不触达
  await prisma.agentProfile.upsert({
    where: { sceneKey: 'marketing_decision' },
    update: {},
    create: {
      sceneKey: 'marketing_decision',
      name: '营销发放决策',
      enabled: true,
      // 结构化 JSON 出参，显式关 thinking（同上）
      thinkingEnabled: false,
    },
  });
  // 知识文档提炼（F5.1）：上传文档分段后逐段提炼 ENTITY/POLICY/RECO 条目
  await prisma.agentProfile.upsert({
    where: { sceneKey: 'knowledge_extract' },
    update: {},
    create: {
      sceneKey: 'knowledge_extract',
      name: '知识文档提炼',
      enabled: true,
      // 结构化 JSON 出参（每段 ≤5 条知识条目），显式关 thinking（同上）
      thinkingEnabled: false,
    },
  });
  console.log('✅ Seeded agent profiles (…, kf_query_fix, mall_assistant, style_analysis)');

  // 接待管线退役（2026-11-19 拍板）：清理历史遗留的场景配置与权限行（agent_pipelines 表由迁移 DROP）
  await prisma.agentProfile.deleteMany({ where: { sceneKey: 'pipeline_assistant' } });
  await prisma.permission.deleteMany({ where: { resource: 'agentpipeline' } });

  // 测肤视觉场景（定制方案 §7.3，管线移植自开颜）：连接回落全局平台参数，
  // 模型须支持图片输入——正式选型待 G3 拍板，dev 用本机多模态模型（如 qwen3.5）即可联调
  await prisma.agentProfile.upsert({
    where: { sceneKey: 'skin_photo_vision' },
    update: {},
    create: {
      sceneKey: 'skin_photo_vision',
      name: '肤质照片评估（软测肤）',
      enabled: true,
      // 结构化 JSON 出参，显式关 thinking（推理吃满 maxTokens 致 content 空的既有坑）
      thinkingEnabled: false,
    },
  });
  await prisma.agentProfile.upsert({
    where: { sceneKey: 'device_report_vision' },
    update: {},
    create: {
      sceneKey: 'device_report_vision',
      name: '测肤仪报告识别',
      enabled: true,
      thinkingEnabled: false,
    },
  });
  console.log('✅ Seeded agent profiles (…, skin_photo_vision, device_report_vision)');

  // ============================================
  // 1.6 AgentTrigger 初始行（M4-B 员工日报：单条每日触发器，固定 id 幂等 upsert）
  // 扇出范围/取数在 runner（isActive 且 scope=DEALER/STORE），此处只定调度与启停。
  // ============================================
  console.log('Seeding agent triggers...');
  {
    // 时刻取平台参数 STAFF_DAILY_REPORT_HOUR（默认 20），收敛到受限调度枚举已有的整点；
    // 已建行不覆盖（update:{}）——运行中改时刻/启停直接编辑「定时触发器」行
    const hourSetting = await prisma.systemSetting.findUnique({
      where: { key: 'STAFF_DAILY_REPORT_HOUR' },
      select: { value: true },
    });
    const requested = Number(hourSetting?.value ?? 20);
    const hour = [4, 9, 20, 21].includes(requested) ? requested : 20;
    // next_run_at = 今天该时刻否则明天（与 apps/api compute-next-run 同口径；seed 不依赖 api 代码）
    const nextRunAt = new Date();
    nextRunAt.setMinutes(0, 0, 0);
    nextRunAt.setHours(hour);
    if (nextRunAt.getTime() <= Date.now()) nextRunAt.setDate(nextRunAt.getDate() + 1);
    await prisma.agentTrigger.upsert({
      where: { id: 'staff-daily-report' },
      update: {},
      create: {
        id: 'staff-daily-report',
        name: '员工日报',
        action: 'STAFF_DAILY_REPORT',
        schedule: `DAILY_${String(hour).padStart(2, '0')}` as Prisma.AgentTriggerSchedule,
        params: {},
        enabled: true,
        nextRunAt,
      },
    });

    // H1+H2 门店健康度：每日 04:00 算昨日快照（幂等落 store_health_snapshots；mono 域缺数不 block）
    const next04 = new Date();
    next04.setMinutes(0, 0, 0);
    next04.setHours(4);
    if (next04.getTime() <= Date.now()) next04.setDate(next04.getDate() + 1);
    await prisma.agentTrigger.upsert({
      where: { id: 'store-health-snapshot' },
      update: {},
      create: {
        id: 'store-health-snapshot',
        name: '门店健康快照',
        action: 'STORE_HEALTH_SNAPSHOT',
        schedule: 'DAILY_04' as Prisma.AgentTriggerSchedule,
        params: {},
        enabled: true,
        nextRunAt: next04,
      },
    });
  }
  console.log('✅ Seeded agent triggers (员工日报 + 门店健康快照)');

  // ============================================
  // B-P1 D1 + M3-R：员工端任务规则登记表（代码侧 SSOT = shared STAFF_TASK_RULE_DEFS）
  // update:{} —— DB 行是运营权威（启停/延迟/标题/派给谁可后台改），seed 只在缺行时补默认值。
  // 事件白名单与处理逻辑恒在代码，本表不是通用规则引擎。
  // M3-R：唯一键放宽为 (eventType, taskType)——同事件多规则（领分同时派售后回访 + 复购提醒）。
  // CLOSE 规则 taskType 为 NULL：Prisma 复合唯一输入不接受 null，走 findFirst 探测，
  // 唯一性由 partial 索引 staff_task_rules_event_type_close_key（task_type IS NULL）兜底。
  // ============================================
  console.log('Seeding staff task rules...');
  for (const def of STAFF_TASK_RULE_DEFS) {
    const createData = {
      eventType: def.eventType,
      name: def.name,
      enabled: true,
      delayMinutes: def.delayMinutes,
      titleTemplate: def.titleTemplate,
      assignTo: def.assignTo,
      action: def.action,
      taskType: def.taskType ?? null,
      subjectType: def.subjectType,
      closeTaskTypes: def.closeTaskTypes ?? Prisma.JsonNull,
      closeMatchKey: def.closeMatchKey ?? null,
      actionKey: def.actionKey ?? null,
      priority: def.priority,
      description: def.description ?? null,
    };
    // CLOSE 规则 taskType 为 NULL：Prisma 复合唯一输入不接受 null/DbNull，
    // NULL 行走 findFirst 探测，唯一性由 partial 索引（task_type IS NULL）兜底
    const existing =
      def.taskType == null
        ? await prisma.staffTaskRule.findFirst({
            where: { eventType: def.eventType, taskType: null },
          })
        : await prisma.staffTaskRule.findUnique({
            where: {
              eventType_taskType: { eventType: def.eventType, taskType: def.taskType },
            },
          });
    if (!existing) {
      await prisma.staffTaskRule.create({ data: createData });
    }
  }
  console.log(`✅ Seeded staff task rules (${STAFF_TASK_RULE_DEFS.length})`);

  // 测肤到店项目模板（定制方案 §7.3：推荐先挂总部定义的服务项目模板）。
  // slug 式固定 id upsert + update:{}：运营改过的不回写；demo 数据，生产可 ARCHIVED。
  console.log('Seeding skin service items...');
  const skinServiceItems = [
    {
      id: 'skin_svc_hydrate',
      name: '水润焕活护理',
      category: '面部护理',
      description: '针对干燥缺水肌肤的深层补水护理，含导入仪保湿导入。',
      durationMin: 60,
      priceFen: 39800,
      concerns: ['缺水干燥'],
    },
    {
      id: 'skin_svc_soothe',
      name: '屏障修护舒缓护理',
      category: '面部护理',
      description: '针对泛红敏感与屏障受损的舒缓修护护理。',
      durationMin: 60,
      priceFen: 39800,
      concerns: ['泛红敏感'],
    },
    {
      id: 'skin_svc_pore',
      name: '小气泡深层清洁',
      category: '面部护理',
      description: '针对毛孔粗大与黑头的深层清洁项目。',
      durationMin: 45,
      priceFen: 29800,
      concerns: ['毛孔粗大', '痘痘'],
    },
    {
      id: 'skin_svc_bright',
      name: '焕采提亮护理',
      category: '面部护理',
      description: '针对肤色暗沉不均的提亮焕采护理。',
      durationMin: 60,
      priceFen: 42800,
      concerns: ['肤色暗沉'],
    },
  ] as const;
  for (const item of skinServiceItems) {
    await prisma.skinServiceItem.upsert({
      where: { id: item.id },
      update: {},
      create: {
        id: item.id,
        name: item.name,
        category: item.category,
        description: item.description,
        durationMin: item.durationMin,
        priceFen: item.priceFen,
        concerns: item.concerns,
        status: 'ACTIVE',
        sort: skinServiceItems.indexOf(item),
      },
    });
  }
  console.log('✅ Seeded skin service items (4 demo 项目)');

  // 护肤 tips 首批 ACTIVE（今日一句兜底位，2026-12-10）：4 肤质 × 4 季节各 1 条 + 场景 6 条。
  // 全部 ≤36 字，已自检 KF 违禁词表与 SKIN_TIP_MEDICAL_CLAIM_WORDS（医疗功效宣称）；
  // tags 优先用偏好题默认词表（补水保湿/抗初老/美白淡斑/舒缓修护/控油祛痘/香氛），
  // favorites 命中才会在打分时 +2。固定 id upsert + update:{}：运营改过的不回写。
  console.log('Seeding skin tips...');
  const skinTips = [
    // ── 干性 ──
    {
      id: 'skin_tip_dry_spring',
      content: '干皮春天风大，乳液后加一层面霜锁水，两颊不紧绷',
      skinTypes: ['干性'],
      seasons: ['SPRING'],
      tags: ['补水保湿'],
    },
    {
      id: 'skin_tip_dry_summer',
      content: '夏天空调房久待，干皮随身备保湿喷雾，轻按助吸收',
      skinTypes: ['干性'],
      seasons: ['SUMMER'],
      tags: ['补水保湿'],
    },
    {
      id: 'skin_tip_dry_autumn',
      content: '秋风起，干皮洗澡水别太热，润体乳趁身体微湿擦',
      skinTypes: ['干性'],
      seasons: ['AUTUMN'],
      tags: ['补水保湿'],
    },
    {
      id: 'skin_tip_dry_winter',
      content: '冬天暖气房易起皮，睡前厚涂一层膏霜，早起水润',
      skinTypes: ['干性'],
      seasons: ['WINTER'],
      tags: ['补水保湿'],
    },
    // ── 油性 ──
    {
      id: 'skin_tip_oily_spring',
      content: '油皮春天转暖，早晚各一次温和洁面就够，别过度去油',
      skinTypes: ['油性'],
      seasons: ['SPRING'],
      tags: ['控油祛痘'],
    },
    {
      id: 'skin_tip_oily_summer',
      content: '油皮夏天午后用清水轻洗T区，清爽又不过度清洁',
      skinTypes: ['油性'],
      seasons: ['SUMMER'],
      tags: ['控油祛痘'],
    },
    {
      id: 'skin_tip_oily_autumn',
      content: '油皮秋天出油变少，清爽水换成保湿型，水油更平衡',
      skinTypes: ['油性'],
      seasons: ['AUTUMN'],
      tags: ['控油祛痘'],
    },
    {
      id: 'skin_tip_oily_winter',
      content: '油皮冬天也要保湿，清爽乳液打底，外油内干会改善',
      skinTypes: ['油性'],
      seasons: ['WINTER'],
      tags: ['控油祛痘'],
    },
    // ── 混合性 ──
    {
      id: 'skin_tip_combo_spring',
      content: '混合肌春天两颊先干，T区少涂面霜，两颊多补一层',
      skinTypes: ['混合性'],
      seasons: ['SPRING'],
      tags: ['补水保湿'],
    },
    {
      id: 'skin_tip_combo_summer',
      content: '混合肌夏天分区内养：T区控油，两颊保湿',
      skinTypes: ['混合性'],
      seasons: ['SUMMER'],
      tags: ['控油祛痘'],
    },
    {
      id: 'skin_tip_combo_autumn',
      content: '混合肌换季先护两颊，脸颊干痒时局部敷个水膜',
      skinTypes: ['混合性'],
      seasons: ['AUTUMN'],
      tags: ['补水保湿'],
    },
    {
      id: 'skin_tip_combo_winter',
      content: '混合肌冬天U区易卡粉，妆前两颊乳液多按几下',
      skinTypes: ['混合性'],
      seasons: ['WINTER'],
      tags: ['补水保湿'],
    },
    // ── 敏感性 ──
    {
      id: 'skin_tip_sens_spring',
      content: '敏感肌春天花粉多，出门戴口罩，回家先温水洁面',
      skinTypes: ['敏感性'],
      seasons: ['SPRING'],
      tags: ['舒缓修护'],
    },
    {
      id: 'skin_tip_sens_summer',
      content: '敏感肌夏天防晒靠硬装备，帽子伞先行，新物先耳后试',
      skinTypes: ['敏感性'],
      seasons: ['SUMMER'],
      tags: ['舒缓修护'],
    },
    {
      id: 'skin_tip_sens_autumn',
      content: '敏感肌换季做减法，停掉功效单品，只留保湿三件',
      skinTypes: ['敏感性'],
      seasons: ['AUTUMN'],
      tags: ['舒缓修护'],
    },
    {
      id: 'skin_tip_sens_winter',
      content: '敏感肌进暖气房前给两颊补层霜，减少温差刺激',
      skinTypes: ['敏感性'],
      seasons: ['WINTER'],
      tags: ['舒缓修护'],
    },
    // ── 场景（全肤质、全年通用，favorites 命中才加分）──
    {
      id: 'skin_tip_scene_change_season',
      content: '换季别急着全套换新，一次只换一件，皮肤适应更从容',
      skinTypes: [],
      seasons: [],
      tags: ['舒缓修护'],
    },
    {
      id: 'skin_tip_scene_after_sun',
      content: '晒后先降温再保湿，冷毛巾湿敷十分钟，别急着上功效面膜',
      skinTypes: [],
      seasons: [],
      tags: ['舒缓修护'],
    },
    {
      id: 'skin_tip_scene_late_night',
      content: '熬夜后气色暗，早起温水洗脸，白天记得多喝水',
      skinTypes: [],
      seasons: [],
      tags: ['抗初老'],
    },
    {
      id: 'skin_tip_scene_redness',
      content: '泛红刺痛别乱试新品，精简护肤多观察，持续不适找顾问',
      skinTypes: [],
      seasons: [],
      tags: ['舒缓修护'],
    },
    {
      id: 'skin_tip_scene_makeup',
      content: '妆前五分钟补个水膜，上妆更服帖不浮粉',
      skinTypes: [],
      seasons: [],
      tags: ['补水保湿'],
    },
    {
      id: 'skin_tip_scene_sleep',
      content: '睡饱觉就是很好的护肤，今晚试试早半小时放下手机',
      skinTypes: [],
      seasons: [],
      tags: ['抗初老'],
    },
  ] as const;
  for (const tip of skinTips) {
    await prisma.skinTip.upsert({
      where: { id: tip.id },
      update: {},
      create: {
        id: tip.id,
        content: tip.content,
        skinTypes: [...tip.skinTypes],
        seasons: [...tip.seasons],
        tags: [...tip.tags],
        status: 'ACTIVE',
        sort: skinTips.indexOf(tip),
      },
    });
  }
  console.log(`✅ Seeded skin tips (${skinTips.length} 条 ACTIVE)`);

  // ============================================
  // 1.7 内容风格模板出厂内置（F10 增强：小红书 CAROUSEL 生成前可选图文一体风格）
  //
  // 双源模式：slug 寻址 upsert + update:{} —— 出厂默认只写一次，
  // 运营在 Admin 改过的模板永不被 seed 回写；textConfig 契约见 shared
  // ContentStyleTextConfigInputSchema（seed 不依赖 shared 包，字段两处同步）。
  // visualTheme 对应 admin xhsCardsTemplate.ts 主题注册表的 CSS（CLASSIC_BLUE = 现状基线）。
  // ============================================
  console.log('Seeding content style templates...');
  await prisma.contentStyleTemplate.upsert({
    where: { slug: 'classic-blue-pro' },
    update: {},
    create: {
      slug: 'classic-blue-pro',
      name: '经典蓝 · 专业口吻',
      description: '现有默认风格基线：Apple 式蓝色卡片 + 资深顾问口吻',
      visualTheme: 'CLASSIC_BLUE',
      isBuiltin: true,
      textConfig: {
        tone: '专业、克制、有洞察力：像资深行业顾问向老板讲透一件事。多用短句与因果链，少感叹号；不堆网络热词，专业术语跟一句大白话解释。',
        audience: '中小企业老板与私域/销售团队负责人',
        lengthPolicy: 'standard',
        emojiDensity: 'low',
        structurePreference:
          '观点先行、论据跟随；每张卡片只讲一件事；正文小标题分节，结尾一句价值观收束加一个问句引评论。',
        bannedElements: ['网络流行梗', '夸张感叹号连用', '「家人们谁懂啊」式口语'],
      } as unknown as Prisma.InputJsonValue,
    },
  });
  await prisma.contentStyleTemplate.upsert({
    where: { slug: 'warm-magazine-seeding' },
    update: {},
    create: {
      slug: 'warm-magazine-seeding',
      name: '暖调杂志 · 种草口吻',
      description: '生活方式杂志感暖色卡片 + 闺蜜分享口吻',
      visualTheme: 'WARM_MAGAZINE',
      isBuiltin: true,
      textConfig: {
        tone: '温柔真诚的朋友口吻：像信任的闺蜜分享真实体验。多用第一人称视角与场景细节（周几、几点、什么天气），句子短、有呼吸感；允许适度轻感叹，但每个观点都要落到具体事实。',
        audience: '注重生活品质的 C 端消费者（美容/健康/家居类目为主）',
        lengthPolicy: 'standard',
        emojiDensity: 'medium',
        structurePreference:
          '场景切入（一个具体瞬间）→ 感受 → 转折（原来如此）→ 轻建议；卡片标题口语化；正文超短段落（1-2 句一段），结尾留一个开放式提问。',
        bannedElements: ['绝对化断言', '专业术语堆砌', '命令式催促（快抢/别犹豫）'],
      } as unknown as Prisma.InputJsonValue,
    },
  });
  await prisma.contentStyleTemplate.upsert({
    where: { slug: 'dark-contrast-review' },
    update: {},
    create: {
      slug: 'dark-contrast-review',
      name: '深色高对比 · 测评口吻',
      description: '深色高对比科技感卡片 + 冷静测评者口吻',
      visualTheme: 'DARK_CONTRAST',
      isBuiltin: true,
      textConfig: {
        tone: '冷静犀利的测评者口吻：先给结论再摆证据，像第三方横评博主。敢下判断、敢说局限（适合谁、不适合谁），用数据与对比说话；不堆形容词，每个评价都附一个可验证依据。',
        audience: '做购买决策前做功课的理性用户',
        lengthPolicy: 'concise',
        emojiDensity: 'none',
        structurePreference:
          '结论前置（首卡即给判断）→ 三条硬证据（优先用数字对撞页）→ 局限说明 → 适用人群圈定；正文条目化，一句一条；结尾给一句话决策建议。',
        bannedElements: ['模糊评价（还不错/挺好的）', '无出处的数据', '情绪化感叹'],
      } as unknown as Prisma.InputJsonValue,
    },
  });
  console.log('✅ Seeded content style templates (3 builtin)');

  // ============================================
  // 2. Roles
  // ============================================
  console.log('Creating roles...');

  const superAdminRole = await prisma.role.upsert({
    where: { slug: 'super_admin' },
    update: {},
    create: {
      name: '超级管理员',
      slug: 'super_admin',
      description: '系统超级管理员，拥有所有权限',
      level: 0,
      isSystem: true,
    },
  });

  const adminRole = await prisma.role.upsert({
    where: { slug: 'admin' },
    update: {},
    create: {
      name: '管理员',
      slug: 'admin',
      description: '系统管理员',
      level: 100,
      isSystem: true,
    },
  });

  const viewerRole = await prisma.role.upsert({
    where: { slug: 'viewer' },
    update: {},
    create: {
      name: '访客',
      slug: 'viewer',
      description: '只读权限管理员',
      level: 200,
      isSystem: true,
    },
  });

  console.log('✅ Created 3 roles');

  // ============================================
  // 3. Assign Permissions to Roles
  // ============================================
  console.log('Assigning permissions to roles...');

  // Super admin gets all permissions
  for (const permission of permissions) {
    await prisma.rolePermission.upsert({
      where: {
        roleId_permissionId: {
          roleId: superAdminRole.id,
          permissionId: permission.id,
        },
      },
      update: {},
      create: {
        roleId: superAdminRole.id,
        permissionId: permission.id,
      },
    });
  }

  // Admin gets all except delete
  const adminPermissions = permissions.filter((p) => !p.action.includes('delete'));
  for (const permission of adminPermissions) {
    await prisma.rolePermission.upsert({
      where: {
        roleId_permissionId: {
          roleId: adminRole.id,
          permissionId: permission.id,
        },
      },
      update: {},
      create: {
        roleId: adminRole.id,
        permissionId: permission.id,
      },
    });
  }

  // Viewer：全部只读权限（menu:* 已废弃，页面可见性由各资源 :read 决定）
  // 注意 setting:*:read 也给，否则访客看不到任何配置页（只读仍然可看）。
  const viewerPermissions = permissions.filter((p) => p.action === 'read');
  for (const permission of viewerPermissions) {
    await prisma.rolePermission.upsert({
      where: {
        roleId_permissionId: {
          roleId: viewerRole.id,
          permissionId: permission.id,
        },
      },
      update: {},
      create: {
        roleId: viewerRole.id,
        permissionId: permission.id,
      },
    });
  }

  console.log('✅ Assigned permissions to roles');

  // ============================================
  // 4. Demo Admin Users
  // ============================================
  // 生产环境安全守卫：demo 账号使用弱密码，禁止静默创建。
  // 需要初始化管理员时显式设置 SEED_BOOTSTRAP_PASSWORD（可配 SEED_BOOTSTRAP_EMAIL）。
  const isProduction = process.env.NODE_ENV === 'production';
  const bootstrapEmail = process.env.SEED_BOOTSTRAP_EMAIL || 'superadmin@example.com';
  const bootstrapPassword = process.env.SEED_BOOTSTRAP_PASSWORD;

  if (isProduction && !bootstrapPassword) {
    console.log(
      '⏭️  [seed] NODE_ENV=production 且未设置 SEED_BOOTSTRAP_PASSWORD，跳过演示账号创建。' +
        '如需初始化管理员，请设置 SEED_BOOTSTRAP_EMAIL / SEED_BOOTSTRAP_PASSWORD 后重跑 seed。',
    );
  } else {
    console.log('Creating demo admin users...');

    const passwordHash = await bcrypt.hash(bootstrapPassword || 'password123', 10);

    await prisma.admin.upsert({
      where: { email: bootstrapEmail },
      update: {},
      create: {
        username: bootstrapEmail.split('@')[0],
        email: bootstrapEmail,
        passwordHash,
        firstName: 'Super',
        lastName: 'Admin',
        roles: {
          create: { roleId: superAdminRole.id },
        },
      },
    });

    if (bootstrapPassword) {
      console.log(`✅ Created bootstrap admin: ${bootstrapEmail}`);
    } else {
      await prisma.admin.upsert({
        where: { email: 'admin@example.com' },
        update: {},
        create: {
          username: 'admin',
          email: 'admin@example.com',
          passwordHash,
          firstName: 'Admin',
          lastName: 'User',
          roles: {
            create: { roleId: adminRole.id },
          },
        },
      });

      await prisma.admin.upsert({
        where: { email: 'viewer@example.com' },
        update: {},
        create: {
          username: 'viewer',
          email: 'viewer@example.com',
          passwordHash,
          firstName: 'Viewer',
          lastName: 'Admin',
          roles: {
            create: { roleId: viewerRole.id },
          },
        },
      });

      console.log('✅ Created 3 demo admin users');

      // ============================================
      // 5. Demo Miniapp Users
      // ============================================
      console.log('Creating demo miniapp users...');

      await prisma.user.upsert({
        where: { username: 'user' },
        update: {},
        create: {
          username: 'user',
          email: 'user@example.com',
          passwordHash,
          nickname: '测试用户',
          phone: '13800138000',
          // 周期锚点：注册日起 12 个月（成长值迁移要求必填；结算扫描按此对齐）
          currentCycleEndAt: new Date(Date.now() + 365 * 24 * 3600 * 1000),
        },
      });

      await prisma.user.upsert({
        where: { username: 'user2' },
        update: {},
        create: {
          username: 'user2',
          email: 'user2@example.com',
          passwordHash,
          nickname: '测试用户2',
          currentCycleEndAt: new Date(Date.now() + 365 * 24 * 3600 * 1000),
        },
      });

      console.log('✅ Created 2 demo miniapp users');

      // ============================================
      // 6. Demo MarketingStrategy（F13 出厂演示策略；update: {} 不覆盖运营已改值）
      // 说明：引擎总开关 MARKETING_ENGINE_ENABLED 缺省关闭，策略存在但零行为；
      // SUGGEST_COUPON 型策略依赖 ACTIVE 兑换卡模板（seed 无模板数据），由运营在
      // 管理端建好模板后配置（新好友破冰建议：频控 perUserCount=1/365d 防 friend_added 日桶重触发）。
      // ============================================
      console.log('Seeding demo marketing strategy...');
      await prisma.marketingStrategy.upsert({
        where: { id: 'seed-strategy-register-welcome' },
        update: {},
        create: {
          id: 'seed-strategy-register-welcome',
          name: '新人注册送积分',
          description: '小程序新用户注册（邮箱/微信首登）自动送 100 积分，静默入账无触达',
          triggerEventType: 'identity.user_registered',
          subjectType: 'USER',
          decisionMode: 'RULE',
          action: 'GRANT_POINTS',
          grantPointsAmount: 100,
          ruleParams: { mode: 'ALWAYS' },
          frequencyCap: { perUserCount: 1, perUserWindowDays: 365 },
          status: 'ENABLED',
        },
      });
      console.log('✅ Seeded demo marketing strategy (新人注册送积分)');

      // ============================================
      // 推荐裂变出厂策略（A-P5）：奖励金额/频控全部策略配置驱动，运营可在管理端调整。
      // 对齐演示口径（mall-demo 推荐有礼屏）：B 新人礼 300、A 首单奖 500、每月最多 10 位好友。
      // 发奖仍受 MARKETING_ENGINE_ENABLED 总开关门控（缺省关闭零行为）。
      // ============================================
      console.log('Seeding referral strategies...');
      await prisma.marketingStrategy.upsert({
        where: { id: 'seed-strategy-referral-newuser' },
        update: {},
        create: {
          id: 'seed-strategy-referral-newuser',
          name: '推荐新人礼（被推荐人）',
          description: '好友通过分享进入并完成注册归因，立即自动到账 300 积分（静默入账无触达）',
          triggerEventType: 'referral.friend_bound',
          subjectType: 'USER',
          decisionMode: 'RULE',
          action: 'GRANT_POINTS',
          grantPointsAmount: 300,
          ruleParams: { mode: 'ALWAYS' },
          frequencyCap: { perUserCount: 1, perUserWindowDays: 3650 },
          status: 'ENABLED',
        },
      });
      await prisma.marketingStrategy.upsert({
        where: { id: 'seed-strategy-referral-first-order' },
        update: {},
        create: {
          id: 'seed-strategy-referral-first-order',
          name: '推荐首单奖（推荐人）',
          description:
            '好友通过分享进入并完成首单后，推荐人自动到账 500 积分；每月最多 10 位好友计入奖励',
          triggerEventType: 'referral.first_order_completed',
          subjectType: 'USER',
          decisionMode: 'RULE',
          action: 'GRANT_POINTS',
          grantPointsAmount: 500,
          ruleParams: { mode: 'ALWAYS' },
          frequencyCap: { perUserCount: 10, perUserWindowDays: 30 },
          status: 'ENABLED',
        },
      });
      console.log('✅ Seeded referral strategies (推荐新人礼 / 推荐首单奖)');

      console.log('');
      console.log('管理端测试账号 (password: password123):');
      console.log('  - superadmin@example.com (超级管理员)');
      console.log('  - admin@example.com (管理员)');
      console.log('  - viewer@example.com (访客)');
      console.log('');
      console.log('小程序测试账号 (password: password123):');
      console.log('  - user@example.com');
      console.log('  - user2@example.com');
    }
  }

  console.log('');
  console.log('🎉 Seed completed!');
}

main()
  .catch((e) => {
    console.error('❌ Seed failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

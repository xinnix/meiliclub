import { OUTBOX_EVENT_TYPES } from './itemcode/open-mall-contract.js';

/**
 * 入站事件 mono 真实载荷样本（M3-P0 契约修复 + M3-R 顾客类 + D5-A 员工积分）：
 * 按 luolifen-mono emit 代码逐字段构造（transfer.ts×5 / return.ts / warning.ts /
 * near_confirm.ts / account.claimBuyPointsInTx / performance.recordForGuideLocked /
 * schedule/performance_window / base_sys_user 停用 / account.emitStaffPointsChanged），
 * 形状与 mono server/src/modules/mall/open_mall_contract.ts OUTBOX_PAYLOAD_CONTRACT
 * 同步维护（D5-A 镜像源：mono server/test/fixtures/staff-points-payloads.json）。
 *
 * P0 教训固化：商城 spec 曾用 `{transferNo:'TR001'}` 假载荷、mono 只测自己埋点，
 * 两端各自 mock 导致 id 数值撞 z.string() 声明键、8/8 全死信——夹具必须用真实形状。
 * id 键按契约主形态写 string（mono String() 化）；数值形态由收件箱 normalize 兜底。
 */
export const ITEMCODE_EVENT_PAYLOAD_EXAMPLES: Record<string, Record<string, unknown>> = {
  [OUTBOX_EVENT_TYPES.TRANSFER_DISPATCHED]: {
    brandId: 1,
    transferId: '101',
    transferNo: 'TR20261208001',
    fromDealerId: 1,
    fromDealerName: '罗丽芬华东总部',
    toDealerId: 88,
    toDealerName: '罗丽芬滨江银泰店',
    dealerExternalId: 88,
    dealerPath: [88],
    productCount: 3,
    boxCount: 1,
    senderName: '仓管小张',
  },
  [OUTBOX_EVENT_TYPES.TRANSFER_CONFIRMED]: {
    brandId: 1,
    transferId: '101',
    transferNo: 'TR20261208001',
    toDealerId: 88,
    toDealerName: '罗丽芬滨江银泰店',
    dealerExternalId: 88,
    dealerPath: [88],
    receiptMode: 'scan',
    receiverName: '店长小李',
  },
  [OUTBOX_EVENT_TYPES.TRANSFER_NEAR_AUTO_CONFIRM]: {
    brandId: 1,
    transferId: '102',
    transferNo: 'TR20261208002',
    toDealerId: 88,
    toDealerName: '罗丽芬滨江银泰店',
    dealerExternalId: 88,
    dealerPath: [88],
    expectedConfirmDays: 7,
    startTime: '2026-12-01T10:00:00.000Z',
  },
  [OUTBOX_EVENT_TYPES.TRANSFER_REVOKED]: {
    brandId: 1,
    transferId: '103',
    transferNo: 'TR20261208003',
    fromDealerId: 1,
    toDealerId: 88,
    dealerExternalId: 88,
    dealerPath: [88],
    revokeName: '仓管小张',
  },
  [OUTBOX_EVENT_TYPES.TRANSFER_EXCEPTION_REPORTED]: {
    brandId: 1,
    transferId: '104',
    transferNo: 'TR20261208004',
    toDealerId: 88,
    toDealerName: '罗丽芬滨江银泰店',
    dealerExternalId: 88,
    dealerPath: [88],
    reporterName: '店长小李',
    description: '少收 2 件，多收 1 件',
    underScannedCount: 2,
    extraCodesCount: 1,
  },
  [OUTBOX_EVENT_TYPES.TRANSFER_EXCEPTION_RESOLVED]: {
    brandId: 1,
    transferId: '104',
    transferNo: 'TR20261208004',
    toDealerId: 88,
    toDealerName: '罗丽芬滨江银泰店',
    dealerExternalId: 88,
    dealerPath: [88],
    resolverName: '店长小李',
    resolvedAll: true,
    resolvedCount: 3,
  },
  [OUTBOX_EVENT_TYPES.RETURN_REGISTERED]: {
    brandId: 1,
    returnId: '55',
    returnNo: 'RT20261208001',
    codeValue: 'LLF2026000100123456',
    productId: 501,
    productName: '罗丽芬焕颜精华液 30ml',
    soldDealerId: 88,
    soldDealerName: '罗丽芬滨江银泰店',
    dealerExternalId: 88,
    dealerPath: [88],
    qualityIssue: true,
    operatorName: '店长小李',
  },
  [OUTBOX_EVENT_TYPES.STOCK_WARNING_CREATED]: {
    brandId: 1,
    warningId: '1813',
    dealerExternalId: 25,
    dealerPath: [25],
    dealerName: '罗丽芬华东总部',
    warningType: 'STOCK_LOW',
    warningKind: 'LOW',
    productName: '罗丽芬焕颜精华液 30ml',
    detail: '产品罗丽芬焕颜精华液 30ml当前库存2，低于门店预警值5',
    level: 3,
  },
  // ─── M3-R 顾客类事件（按 mono 埋点代码逐字段构造；契约键表 CUSTOMER_EVENT_PAYLOAD_CONTRACT）───
  [OUTBOX_EVENT_TYPES.CUSTOMER_POINTS_CLAIMED]: {
    brandId: 1,
    phone: '13800000000',
    isFirst: false,
    productId: 501,
    productName: '罗丽芬焕颜精华液 30ml',
    dealerExternalId: 88,
    dealerPath: [88],
  },
  [OUTBOX_EVENT_TYPES.CUSTOMER_POINTS_CLAIMED_FIRST]: {
    brandId: 1,
    phone: '13800000000',
    isFirst: true,
    productId: 501,
    productName: '罗丽芬焕颜精华液 30ml',
    dealerExternalId: 88,
    dealerPath: [88],
  },
  [OUTBOX_EVENT_TYPES.PERFORMANCE_REGISTERED]: {
    brandId: 1,
    guidePhone: '13900000001',
    guideExtId: 21,
    productId: 501,
    productName: '罗丽芬焕颜精华液 30ml',
    dealerExternalId: 88,
    dealerPath: [88],
  },
  [OUTBOX_EVENT_TYPES.PERFORMANCE_WINDOW_EXPIRING]: {
    brandId: 1,
    guidePhone: '13900000001',
    guideExtId: 21,
    productId: 501,
    productName: '罗丽芬焕颜精华液 30ml',
    dealerExternalId: 88,
    dealerPath: [88],
    expiryDate: '2026-12-10',
    // M4-C：码值进任务 payload，staffapp 任务详情跳业绩登记页预填（mono emit 同步加键）
    codeValue: '8863081512345678',
  },
  [OUTBOX_EVENT_TYPES.STAFF_DEACTIVATED]: {
    brandId: 1,
    // 可选：纯 admin/expert（无 staff_staff）的离职事件不带 staffExtId，仅带下方身份键
    staffExtId: 301,
    phone: '13700000001',
    // 2026-12-31 可选扩展键（旧载荷仅 brandId/staffExtId/phone 仍合法；无 staffExtId 时
    // personExtId / expertExtIds 非空 / wecomUserids 非空 至少一项）
    personExtId: 501,
    expertExtIds: [301],
    wecomUserids: ['wx_emp_301'],
  },
  // ─── D5-A 员工积分（逐字段镜像 mono server/test/fixtures/staff-points-payloads.json
  //      ACTIVATE 形状；RETURN 变体 amount 为负、sourceType/sourceId 相应取值）───
  [OUTBOX_EVENT_TYPES.STAFF_POINTS_CHANGED]: {
    brandId: 1,
    identityType: 'expert',
    identityExtId: 301,
    credentialId: '555',
    amount: 20,
    sourceType: 'ACTIVATE',
    sourceId: '555',
    dealerExternalId: 88,
    dealerPath: [88],
  },
  // ─── 组织人员主数据投影（P1；mono 复用 open_notify_outbox 投递）───
  [OUTBOX_EVENT_TYPES.ORG_PROJECTION]: {
    revision: '20261231-001',
    generatedAt: '2026-12-31T03:30:00.000Z',
    full: false,
    members: [
      {
        personExtId: 501,
        name: '王小丽',
        phone: '13800000001',
        wecomUserid: 'wangxl',
        title: '资深美容师',
        roles: ['expert'],
        status: 1,
        expertExtIds: [301],
        guideExtIds: [],
        staffExtIds: [12],
        baseUserIds: [8801],
        storeExternalIds: [88],
        dealerExternalIds: [88],
        wecomDeptIds: ['2'],
      },
    ],
  },
};

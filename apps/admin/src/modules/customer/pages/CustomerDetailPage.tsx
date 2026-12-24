import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  App as AntApp,
  Avatar,
  Button,
  Card,
  Col,
  Descriptions,
  Empty,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Row,
  Select,
  Space,
  Table,
  Tag,
  Timeline,
  Tooltip,
  Typography,
} from 'antd';
import type { ColumnType } from 'antd/es/table';
import {
  CommentOutlined,
  CrownOutlined,
  EditOutlined,
  ExperimentOutlined,
  FileTextOutlined,
  GiftOutlined,
  LockFilled,
  PlusOutlined,
  ReloadOutlined,
  ShoppingOutlined,
  SwapOutlined,
  TagsOutlined,
  UnlockOutlined,
  UserOutlined,
  UserSwitchOutlined,
} from '@ant-design/icons';
import { StandardDetailPage, type StandardDetailMetric } from '../../../shared/components';
import { PermissionGuard } from '../../../shared/components/PermissionGuard';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import { ADMIN_BRAND_COLORS } from '../../../shared/theme/adminTheme';
import { MergeStatusTag } from '../components/MergeStatusTag';
import {
  IntentLevelTag,
  KfServiceStateTag,
  SessionStateTag,
} from '../../kf/components/SessionStateTag';
import { SkinReportDetailDrawer } from '../../skin/components/SkinReportDetailDrawer';
import type { LooseValue } from '../../../types/api';

// ─── 类型定义 ────────────────────────────────────────────────────

interface ContactTagItem {
  name: string;
  source: string;
}

interface SkinReportBrief {
  id: string;
  source: string;
  skinType: string;
  concerns: unknown;
  summary: string;
  reportedAt: string;
}

interface CustomerSkinReportRow extends SkinReportBrief {
  overallScore: number | null;
  recommendCount: number;
  recommendServiceCount: number;
  recommendGoodsCount: number;
  hasClaimedCouponAfter: boolean;
  hasOrderedAfter: boolean;
}

interface CustomerDetail {
  id: string;
  contactId: string | null;
  userId: string | null;
  mergeStatus: 'MERGED' | 'CONTACT_ONLY' | 'USER_ONLY';
  nickname: string | null;
  avatarUrl: string | null;
  phone: string | null;
  gender: number;
  status: string;
  intentLevel: string | null;
  openId: string | null;
  unionId: string | null;
  externalUserId: string | null;
  userOpenid: string | null;
  userUnionid: string | null;
  username: string | null;
  email: string | null;
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  paidAmountFen: number | null;
  totalPaidFen: number | null;
  pointsBalance: number | null;
  cycleGrowthValue: number | null;
  lifetimeGrowthValue: number | null;
  currentCycleEndAt: string | null;
  level: { id: string; name: string; icon?: string | null } | null;
  ownerEmployeeId: string | null;
  ownerName: string | null;
  ownerWecomUserid: string | null;
  hasAdvisor: boolean;
  advisorStaffId: string | null;
  advisorStaffName: string | null;
  advisorStaffPhone: string | null;
  advisorEmployeeId: string | null;
  advisorEmployeeName: string | null;
  advisorStoreId: string | null;
  advisorStoreName: string | null;
  advisorWecomPaired: boolean | null;
  activeBinding: {
    id: string;
    source: string;
    createdAt: string;
    storeId: string | null;
    storeName: string | null;
    storeStaffId: string | null;
    storeStaffName: string | null;
  } | null;
  profileSummary: string | null;
  profilePoints: unknown;
  profileUpdatedAt: string | null;
  tags: unknown;
  metadata: { profileLockedAt?: string } | null;
  firstActiveAt: string | null;
  lastActiveAt: string | null;
  createdAt: string | null;
  counts: {
    orders: number;
    coupons: number;
    memories: number;
    sessions: number;
    skinReports: number;
  };
  recentSkinReports: SkinReportBrief[];
}

interface BindingHistoryRow {
  id: string;
  source: string;
  status: string;
  createdAt: string;
  store?: { id: string; name: string } | null;
  storeStaff?: { id: string; name: string } | null;
}

interface MemoryRow {
  id: string;
  contactId: string | null;
  userId?: string | null;
  type: string;
  subject: string;
  content: string;
  confidence: number;
  status: string;
  sourceType: string;
  sourceExcerpt?: string | null;
  lockedAt?: string | null;
  updatedAt: string;
}

interface OrderRow {
  id: string;
  orderNo: string;
  source: string;
  status: string;
  totalAmountFen: number;
  pointsCost?: number | null;
  createdAt: string;
  product?: { id: string; name: string } | null;
  gift?: { id: string; name: string } | null;
  items?: Array<{ product?: { name: string } | null; quantity: number }>;
}

interface CouponRow {
  id: string;
  token: string;
  status: string;
  issuedVia: string;
  claimStatus?: string | null;
  expireAt: string;
  redeemedAt?: string | null;
  createdAt: string;
  template?: { id: string; name: string; kind?: string } | null;
  order?: { id: string; orderNo: string; status: string } | null;
}

interface PointsLedgerRow {
  id: string;
  delta: number;
  balanceAfter: number;
  reason: string;
  reasonCode: string;
  refOrderId?: string | null;
  createdAt: string;
}

interface SessionRow {
  id: string;
  sessionKey: string;
  openKfId: string;
  state: string;
  intentLevel: string;
  kfServiceState?: number | null;
  sessionRound?: number;
  turnCount: number;
  lastActiveAt: string;
}

// ─── 常量映射 ────────────────────────────────────────────────────

const GENDER_LABELS: Record<number, string> = { 0: '未知', 1: '男', 2: '女' };

const BINDING_SOURCE_LABELS: Record<string, string> = {
  STORE_CLAIM: '领到店券选店',
  WECOM_ADD: '企微活码加好友',
  MIGRATION: '存量迁移',
  ADMIN: '后台代客换绑',
  ITEMCODE_SCAN: '扫码验真领积分',
};

const BINDING_STATUS_META: Record<string, { label: string; color: string }> = {
  ACTIVE: { label: '当前生效', color: 'green' },
  REPLACED: { label: '已换绑', color: 'default' },
  ENDED: { label: '已结束', color: 'red' },
};

const MEMORY_TYPE_META: Record<string, { label: string; color: string }> = {
  PREFERENCE: { label: '偏好', color: 'blue' },
  TABOO: { label: '禁忌', color: 'red' },
  CYCLE: { label: '周期', color: 'cyan' },
  HISTORY: { label: '历史', color: 'default' },
  CONTEXT: { label: '场景', color: 'purple' },
  AUTHORIZATION: { label: '授权', color: 'green' },
};

const MEMORY_STATUS_META: Record<string, { label: string; color: string }> = {
  ACTIVE: { label: '生效中', color: 'success' },
  NEEDS_REVIEW: { label: '待确认', color: 'warning' },
  SUPERSEDED: { label: '已废弃', color: 'default' },
  RETIRED: { label: '已删除', color: 'default' },
};

const ORDER_SOURCE_LABELS: Record<string, string> = {
  MINIAPP: '小程序商城',
  KF_SESSION: '微信客服',
  STORE_COUPON: '到店券核销单',
  COUPON_REDEEM: '兑换卡核销单',
  POINTS_REDEEM: '积分兑换单',
  POS: '门店收银',
};

const ORDER_STATUS_META: Record<string, { label: string; color: string }> = {
  PENDING: { label: '待支付', color: 'default' },
  PAID: { label: '已支付', color: 'processing' },
  SHIPPED: { label: '已发货', color: 'blue' },
  COMPLETED: { label: '已完成', color: 'success' },
  CANCELLED: { label: '已取消', color: 'default' },
  REFUNDING: { label: '退款中', color: 'warning' },
  REFUNDED: { label: '已退款', color: 'error' },
};

const COUPON_STATUS_META: Record<string, { label: string; color: string }> = {
  ISSUED: { label: '待使用', color: 'processing' },
  REDEEMED: { label: '已核销', color: 'success' },
  EXPIRED: { label: '已过期', color: 'default' },
};

const COUPON_VIA_LABELS: Record<string, string> = {
  SIDEBAR: '企微侧边栏发券',
  MARKETING: '营销策略发放',
  STORE_CLAIM: '到店券领取',
  ADMIN_BATCH: '后台定向发放',
  WELCOME: '入群/好友欢迎礼',
};

const POINTS_REASON_META: Record<string, { text: string; color: string }> = {
  REGISTER_WELCOME: { text: '注册欢迎', color: 'blue' },
  ORDER_PAID: { text: '订单奖励', color: 'green' },
  ORDER_REDEEM: { text: '积分兑换', color: 'orange' },
  ORDER_REDEEM_REFUND: { text: '兑换退回', color: 'cyan' },
  ADMIN_ADJUST: { text: '手动调整', color: 'purple' },
  ITEMCODE_CLAIM: { text: '扫码验真积分', color: 'geekblue' },
};

function fmtTime(value?: string | null): string {
  if (!value) return '—';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('zh-CN', { hour12: false });
}

function fmtYuan(fen?: number | null): string {
  if (fen == null) return '—';
  return `¥${(fen / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function parseTags(tags: unknown): ContactTagItem[] {
  return Array.isArray(tags) ? (tags as ContactTagItem[]).filter((t) => Boolean(t?.name)) : [];
}

/**
 * 判断双口径归属是否存在差异，并给出业务人话说明（不暴露技术字段名）
 */
function buildOwnershipDiffHint(detail: CustomerDetail): string | null {
  const hasAdvisor = detail.hasAdvisor && Boolean(detail.advisorStaffName);
  const hasOwner = Boolean(detail.ownerEmployeeId && detail.ownerName);

  if (hasAdvisor && hasOwner) {
    const isSamePerson =
      (detail.advisorEmployeeId && detail.advisorEmployeeId === detail.ownerEmployeeId) ||
      detail.advisorStaffName === detail.ownerName;
    if (!isSamePerson) {
      return `当前客户的专属美容师（已加企微绑定）为「${detail.advisorStaffName}」，而任务派单归属销售为「${detail.ownerName}」。两者业务口径相互独立：专属美容师反映客户在企微端真实建立服务关系的门店顾问（决定到店服务与分账归因），归属销售仅决定后台员工跟进任务的自动派单对象，可按需在下方分别调整。`;
    }
    return null;
  }

  if (hasAdvisor && !hasOwner) {
    return `当前客户已添加门店专属美容师「${detail.advisorStaffName}」为企微好友，但尚未指定任务派单归属销售（目前为「无主」状态，跟进任务将对团队可见）。如需指定固定跟进人，可点击右侧「调整归属销售」。`;
  }

  if (!hasAdvisor && hasOwner) {
    return `当前客户已指定任务派单归属销售「${detail.ownerName}」，但尚未通过企微活码添加门店专属美容师。待客户扫码加门店美容师好友后，专属美容师槽位会自动写入。`;
  }

  return null;
}

// ─── 主组件 ──────────────────────────────────────────────────────

export function CustomerDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { message } = AntApp.useApp();
  const qc = useQueryClient();
  const trpc = useMemo(() => getTrpcClient() as LooseValue, []);

  // 主详情查询
  const detailQuery = useQuery<CustomerDetail>({
    queryKey: ['customer', 'detail', id],
    queryFn: () => trpc.customer.getOne.query({ id }),
    enabled: Boolean(id),
  });

  const detail = detailQuery.data;
  const contactId = detail?.contactId ?? null;
  const userId = detail?.userId ?? null;

  const refreshAll = () => {
    void qc.invalidateQueries({ queryKey: ['customer', 'detail', id] });
    void qc.invalidateQueries({ queryKey: ['customer-360', id] });
  };

  // —— 概览：绑定历史 ——
  const bindingHistoryQuery = useQuery<BindingHistoryRow[]>({
    queryKey: ['customer-360', id, 'bindingHistory', userId],
    queryFn: () => trpc.channel.binding.history.query({ userId }),
    enabled: Boolean(userId),
  });

  // —— 画像与记忆：记忆列表 ——
  const memoriesQuery = useQuery<{ items: MemoryRow[]; total: number }>({
    queryKey: ['customer-360', id, 'memories', contactId, userId],
    queryFn: () => {
      const orClauses: Record<string, unknown>[] = [];
      if (contactId) orClauses.push({ contactId });
      if (userId) orClauses.push({ userId });
      return trpc.wechatKf.contactMemory.getMany.query({
        page: 1,
        limit: 50,
        where: orClauses.length > 1 ? { OR: orClauses } : orClauses[0],
        orderBy: { updatedAt: 'desc' },
      });
    },
    enabled: Boolean(contactId || userId),
  });

  // —— 订单与卡券 ——
  const ordersQuery = useQuery<{ items: OrderRow[]; total: number }>({
    queryKey: ['customer-360', id, 'orders', contactId, userId],
    queryFn: () => {
      const orClauses: Record<string, unknown>[] = [];
      if (contactId) orClauses.push({ contactId });
      if (userId) orClauses.push({ userId });
      return trpc.order.getMany.query({
        page: 1,
        pageSize: 20,
        where: orClauses.length > 1 ? { OR: orClauses } : orClauses[0],
      });
    },
    enabled: Boolean(contactId || userId),
  });

  const couponsQuery = useQuery<{ items: CouponRow[]; total: number }>({
    queryKey: ['customer-360', id, 'coupons', contactId, userId],
    queryFn: () => {
      const orClauses: Record<string, unknown>[] = [];
      if (contactId) orClauses.push({ contactId });
      if (userId) orClauses.push({ userId }, { claimedUserId: userId });
      return trpc.coupon.issued.getMany.query({
        page: 1,
        pageSize: 20,
        where: orClauses.length > 1 ? { OR: orClauses } : orClauses[0],
      });
    },
    enabled: Boolean(contactId || userId),
  });

  // —— 积分流水 ——
  const pointsLedgerQuery = useQuery<{ items: PointsLedgerRow[]; total: number }>({
    queryKey: ['customer-360', id, 'pointsLedger', userId],
    queryFn: () =>
      trpc.points.ledger.getMany.query({
        page: 1,
        pageSize: 20,
        where: { userId },
      }),
    enabled: Boolean(userId),
  });

  // —— 客服会话 ——
  const sessionsQuery = useQuery<{ items: SessionRow[]; total: number }>({
    queryKey: ['customer-360', id, 'sessions', contactId, userId],
    queryFn: () => {
      const orClauses: Record<string, unknown>[] = [];
      if (contactId) orClauses.push({ contactId });
      if (userId) orClauses.push({ userId });
      return trpc.wechatKf.session.getMany.query({
        page: 1,
        limit: 20,
        where: orClauses.length > 1 ? { OR: orClauses } : orClauses[0],
      });
    },
    enabled: Boolean(contactId || userId),
  });

  // —— 测肤记录（完整历史，调用 skin.report.list({ userId })） ——
  const [skinReportPage, setSkinReportPage] = useState(1);
  const [activeSkinReportId, setActiveSkinReportId] = useState<string | null>(null);
  const skinReportsQuery = useQuery<{
    items: CustomerSkinReportRow[];
    total: number;
  }>({
    queryKey: ['customer-360', id, 'skinReports', userId, skinReportPage],
    queryFn: () =>
      trpc.skin.report.list.query({
        userId: userId!,
        page: skinReportPage,
        pageSize: 10,
      }),
    enabled: Boolean(userId),
  });

  // ─── 交互弹窗状态 ────────────────────────────────────────────

  // 1) 调整归属销售 Modal
  const [ownerModalOpen, setOwnerModalOpen] = useState(false);
  const [ownerEmployeeId, setOwnerEmployeeId] = useState<string | undefined>(undefined);
  const [ownerSaving, setOwnerSaving] = useState(false);
  const employeesQuery = useQuery<{ items: Array<{ id: string; name: string }> }>({
    queryKey: ['customer-360', 'employees'],
    queryFn: () => trpc.employee.getMany.query({ page: 1, limit: 100 }),
    enabled: ownerModalOpen,
  });

  // 2) 代客换绑门店 Modal
  const [rebindModalOpen, setRebindModalOpen] = useState(false);
  const [rebindStoreId, setRebindStoreId] = useState<string | undefined>(undefined);
  const [rebindSaving, setRebindSaving] = useState(false);
  const storesQuery = useQuery<{ items: Array<{ id: string; name: string }> }>({
    queryKey: ['customer-360', 'stores'],
    queryFn: () =>
      trpc.store.getMany.query({ page: 1, pageSize: 200, where: { status: 'ACTIVE' } }),
    enabled: rebindModalOpen,
  });

  // 3) 手动打标 Modal
  const [tagModalOpen, setTagModalOpen] = useState(false);
  const [newTagNames, setNewTagNames] = useState<string[]>([]);
  const [tagSaving, setTagSaving] = useState(false);
  const tagDefsQuery = useQuery<{ items: Array<{ name: string }> }>({
    queryKey: ['customer-360', 'tagDefs'],
    queryFn: () =>
      trpc.tagDef.getMany.query({
        pageSize: 200,
        filter: [{ field: 'status', operator: 'eq', value: 'ACTIVE' }],
      }),
    enabled: tagModalOpen,
  });

  // 4) 画像编辑
  const [profileEditing, setProfileEditing] = useState(false);
  const [profileDraft, setProfileDraft] = useState('');
  const [profileSaving, setProfileSaving] = useState(false);

  // 5) 记忆新建/编辑 Modal
  const [memoryModalOpen, setMemoryModalOpen] = useState(false);
  const [editingMemory, setEditingMemory] = useState<MemoryRow | null>(null);
  const [memorySaving, setMemorySaving] = useState(false);
  const [memoryForm] = Form.useForm();

  // 6) 手动调分 Modal
  const [adjustModalOpen, setAdjustModalOpen] = useState(false);
  const [adjustSaving, setAdjustSaving] = useState(false);
  const [adjustForm] = Form.useForm<{ delta: number; reason: string }>();

  // ─── 动作处理器 ──────────────────────────────────────────────

  const handleSaveOwner = async () => {
    if (!contactId) return;
    setOwnerSaving(true);
    try {
      await trpc.wechatKf.contact.update.mutate({
        id: contactId,
        data: { ownerEmployeeId: ownerEmployeeId ?? null },
      });
      message.success('归属销售已更新');
      setOwnerModalOpen(false);
      refreshAll();
    } catch (e) {
      message.error((e as Error)?.message || '更新归属销售失败');
    } finally {
      setOwnerSaving(false);
    }
  };

  const handleRebindStore = async () => {
    if (!userId || !rebindStoreId) {
      message.warning('请选择目标门店');
      return;
    }
    setRebindSaving(true);
    try {
      await trpc.channel.binding.rebind.mutate({ userId, storeId: rebindStoreId });
      message.success('代客换绑门店成功');
      setRebindModalOpen(false);
      refreshAll();
    } catch (e) {
      message.error((e as Error)?.message || '代客换绑失败');
    } finally {
      setRebindSaving(false);
    }
  };

  const handleAddTags = async () => {
    if (!contactId || newTagNames.length === 0) {
      message.warning('请至少选择或输入一个标签');
      return;
    }
    setTagSaving(true);
    try {
      const res = await trpc.contactTag.addTags.mutate({ contactId, names: newTagNames });
      message.success(`已添加 ${res?.added ?? newTagNames.length} 个标签`);
      setTagModalOpen(false);
      setNewTagNames([]);
      refreshAll();
    } catch (e) {
      message.error((e as Error)?.message || '添加标签失败');
    } finally {
      setTagSaving(false);
    }
  };

  const handleRemoveTag = async (name: string) => {
    if (!contactId) return;
    try {
      await trpc.contactTag.removeTag.mutate({ contactId, name });
      message.success(`已移除标签「${name}」`);
      refreshAll();
    } catch (e) {
      message.error((e as Error)?.message || '移除标签失败');
    }
  };

  const handleUpdateProfile = async (opts: {
    profileSummary?: string;
    lock?: boolean;
    regenerate?: boolean;
  }) => {
    if (!contactId) return;
    setProfileSaving(true);
    try {
      await trpc.wechatKf.contact.updateProfile.mutate({ contactId, ...opts });
      if (opts.regenerate) {
        message.success('已提交后台重新生成画像，请稍后刷新查看');
      } else if (opts.lock === true) {
        message.success('画像已保存并锁定（自动更新将跳过）');
        setProfileEditing(false);
      } else if (opts.lock === false) {
        message.success('已解锁画像，恢复自动更新');
      } else {
        message.success('画像已保存');
        setProfileEditing(false);
      }
      refreshAll();
    } catch (e) {
      message.error((e as Error)?.message || '更新画像失败');
    } finally {
      setProfileSaving(false);
    }
  };

  const openMemoryModal = (record: MemoryRow | null) => {
    setEditingMemory(record);
    memoryForm.resetFields();
    memoryForm.setFieldsValue(
      record
        ? { type: record.type, subject: record.subject, content: record.content }
        : { type: 'PREFERENCE', subject: '', content: '' },
    );
    setMemoryModalOpen(true);
  };

  const handleSaveMemory = async () => {
    if (!contactId) return;
    try {
      const values = await memoryForm.validateFields();
      setMemorySaving(true);
      await trpc.wechatKf.contactMemory.save.mutate({
        contactId: editingMemory?.contactId ?? contactId,
        id: editingMemory?.id,
        type: values.type,
        subject: values.subject,
        content: values.content,
      });
      message.success(editingMemory ? '记忆已更新（已自动锁定）' : '记忆已新增（已自动锁定）');
      setMemoryModalOpen(false);
      refreshAll();
    } catch (e) {
      if ((e as { errorFields?: unknown })?.errorFields) return;
      message.error((e as Error)?.message || '保存记忆失败');
    } finally {
      setMemorySaving(false);
    }
  };

  const handleConfirmMemory = async (memoryId: string) => {
    try {
      await trpc.wechatKf.contactMemory.confirm.mutate({ id: memoryId });
      message.success('已确认生效');
      refreshAll();
    } catch (e) {
      message.error((e as Error)?.message || '确认失败');
    }
  };

  const handleToggleMemoryLock = async (row: MemoryRow) => {
    try {
      const nextLock = !row.lockedAt;
      await trpc.wechatKf.contactMemory.setLock.mutate({ id: row.id, lock: nextLock });
      message.success(nextLock ? '已锁定，AI 自动提取不会覆盖' : '已解锁');
      refreshAll();
    } catch (e) {
      message.error((e as Error)?.message || '操作失败');
    }
  };

  const handleRemoveMemory = async (memoryId: string) => {
    try {
      await trpc.wechatKf.contactMemory.remove.mutate({ id: memoryId });
      message.success('已移除记忆');
      refreshAll();
    } catch (e) {
      message.error((e as Error)?.message || '移除失败');
    }
  };

  const handleAdjustPoints = async () => {
    if (!userId) return;
    try {
      const values = await adjustForm.validateFields();
      setAdjustSaving(true);
      await trpc.points.adjustPoints.mutate({
        data: { userId, delta: values.delta, reason: values.reason.trim() },
      });
      message.success(`积分已调整（${values.delta > 0 ? `+${values.delta}` : values.delta}）`);
      setAdjustModalOpen(false);
      adjustForm.resetFields();
      refreshAll();
    } catch (e) {
      if ((e as { errorFields?: unknown })?.errorFields) return;
      message.error((e as Error)?.message || '调分失败');
    } finally {
      setAdjustSaving(false);
    }
  };

  // ─── 派生视图数据 ────────────────────────────────────────────

  const displayName =
    detail?.nickname ||
    detail?.username ||
    detail?.userId?.slice(-8) ||
    detail?.contactId?.slice(-8) ||
    '客户详情';

  const totalPaidFen = detail ? (detail.totalPaidFen ?? detail.paidAmountFen) : null;
  const profileLocked = Boolean(detail?.metadata?.profileLockedAt);
  const tags = detail ? parseTags(detail.tags) : [];
  const ownershipDiffHint = detail ? buildOwnershipDiffHint(detail) : null;

  const metrics: StandardDetailMetric[] = detail
    ? [
        {
          key: 'totalPaid',
          label: '累计消费',
          value: fmtYuan(totalPaidFen),
          valueColor: ADMIN_BRAND_COLORS.primary,
        },
        {
          key: 'points',
          label: '可用积分',
          value: detail.pointsBalance != null ? detail.pointsBalance.toLocaleString('zh-CN') : '—',
          suffix: detail.pointsBalance != null ? '分' : undefined,
        },
        {
          key: 'level',
          label: '会员等级',
          value: detail.level?.name ?? (detail.userId ? '普通会员' : '未开通小程序'),
          hint:
            detail.cycleGrowthValue != null ? `本期成长值 ${detail.cycleGrowthValue}` : undefined,
        },
        {
          key: 'orders',
          label: '订单 / 卡券',
          value: `${detail.counts.orders} / ${detail.counts.coupons}`,
          suffix: '笔',
        },
        {
          key: 'sessions',
          label: '客服会话',
          value: detail.counts.sessions,
          suffix: '次',
          hint: detail.lastActiveAt ? `最近活跃 ${fmtTime(detail.lastActiveAt)}` : undefined,
        },
      ]
    : [];

  // ─── 表格列定义 ──────────────────────────────────────────────

  const memoryColumns: ColumnType<MemoryRow>[] = [
    {
      title: '类型',
      dataIndex: 'type',
      width: 86,
      render: (v: string) => {
        const meta = MEMORY_TYPE_META[v] ?? { label: v, color: 'default' };
        return <Tag color={meta.color}>{meta.label}</Tag>;
      },
    },
    { title: '主题', dataIndex: 'subject', width: 150, ellipsis: true },
    {
      title: '记忆结论',
      dataIndex: 'content',
      render: (content: string, row) => (
        <div>
          <div>{content}</div>
          {row.sourceExcerpt && (
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              摘录：{row.sourceExcerpt}
            </Typography.Text>
          )}
        </div>
      ),
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 110,
      render: (v: string, row) => {
        const meta = MEMORY_STATUS_META[v] ?? { label: v, color: 'default' };
        return (
          <Space size={4}>
            <Tag color={meta.color}>{meta.label}</Tag>
            {row.lockedAt && (
              <Tooltip title="已锁定，AI 不会覆盖">
                <LockFilled style={{ color: ADMIN_BRAND_COLORS.primary }} />
              </Tooltip>
            )}
          </Space>
        );
      },
    },
    {
      title: '更新时间',
      dataIndex: 'updatedAt',
      width: 160,
      render: (v: string) => fmtTime(v),
    },
    {
      title: '操作',
      key: 'actions',
      width: 200,
      render: (_, row) => (
        <PermissionGuard permission="kf:write">
          <Space size={4}>
            {row.status === 'NEEDS_REVIEW' && (
              <Button type="link" size="small" onClick={() => void handleConfirmMemory(row.id)}>
                确认
              </Button>
            )}
            <Button type="link" size="small" onClick={() => openMemoryModal(row)}>
              编辑
            </Button>
            <Button
              type="link"
              size="small"
              icon={row.lockedAt ? <UnlockOutlined /> : <LockFilled />}
              onClick={() => void handleToggleMemoryLock(row)}
            >
              {row.lockedAt ? '解锁' : '锁定'}
            </Button>
            <Popconfirm
              title="确认移除这条记忆？"
              onConfirm={() => void handleRemoveMemory(row.id)}
            >
              <Button type="link" size="small" danger>
                移除
              </Button>
            </Popconfirm>
          </Space>
        </PermissionGuard>
      ),
    },
  ];

  const orderColumns: ColumnType<OrderRow>[] = [
    {
      title: '订单号',
      dataIndex: 'orderNo',
      width: 185,
      render: (orderNo: string, row) => <Link to={`/orders/${row.id}`}>{orderNo}</Link>,
    },
    {
      title: '来源',
      dataIndex: 'source',
      width: 120,
      render: (v: string) => <Tag>{ORDER_SOURCE_LABELS[v] ?? v}</Tag>,
    },
    {
      title: '商品 / 礼品',
      key: 'goods',
      ellipsis: true,
      render: (_, row) => {
        if (row.gift?.name) return row.gift.name;
        if (row.product?.name) return row.product.name;
        if (row.items?.length) {
          return row.items.map((it) => `${it.product?.name ?? '商品'}×${it.quantity}`).join('、');
        }
        return '—';
      },
    },
    {
      title: '金额',
      dataIndex: 'totalAmountFen',
      width: 110,
      align: 'right',
      render: (fen: number, row) =>
        row.pointsCost ? `${row.pointsCost} 积分 + ${fmtYuan(fen)}` : fmtYuan(fen),
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 96,
      render: (v: string) => {
        const meta = ORDER_STATUS_META[v] ?? { label: v, color: 'default' };
        return <Tag color={meta.color}>{meta.label}</Tag>;
      },
    },
    {
      title: '下单时间',
      dataIndex: 'createdAt',
      width: 165,
      render: (v: string) => fmtTime(v),
    },
  ];

  const couponColumns: ColumnType<CouponRow>[] = [
    {
      title: '卡券名称',
      key: 'name',
      width: 190,
      render: (_, row) => row.template?.name ?? '—',
    },
    {
      title: '发放通道',
      dataIndex: 'issuedVia',
      width: 130,
      render: (v: string) => COUPON_VIA_LABELS[v] ?? v,
    },
    {
      title: '使用状态',
      dataIndex: 'status',
      width: 96,
      render: (v: string) => {
        const meta = COUPON_STATUS_META[v] ?? { label: v, color: 'default' };
        return <Tag color={meta.color}>{meta.label}</Tag>;
      },
    },
    {
      title: '关联订单',
      key: 'order',
      width: 170,
      render: (_, row) =>
        row.order ? <Link to={`/orders/${row.order.id}`}>{row.order.orderNo}</Link> : '—',
    },
    {
      title: '发放时间',
      dataIndex: 'createdAt',
      width: 160,
      render: (v: string) => fmtTime(v),
    },
    {
      title: '到期时间',
      dataIndex: 'expireAt',
      width: 160,
      render: (v: string) => fmtTime(v),
    },
  ];

  const pointsColumns: ColumnType<PointsLedgerRow>[] = [
    {
      title: '时间',
      dataIndex: 'createdAt',
      width: 170,
      render: (v: string) => fmtTime(v),
    },
    {
      title: '类型',
      dataIndex: 'reasonCode',
      width: 120,
      render: (v: string) => {
        const meta = POINTS_REASON_META[v] ?? { text: v, color: 'default' };
        return <Tag color={meta.color}>{meta.text}</Tag>;
      },
    },
    {
      title: '积分变动',
      dataIndex: 'delta',
      width: 100,
      align: 'right',
      render: (v: number) => (
        <span style={{ color: v >= 0 ? '#52c41a' : '#ff4d4f', fontWeight: 600 }}>
          {v >= 0 ? `+${v}` : v}
        </span>
      ),
    },
    {
      title: '变动后余额',
      dataIndex: 'balanceAfter',
      width: 110,
      align: 'right',
    },
    {
      title: '原因说明',
      dataIndex: 'reason',
      ellipsis: true,
    },
  ];

  const sessionColumns: ColumnType<SessionRow>[] = [
    {
      title: '会话 ID',
      dataIndex: 'id',
      width: 180,
      render: (sid: string) => (
        <Typography.Text copyable style={{ fontFamily: 'monospace', fontSize: 12 }}>
          {sid}
        </Typography.Text>
      ),
    },
    {
      title: '进线次数',
      dataIndex: 'sessionRound',
      width: 90,
      render: (v?: number) => (v ? `第 ${v} 次` : '—'),
    },
    {
      title: '接待状态',
      dataIndex: 'kfServiceState',
      width: 110,
      render: (v?: number | null) => <KfServiceStateTag state={v} />,
    },
    {
      title: '销售阶段',
      dataIndex: 'state',
      width: 110,
      render: (v: string) => <SessionStateTag state={v} />,
    },
    {
      title: '意向度',
      dataIndex: 'intentLevel',
      width: 90,
      render: (v: string) => <IntentLevelTag level={v} />,
    },
    { title: '消息轮数', dataIndex: 'turnCount', width: 90, align: 'right' },
    {
      title: '最后活跃',
      dataIndex: 'lastActiveAt',
      width: 165,
      render: (v: string) => fmtTime(v),
    },
    {
      title: '操作',
      key: 'actions',
      width: 100,
      render: (_, row) => (
        <Button type="link" size="small" onClick={() => navigate(`/kf/sessions/${row.id}`)}>
          进入会话
        </Button>
      ),
    },
  ];

  // 合并当前生效绑定与历史记录，生成时间轴
  const timelineBindings = useMemo(() => {
    const items: BindingHistoryRow[] = [];
    if (detail?.activeBinding) {
      items.push({
        id: detail.activeBinding.id,
        source: detail.activeBinding.source,
        status: 'ACTIVE',
        createdAt: detail.activeBinding.createdAt,
        store: detail.activeBinding.storeId
          ? { id: detail.activeBinding.storeId, name: detail.activeBinding.storeName ?? '未知门店' }
          : null,
        storeStaff: detail.activeBinding.storeStaffId
          ? {
              id: detail.activeBinding.storeStaffId,
              name: detail.activeBinding.storeStaffName ?? '未知美容师',
            }
          : null,
      });
    }
    for (const h of bindingHistoryQuery.data ?? []) {
      if (!items.some((i) => i.id === h.id)) items.push(h);
    }
    return items;
  }, [detail?.activeBinding, bindingHistoryQuery.data]);

  return (
    <>
      <StandardDetailPage
        loading={detailQuery.isLoading}
        notFound={!detailQuery.isLoading && (!detail || detailQuery.isError)}
        notFoundDescription="客户档案不存在或暂无查看权限"
        backPath="/customers"
        backLabel="返回客户列表"
        avatar={
          <Avatar
            size={48}
            src={detail?.avatarUrl || undefined}
            icon={<UserOutlined />}
            style={{ backgroundColor: ADMIN_BRAND_COLORS.primary }}
          />
        }
        title={displayName}
        subtitle={
          detail && (
            <Space size={12} wrap>
              <span>手机号：{detail.phone || '未留号'}</span>
              {detail.advisorStoreName && <span>归属门店：{detail.advisorStoreName}</span>}
              <span>创建时间：{fmtTime(detail.createdAt)}</span>
            </Space>
          )
        }
        status={detail ? <MergeStatusTag status={detail.mergeStatus} /> : undefined}
        tags={
          detail && (
            <>
              {detail.intentLevel && <IntentLevelTag level={detail.intentLevel} />}
              {detail.level?.name && (
                <Tag color="purple" icon={<CrownOutlined />}>
                  {detail.level.name}
                </Tag>
              )}
            </>
          )
        }
        extra={
          detail && (
            <Space wrap>
              <Button icon={<ReloadOutlined />} onClick={refreshAll}>
                刷新
              </Button>
              {contactId && (
                <PermissionGuard permission="contacttag:write">
                  <Button
                    icon={<TagsOutlined />}
                    onClick={() => {
                      setNewTagNames([]);
                      setTagModalOpen(true);
                    }}
                  >
                    打标签
                  </Button>
                  <Button
                    icon={<UserSwitchOutlined />}
                    onClick={() => {
                      setOwnerEmployeeId(detail.ownerEmployeeId ?? undefined);
                      setOwnerModalOpen(true);
                    }}
                  >
                    调整归属
                  </Button>
                </PermissionGuard>
              )}
              {userId && (
                <PermissionGuard permission="channel:update">
                  <Button
                    type="primary"
                    icon={<SwapOutlined />}
                    onClick={() => {
                      setRebindStoreId(detail.advisorStoreId ?? undefined);
                      setRebindModalOpen(true);
                    }}
                  >
                    代客换绑门店
                  </Button>
                </PermissionGuard>
              )}
            </Space>
          )
        }
        metrics={metrics}
        tabs={
          detail
            ? [
                {
                  key: 'overview',
                  label: '概览与归属',
                  icon: <UserOutlined />,
                  children: (
                    <Space direction="vertical" size={16} style={{ width: '100%' }}>
                      {/* 双口径归属卡片 */}
                      <Card
                        size="small"
                        title="双口径服务归属"
                        style={{ borderColor: ADMIN_BRAND_COLORS.borderSecondary }}
                      >
                        {ownershipDiffHint && (
                          <Alert
                            type="info"
                            showIcon
                            style={{ marginBottom: 14 }}
                            message="双口径归属说明"
                            description={ownershipDiffHint}
                          />
                        )}
                        <Row gutter={[16, 16]}>
                          <Col xs={24} md={12}>
                            <Card
                              size="small"
                              title="专属美容师（已加企微绑定）"
                              extra={
                                userId && (
                                  <PermissionGuard permission="channel:update">
                                    <Button
                                      type="link"
                                      size="small"
                                      onClick={() => {
                                        setRebindStoreId(detail.advisorStoreId ?? undefined);
                                        setRebindModalOpen(true);
                                      }}
                                    >
                                      代客换绑
                                    </Button>
                                  </PermissionGuard>
                                )
                              }
                              style={{ background: '#FAF9FD', height: '100%' }}
                            >
                              <Descriptions column={1} size="small">
                                <Descriptions.Item label="专属美容师">
                                  {detail.hasAdvisor && detail.advisorStaffName ? (
                                    <Space size={6}>
                                      <Typography.Text strong>
                                        {detail.advisorStaffName}
                                      </Typography.Text>
                                      {detail.advisorWecomPaired ? (
                                        <Tag color="success">已配对企微</Tag>
                                      ) : (
                                        <Tag color="warning">未配对企微成员</Tag>
                                      )}
                                    </Space>
                                  ) : (
                                    <Typography.Text type="secondary">
                                      暂未添加门店专属美容师
                                    </Typography.Text>
                                  )}
                                </Descriptions.Item>
                                <Descriptions.Item label="绑定门店">
                                  {detail.advisorStoreId && detail.advisorStoreName ? (
                                    <Link to={`/stores/${detail.advisorStoreId}`}>
                                      {detail.advisorStoreName}
                                    </Link>
                                  ) : (
                                    <Typography.Text type="secondary">未绑定门店</Typography.Text>
                                  )}
                                </Descriptions.Item>
                                <Descriptions.Item label="绑定来源">
                                  {detail.activeBinding
                                    ? `${BINDING_SOURCE_LABELS[detail.activeBinding.source] ?? detail.activeBinding.source}（${fmtTime(detail.activeBinding.createdAt)}）`
                                    : '—'}
                                </Descriptions.Item>
                              </Descriptions>
                            </Card>
                          </Col>
                          <Col xs={24} md={12}>
                            <Card
                              size="small"
                              title="归属销售（任务派单）"
                              extra={
                                contactId && (
                                  <PermissionGuard permission="contacttag:write">
                                    <Button
                                      type="link"
                                      size="small"
                                      onClick={() => {
                                        setOwnerEmployeeId(detail.ownerEmployeeId ?? undefined);
                                        setOwnerModalOpen(true);
                                      }}
                                    >
                                      调整归属
                                    </Button>
                                  </PermissionGuard>
                                )
                              }
                              style={{ background: '#FAF9FD', height: '100%' }}
                            >
                              <Descriptions column={1} size="small">
                                <Descriptions.Item label="归属销售">
                                  {detail.ownerName ? (
                                    <Typography.Text strong>{detail.ownerName}</Typography.Text>
                                  ) : (
                                    <Tag>无主（跟进任务团队可见）</Tag>
                                  )}
                                </Descriptions.Item>
                                <Descriptions.Item label="业务用途">
                                  用于员工跟进任务（回访、复购提醒）的自动派单与督办归属
                                </Descriptions.Item>
                                <Descriptions.Item label="企微账号">
                                  {detail.ownerWecomUserid || '—'}
                                </Descriptions.Item>
                              </Descriptions>
                            </Card>
                          </Col>
                        </Row>
                      </Card>

                      {/* 基础信息与 OneID 归并信息 */}
                      <Card size="small" title="基础档案与 OneID 归并">
                        <Descriptions bordered size="small" column={{ xs: 1, md: 2, lg: 3 }}>
                          <Descriptions.Item label="客户昵称">{displayName}</Descriptions.Item>
                          <Descriptions.Item label="手机号">
                            {detail.phone || '—'}
                          </Descriptions.Item>
                          <Descriptions.Item label="性别">
                            {GENDER_LABELS[detail.gender] ?? '未知'}
                          </Descriptions.Item>
                          <Descriptions.Item label="OneID 归并状态">
                            <MergeStatusTag status={detail.mergeStatus} />
                          </Descriptions.Item>
                          <Descriptions.Item label="企微 / 客服档案">
                            {detail.contactId ? (
                              <Typography.Text copyable style={{ fontSize: 12 }}>
                                {detail.contactId}
                              </Typography.Text>
                            ) : (
                              '未建企微档案'
                            )}
                          </Descriptions.Item>
                          <Descriptions.Item label="小程序账号">
                            {detail.userId ? (
                              <Typography.Text copyable style={{ fontSize: 12 }}>
                                {detail.userId}
                              </Typography.Text>
                            ) : (
                              '未登录小程序'
                            )}
                          </Descriptions.Item>
                          <Descriptions.Item label="获客渠道">
                            {[detail.utmSource, detail.utmMedium, detail.utmCampaign]
                              .filter(Boolean)
                              .join(' / ') || '—'}
                          </Descriptions.Item>
                          <Descriptions.Item label="首次活跃">
                            {fmtTime(detail.firstActiveAt)}
                          </Descriptions.Item>
                          <Descriptions.Item label="最近活跃">
                            {fmtTime(detail.lastActiveAt)}
                          </Descriptions.Item>
                          <Descriptions.Item label="客户标签" span={3}>
                            <Space wrap size={4}>
                              {tags.length === 0 ? (
                                <Typography.Text type="secondary">暂无标签</Typography.Text>
                              ) : (
                                tags.map((t) => (
                                  <Tooltip
                                    key={`${t.name}-${t.source}`}
                                    title={`来源：${t.source}`}
                                  >
                                    <Tag
                                      closable={t.source === 'MANUAL' && Boolean(contactId)}
                                      onClose={(e) => {
                                        e.preventDefault();
                                        void handleRemoveTag(t.name);
                                      }}
                                    >
                                      {t.name}
                                    </Tag>
                                  </Tooltip>
                                ))
                              )}
                            </Space>
                          </Descriptions.Item>
                        </Descriptions>
                      </Card>

                      {/* 渠道绑定历史时间轴 */}
                      <Card size="small" title="渠道绑定历史时间轴">
                        {!userId ? (
                          <Empty
                            image={Empty.PRESENTED_IMAGE_SIMPLE}
                            description="该客户尚未开通小程序账号，暂无渠道绑定记录"
                          />
                        ) : bindingHistoryQuery.isLoading ? (
                          <Typography.Text type="secondary">加载绑定历史中…</Typography.Text>
                        ) : timelineBindings.length === 0 ? (
                          <Empty
                            image={Empty.PRESENTED_IMAGE_SIMPLE}
                            description="暂无门店 / 美容师绑定历史"
                          />
                        ) : (
                          <Timeline
                            items={timelineBindings.map((b) => {
                              const statusMeta = BINDING_STATUS_META[b.status] ?? {
                                label: b.status,
                                color: 'default',
                              };
                              return {
                                color: b.status === 'ACTIVE' ? ADMIN_BRAND_COLORS.primary : 'gray',
                                children: (
                                  <div>
                                    <Space wrap size={6}>
                                      <Tag color={statusMeta.color}>{statusMeta.label}</Tag>
                                      <Typography.Text strong>
                                        {b.store ? (
                                          <Link to={`/stores/${b.store.id}`}>{b.store.name}</Link>
                                        ) : (
                                          '未选定门店'
                                        )}
                                      </Typography.Text>
                                      {b.storeStaff && (
                                        <Typography.Text>
                                          · 专属美容师：{b.storeStaff.name}
                                        </Typography.Text>
                                      )}
                                      <Tag>{BINDING_SOURCE_LABELS[b.source] ?? b.source}</Tag>
                                    </Space>
                                    <div style={{ fontSize: 12, color: '#8C8A9A', marginTop: 2 }}>
                                      {fmtTime(b.createdAt)}
                                    </div>
                                  </div>
                                ),
                              };
                            })}
                          />
                        )}
                      </Card>

                      {/* 最近测肤记录（有记录时顺手展示） */}
                      {detail.recentSkinReports.length > 0 && (
                        <Card
                          size="small"
                          title={`最近测肤记录（近 ${detail.recentSkinReports.length} 次）`}
                        >
                          <Table<SkinReportBrief>
                            size="small"
                            rowKey="id"
                            pagination={false}
                            dataSource={detail.recentSkinReports}
                            columns={[
                              {
                                title: '测肤时间',
                                dataIndex: 'reportedAt',
                                width: 165,
                                render: (v: string) => fmtTime(v),
                              },
                              {
                                title: '来源',
                                dataIndex: 'source',
                                width: 100,
                                render: (v: string) => (
                                  <Tag color={v === 'DEVICE' ? 'purple' : 'blue'}>
                                    {v === 'DEVICE' ? '仪器测肤' : '自助测肤'}
                                  </Tag>
                                ),
                              },
                              { title: '肤质', dataIndex: 'skinType', width: 110 },
                              {
                                title: '主要困扰',
                                dataIndex: 'concerns',
                                width: 220,
                                render: (v: unknown) =>
                                  Array.isArray(v) && v.length > 0
                                    ? (v as string[]).map((c) => <Tag key={c}>{c}</Tag>)
                                    : '—',
                              },
                              { title: '评估摘要', dataIndex: 'summary', ellipsis: true },
                              {
                                title: '操作',
                                key: 'ops',
                                width: 95,
                                render: (_: unknown, row: SkinReportBrief) => (
                                  <Button
                                    type="link"
                                    size="small"
                                    onClick={() => setActiveSkinReportId(row.id)}
                                  >
                                    查看报告
                                  </Button>
                                ),
                              },
                            ]}
                          />
                        </Card>
                      )}
                    </Space>
                  ),
                },
                {
                  key: 'profile',
                  label: '画像与记忆',
                  icon: <FileTextOutlined />,
                  count: detail.counts.memories,
                  children: (
                    <Space direction="vertical" size={16} style={{ width: '100%' }}>
                      <Card
                        size="small"
                        title={
                          <Space>
                            <span>AI 客户画像</span>
                            {profileLocked && <Tag color="green">已锁定 · 跳过自动覆盖</Tag>}
                          </Space>
                        }
                        extra={
                          contactId && (
                            <PermissionGuard permission="kf:write">
                              <Space>
                                <Button
                                  size="small"
                                  loading={profileSaving}
                                  onClick={() => void handleUpdateProfile({ regenerate: true })}
                                >
                                  AI 重新生成
                                </Button>
                                {profileLocked && (
                                  <Button
                                    size="small"
                                    loading={profileSaving}
                                    onClick={() => void handleUpdateProfile({ lock: false })}
                                  >
                                    解锁
                                  </Button>
                                )}
                                {!profileEditing ? (
                                  <Button
                                    size="small"
                                    type="primary"
                                    icon={<EditOutlined />}
                                    onClick={() => {
                                      setProfileDraft(detail.profileSummary ?? '');
                                      setProfileEditing(true);
                                    }}
                                  >
                                    编辑画像
                                  </Button>
                                ) : (
                                  <>
                                    <Button size="small" onClick={() => setProfileEditing(false)}>
                                      取消
                                    </Button>
                                    <Button
                                      size="small"
                                      loading={profileSaving}
                                      onClick={() =>
                                        void handleUpdateProfile({
                                          profileSummary: profileDraft,
                                          lock: true,
                                        })
                                      }
                                    >
                                      保存并锁定
                                    </Button>
                                    <Button
                                      size="small"
                                      type="primary"
                                      loading={profileSaving}
                                      onClick={() =>
                                        void handleUpdateProfile({ profileSummary: profileDraft })
                                      }
                                    >
                                      保存
                                    </Button>
                                  </>
                                )}
                              </Space>
                            </PermissionGuard>
                          )
                        }
                      >
                        {!contactId ? (
                          <Empty
                            image={Empty.PRESENTED_IMAGE_SIMPLE}
                            description="纯小程序用户尚未建立企微客服档案，暂无 AI 客户画像"
                          />
                        ) : profileEditing ? (
                          <Input.TextArea
                            rows={6}
                            maxLength={2000}
                            showCount
                            value={profileDraft}
                            onChange={(e) => setProfileDraft(e.target.value)}
                            placeholder="输入客户画像总结（建议保存并锁定，避免被自动生成覆盖）"
                          />
                        ) : detail.profileSummary ? (
                          <div>
                            <Typography.Paragraph
                              style={{ whiteSpace: 'pre-wrap', marginBottom: 8 }}
                            >
                              {detail.profileSummary}
                            </Typography.Paragraph>
                            {detail.profileUpdatedAt && (
                              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                                最近更新：{fmtTime(detail.profileUpdatedAt)}
                              </Typography.Text>
                            )}
                          </div>
                        ) : (
                          <Empty
                            image={Empty.PRESENTED_IMAGE_SIMPLE}
                            description="暂无画像：客户产生客服消息或消费记录后自动生成，也可点击右上角「AI 重新生成」"
                          />
                        )}
                      </Card>

                      <Card
                        size="small"
                        title="结构化客户记忆"
                        extra={
                          contactId && (
                            <PermissionGuard permission="kf:write">
                              <Button
                                size="small"
                                type="primary"
                                icon={<PlusOutlined />}
                                onClick={() => openMemoryModal(null)}
                              >
                                新增记忆
                              </Button>
                            </PermissionGuard>
                          )
                        }
                      >
                        <Table<MemoryRow>
                          size="small"
                          rowKey="id"
                          loading={memoriesQuery.isLoading}
                          dataSource={memoriesQuery.data?.items ?? []}
                          columns={memoryColumns}
                          pagination={{ pageSize: 20, hideOnSinglePage: true }}
                          locale={{ emptyText: <Empty description="暂无结构化客户记忆" /> }}
                        />
                      </Card>
                    </Space>
                  ),
                },
                {
                  key: 'orders',
                  label: '订单与卡券',
                  icon: <ShoppingOutlined />,
                  count: detail.counts.orders + detail.counts.coupons,
                  permission: ['order:read', 'coupon:read'],
                  children: (
                    <Space direction="vertical" size={16} style={{ width: '100%' }}>
                      <Card size="small" title="商城订单 / 到店核销单">
                        <Table<OrderRow>
                          size="small"
                          rowKey="id"
                          loading={ordersQuery.isLoading}
                          dataSource={ordersQuery.data?.items ?? []}
                          columns={orderColumns}
                          pagination={{ pageSize: 20, hideOnSinglePage: true }}
                          locale={{ emptyText: <Empty description="暂无订单记录" /> }}
                        />
                      </Card>

                      <Card size="small" title="已领卡券记录（兑换卡 / 到店券）">
                        <Table<CouponRow>
                          size="small"
                          rowKey="id"
                          loading={couponsQuery.isLoading}
                          dataSource={couponsQuery.data?.items ?? []}
                          columns={couponColumns}
                          pagination={{ pageSize: 20, hideOnSinglePage: true }}
                          locale={{ emptyText: <Empty description="暂无卡券记录" /> }}
                        />
                      </Card>
                    </Space>
                  ),
                },
                {
                  key: 'points',
                  label: '积分与会员',
                  icon: <GiftOutlined />,
                  permission: 'points:read',
                  children: (
                    <Space direction="vertical" size={16} style={{ width: '100%' }}>
                      {!userId ? (
                        <Alert
                          type="info"
                          showIcon
                          message="该客户尚未登录小程序"
                          description="会员等级与积分账户挂在小程序账号下，客户完成小程序登录后自动开通。"
                        />
                      ) : (
                        <>
                          <Card
                            size="small"
                            title="会员等级与积分账户"
                            extra={
                              <PermissionGuard permission="points:adjust">
                                <Button
                                  type="primary"
                                  size="small"
                                  onClick={() => {
                                    adjustForm.resetFields();
                                    setAdjustModalOpen(true);
                                  }}
                                >
                                  手动调分
                                </Button>
                              </PermissionGuard>
                            }
                          >
                            <Descriptions bordered size="small" column={{ xs: 1, md: 2, lg: 4 }}>
                              <Descriptions.Item label="当前等级">
                                <Tag color="purple">{detail.level?.name ?? '普通会员'}</Tag>
                              </Descriptions.Item>
                              <Descriptions.Item label="可用积分余额">
                                <Typography.Text
                                  strong
                                  style={{ color: ADMIN_BRAND_COLORS.primary }}
                                >
                                  {detail.pointsBalance ?? 0} 分
                                </Typography.Text>
                              </Descriptions.Item>
                              <Descriptions.Item label="本期成长值">
                                {detail.cycleGrowthValue ?? 0}
                              </Descriptions.Item>
                              <Descriptions.Item label="终身成长值">
                                {detail.lifetimeGrowthValue ?? 0}
                              </Descriptions.Item>
                            </Descriptions>
                          </Card>

                          <Card size="small" title="积分流水记录">
                            <Table<PointsLedgerRow>
                              size="small"
                              rowKey="id"
                              loading={pointsLedgerQuery.isLoading}
                              dataSource={pointsLedgerQuery.data?.items ?? []}
                              columns={pointsColumns}
                              pagination={{ pageSize: 20, hideOnSinglePage: true }}
                              locale={{ emptyText: <Empty description="暂无积分流水" /> }}
                            />
                          </Card>
                        </>
                      )}
                    </Space>
                  ),
                },
                {
                  key: 'sessions',
                  label: '客服会话',
                  icon: <CommentOutlined />,
                  count: detail.counts.sessions,
                  permission: 'kf:read',
                  children: (
                    <Table<SessionRow>
                      size="small"
                      rowKey="id"
                      loading={sessionsQuery.isLoading}
                      dataSource={sessionsQuery.data?.items ?? []}
                      columns={sessionColumns}
                      pagination={{ pageSize: 20, hideOnSinglePage: true }}
                      locale={{ emptyText: <Empty description="暂无微信客服会话记录" /> }}
                    />
                  ),
                },
                {
                  key: 'skin-reports',
                  label: '测肤记录',
                  icon: <ExperimentOutlined />,
                  count: detail.counts.skinReports,
                  permission: 'contact:read',
                  children: !userId ? (
                    <Alert
                      type="info"
                      showIcon
                      message="该客户尚未登录小程序"
                      description="AI 测肤报告挂在小程序用户账号下，客户完成小程序测肤后将在此呈现完整记录与推荐快照。"
                    />
                  ) : (
                    <Table<CustomerSkinReportRow>
                      size="small"
                      rowKey="id"
                      loading={skinReportsQuery.isLoading}
                      dataSource={skinReportsQuery.data?.items ?? []}
                      locale={{ emptyText: <Empty description="暂无测肤报告记录" /> }}
                      pagination={{
                        current: skinReportPage,
                        pageSize: 10,
                        total: skinReportsQuery.data?.total ?? 0,
                        hideOnSinglePage: true,
                        onChange: setSkinReportPage,
                      }}
                      columns={[
                        {
                          title: '测肤时间',
                          dataIndex: 'reportedAt',
                          width: 160,
                          render: (v: string) => fmtTime(v),
                        },
                        {
                          title: '来源',
                          dataIndex: 'source',
                          width: 100,
                          render: (v: string) => (
                            <Tag color={v === 'DEVICE' ? 'purple' : 'blue'}>
                              {v === 'DEVICE' ? '仪器导入' : '自助测肤'}
                            </Tag>
                          ),
                        },
                        {
                          title: '肤质',
                          dataIndex: 'skinType',
                          width: 100,
                          render: (v: string) => <Tag color="geekblue">{v}</Tag>,
                        },
                        {
                          title: '综合分',
                          dataIndex: 'overallScore',
                          width: 85,
                          render: (v: number | null) =>
                            v != null ? (
                              <Typography.Text strong style={{ color: ADMIN_BRAND_COLORS.primary }}>
                                {v} 分
                              </Typography.Text>
                            ) : (
                              '—'
                            ),
                        },
                        {
                          title: '主要困扰',
                          dataIndex: 'concerns',
                          width: 200,
                          render: (v: unknown) =>
                            Array.isArray(v) && v.length > 0
                              ? (v as string[]).map((c) => <Tag key={c}>{c}</Tag>)
                              : '—',
                        },
                        {
                          title: '推荐方案',
                          key: 'recommend',
                          width: 135,
                          render: (_: unknown, row) =>
                            row.recommendCount > 0
                              ? `服务 ${row.recommendServiceCount} · 商品 ${row.recommendGoodsCount}`
                              : '无推荐',
                        },
                        {
                          title: '后续转化',
                          key: 'conversion',
                          width: 140,
                          render: (_: unknown, row) =>
                            row.hasClaimedCouponAfter || row.hasOrderedAfter ? (
                              <Space size={4}>
                                {row.hasClaimedCouponAfter && <Tag color="green">已领券</Tag>}
                                {row.hasOrderedAfter && <Tag color="gold">已下单</Tag>}
                              </Space>
                            ) : (
                              '—'
                            ),
                        },
                        {
                          title: '操作',
                          key: 'ops',
                          width: 95,
                          render: (_: unknown, row) => (
                            <Button
                              type="link"
                              size="small"
                              onClick={() => setActiveSkinReportId(row.id)}
                            >
                              查看报告
                            </Button>
                          ),
                        },
                      ]}
                    />
                  ),
                },
              ]
            : undefined
        }
      />

      {/* 调整归属销售 Modal（轻量单字段） */}
      <Modal
        title={`调整归属销售 · ${displayName}`}
        open={ownerModalOpen}
        confirmLoading={ownerSaving}
        onOk={() => void handleSaveOwner()}
        onCancel={() => setOwnerModalOpen(false)}
        destroyOnClose
      >
        <Typography.Paragraph type="secondary" style={{ fontSize: 13 }}>
          归属销售用于员工跟进任务自动派单，不影响企微已绑定的专属美容师。清空则设为「无主」。
        </Typography.Paragraph>
        <Select
          style={{ width: '100%' }}
          allowClear
          showSearch
          optionFilterProp="label"
          placeholder="选择归属销售（清空 = 无主）"
          value={ownerEmployeeId}
          onChange={setOwnerEmployeeId}
          options={(employeesQuery.data?.items ?? []).map((e) => ({
            label: e.name,
            value: e.id,
          }))}
        />
      </Modal>

      {/* 代客换绑门店 Modal（轻量单字段） */}
      <Modal
        title={`代客换绑门店 · ${displayName}`}
        open={rebindModalOpen}
        confirmLoading={rebindSaving}
        onOk={() => void handleRebindStore()}
        onCancel={() => setRebindModalOpen(false)}
        destroyOnClose
      >
        <Typography.Paragraph type="secondary" style={{ fontSize: 13 }}>
          代客换绑将计入该顾客 12 个月限次额度，并记录「后台代客换绑」审计时间轴。
        </Typography.Paragraph>
        <Select
          style={{ width: '100%' }}
          showSearch
          optionFilterProp="label"
          placeholder="选择新归属门店"
          value={rebindStoreId}
          onChange={setRebindStoreId}
          options={(storesQuery.data?.items ?? []).map((s) => ({
            label: s.name,
            value: s.id,
          }))}
        />
      </Modal>

      {/* 手动打标签 Modal（轻量） */}
      <Modal
        title={`打标签 · ${displayName}`}
        open={tagModalOpen}
        confirmLoading={tagSaving}
        onOk={() => void handleAddTags()}
        onCancel={() => setTagModalOpen(false)}
        destroyOnClose
      >
        <Select
          mode="tags"
          style={{ width: '100%' }}
          placeholder="从词表选择或输入新标签（新标签自动收录）"
          value={newTagNames}
          onChange={setNewTagNames}
          options={(tagDefsQuery.data?.items ?? []).map((t) => ({
            label: t.name,
            value: t.name,
          }))}
          tokenSeparators={[',']}
        />
      </Modal>

      {/* 记忆新建/编辑 Modal（3 字段轻量表单） */}
      <Modal
        title={editingMemory ? '编辑客户记忆' : '新增客户记忆'}
        open={memoryModalOpen}
        confirmLoading={memorySaving}
        onOk={() => void handleSaveMemory()}
        onCancel={() => setMemoryModalOpen(false)}
        destroyOnClose
      >
        <Form form={memoryForm} layout="vertical" preserve={false}>
          <Form.Item
            name="type"
            label="记忆类型"
            rules={[{ required: true, message: '请选择类型' }]}
          >
            <Select
              options={Object.entries(MEMORY_TYPE_META).map(([value, meta]) => ({
                value,
                label: meta.label,
              }))}
            />
          </Form.Item>
          <Form.Item
            name="subject"
            label="主题词"
            rules={[{ required: true, message: '请输入主题词（2-12字）' }]}
          >
            <Input maxLength={24} placeholder="如：过敏原、护肤诉求、复购周期" />
          </Form.Item>
          <Form.Item
            name="content"
            label="记忆结论"
            rules={[{ required: true, message: '请输入结论内容' }]}
          >
            <Input.TextArea rows={3} maxLength={200} showCount placeholder="一句话准确描述事实" />
          </Form.Item>
        </Form>
      </Modal>

      {/* 手动调分 Modal（2 字段轻量表单） */}
      <Modal
        title={`手动调整积分 · ${displayName}`}
        open={adjustModalOpen}
        confirmLoading={adjustSaving}
        onOk={() => void handleAdjustPoints()}
        onCancel={() => setAdjustModalOpen(false)}
        destroyOnClose
      >
        <Form form={adjustForm} layout="vertical" preserve={false}>
          <Form.Item
            name="delta"
            label="变动积分（正数加分，负数扣分）"
            rules={[
              { required: true, message: '请输入变动积分' },
              {
                validator: (_, val) =>
                  val === 0 ? Promise.reject(new Error('变动积分不能为 0')) : Promise.resolve(),
              },
            ]}
          >
            <InputNumber style={{ width: '100%' }} precision={0} placeholder="如 100 或 -50" />
          </Form.Item>
          <Form.Item
            name="reason"
            label="调整原因"
            rules={[{ required: true, message: '请填写调整原因' }]}
          >
            <Input maxLength={100} placeholder="如：线下活动补发积分 / 客诉补偿" />
          </Form.Item>
        </Form>
      </Modal>

      {/* 测肤报告完整详情抽屉 */}
      <SkinReportDetailDrawer
        reportId={activeSkinReportId}
        onClose={() => setActiveSkinReportId(null)}
      />
    </>
  );
}

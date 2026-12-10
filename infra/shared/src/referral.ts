import { z } from 'zod';

// ============================================
// 推荐裂变（A-P5）—— A 分享带推荐码，B 归因后完成首单，双方得奖
//
// 归属切分：本文件只管归因链契约（绑定入参/状态机/展示元数据）；
// 奖励金额与频控完全由营销策略引擎配置驱动（触发事件 referral.friend_bound /
// referral.first_order_completed，各配一条 GRANT_POINTS 策略），不在本文件固化数字。
//
// 合规口径（微信小程序运营规范 2.5.1/2.5.9）：
// - 只做一级推荐（无层级、无代理、无阶梯攒人数）
// - 奖励条件 = 被推荐人完成首单（深度互动），不是点开链接
// - B 侧新人礼在归因绑定时立即入账（GRANT_POINTS 自动静默）
// ============================================

/** 归因入口（分享卡片落点页面；SHARE_SKIN = 测肤分享卡，落地 tab 页经 App.onShow 全局捕获） */
export const ReferralBoundSourceSchema = z.enum(['SHARE_PRODUCT', 'SHARE_MALL', 'SHARE_SKIN']);
export type ReferralBoundSource = z.infer<typeof ReferralBoundSourceSchema>;

/**
 * 归因关系状态机：
 * BOUND（已归因，待 B 首单完成）→ COMPLETED（首单完成且防刷通过，推荐人奖励事件已发）
 *                                → REJECTED（首单完成但防刷拦截：同手机号/同收货人/同地址/互推环）
 */
export const ReferralRelationStatusSchema = z.enum(['BOUND', 'COMPLETED', 'REJECTED']);
export type ReferralRelationStatus = z.infer<typeof ReferralRelationStatusSchema>;

/** 展示元数据（admin 列表、小程序推荐页共用；键宽松兼容 DB 旧值） */
export const REFERRAL_RELATION_STATUS_META: Record<string, { label: string }> = {
  BOUND: { label: '待首单' },
  COMPLETED: { label: '已完成' },
  REJECTED: { label: '不计奖' },
};

/** REJECT 快照原因（referral_relations.reject_reason 的程序枚举值） */
export const REFERRAL_REJECT_REASON_META: Record<string, { label: string }> = {
  DUPLICATE_PHONE: { label: '同手机号' },
  DUPLICATE_CONSIGNEE: { label: '同收货人' },
  DUPLICATE_ADDRESS: { label: '同收货地址' },
  MUTUAL_REFERRAL: { label: '互推环' },
};

/** 小程序绑定推荐码入参（分享路径 ?ref=<code> 解析后登录态提交） */
export const ReferralBindSchema = z.object({
  code: z
    .string()
    .trim()
    .min(4, '推荐码格式不对')
    .max(32, '推荐码格式不对')
    .regex(/^[A-Za-z0-9]+$/, '推荐码格式不对'),
  source: ReferralBoundSourceSchema.default('SHARE_PRODUCT'),
});
export type ReferralBindInput = z.infer<typeof ReferralBindSchema>;

/** 推荐码形态：8 位大写去混淆字符集（无 0/O/1/I），懒生成见 ReferralService */
export const REFERRAL_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const REFERRAL_CODE_LENGTH = 8;

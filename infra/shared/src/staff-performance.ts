import { z } from 'zod';

/**
 * M4-C 口述登记草稿契约（拆分方案 §5.5 上游 / 员工端方案 §5.5）：
 * staffapp 业绩登记页麦克风口述 → 商城 POST /api/staff/performance/draft →
 * 结构化草稿回填表单 → 人工核对 → 走 mono 原提交接口（POST /app/staff/bx/performance/add）。
 *
 * 底线：
 * - **只出草稿不落库**：本端点不写任何业务表，提交永远是人手按 mono 接口；
 * - 字段口径对齐 mono 提交契约（code + 可选坐标；产品/品牌由 mono 服务端从码反查）——
 *   草稿里的 productName/quantity/customerName 是给员工核对的展示字段，不回传 mono；
 * - 手机号不进模型：上下文组装只有员工姓名/范围/产品字典，出参也无私密字段。
 */
export const StaffPerformanceDraftSchema = z.object({
  /** 产品码（口述念出或上下文带入；缺 = 请扫码或手动输入） */
  codeValue: z.string().max(64).nullable(),
  /** 产品名（口述提到时照抄产品字典全名；展示核对用，mono 提交不带） */
  productName: z.string().max(64).nullable(),
  /** 笔数（参考值；mono 一码一笔，>1 时页面提示逐码登记，提交不带） */
  quantity: z.number().int().min(1).max(99).nullable(),
  /** 口述提到的顾客称呼（核对用；mono 提交不带） */
  customerName: z.string().max(32).nullable(),
  /** 口述备注要点（核对用；mono 提交不带） */
  note: z.string().max(200).nullable(),
});
export type StaffPerformanceDraft = z.infer<typeof StaffPerformanceDraftSchema>;

/** POST /api/staff/performance/draft 入参：口述文本 + 页面已有线索（码/产品名，可带） */
export const StaffPerformanceDraftInputSchema = z.object({
  text: z.string().min(2, '口述内容太短').max(1000, '口述内容过长，请分段'),
  /** 页面已扫/预填的码（上下文线索，不是范围参数） */
  code: z.string().max(64).optional(),
  /** 页面已知产品名（如任务标题带出），供模型对回产品字典 */
  productName: z.string().max(64).optional(),
});
export type StaffPerformanceDraftInput = z.infer<typeof StaffPerformanceDraftInputSchema>;

/** 草稿端点出参：degraded=true = AI 两次都没整理出来，draft 全空、按 issues 提示手动填写 */
export const StaffPerformanceDraftResponseSchema = z.object({
  draft: StaffPerformanceDraftSchema,
  /** 缺字段说明（服务端按草稿实况计算，如「产品码：请扫码或手动输入」） */
  missing: z.array(z.string().max(60)).max(8),
  /** 口径提示（多笔逐码登记/产品名未命中字典/降级原因等） */
  issues: z.array(z.string().max(120)).max(8),
  degraded: z.boolean(),
});
export type StaffPerformanceDraftResponse = z.infer<typeof StaffPerformanceDraftResponseSchema>;

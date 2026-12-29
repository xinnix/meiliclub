import { z } from 'zod';

// ============================================
// 商户进件契约（门店/经销商 → 微信支付特约商户）
// 表单形状的单一真理源：staffapp（REST 提交）与 api（校验/落库）共用。
// 注意：落库时敏感字段（证件号/手机/邮箱/卡号/户名）已由 api 做 AES-GCM 加密，
// 本 schema 只约束形状（加密后仍是字符串），明文仅存在于提交瞬间的内存里。
// ============================================

/** 微信 apply4sub 申请状态 + 本地草稿态（DB 存 string，这里只做字典） */
export const MERCHANT_APPLY_STATES = [
  'DRAFT', // 本地草稿（未提交微信）
  'CHECKING', // 资料校验中
  'ACCOUNT_NEED_VERIFY', // 待账户验证（汇款 / 法人扫码）
  'AUDITING', // 审核中
  'REJECTED', // 已驳回（audit_detail 逐项原因，修改后开新单重提）
  'NEED_SIGN', // 待签约（sign_url 由超级管理员本人微信扫码）
  'FINISH', // 完成（sub_mchid 已生成）
  'FROZEN', // 已冻结
  'CANCELED', // 已作废
] as const;
export type MerchantApplyState = (typeof MERCHANT_APPLY_STATES)[number];

/** 进件终态：终态后允许开新申请单（驳回重提 / 作废重提） */
export const MERCHANT_TERMINAL_STATES: readonly string[] = ['FINISH', 'FROZEN', 'CANCELED'];

export const MERCHANT_SUBJECT_TYPES = [
  'SUBJECT_TYPE_INDIVIDUAL',
  'SUBJECT_TYPE_ENTERPRISE',
] as const;
export type MerchantSubjectType = (typeof MERCHANT_SUBJECT_TYPES)[number];

export const MerchantSubjectTypeSchema = z.enum(MERCHANT_SUBJECT_TYPES);

/** 个体户=经营者个人卡可收；企业=必须对公 */
export const MerchantBankAccountTypeSchema = z.enum([
  'BANK_ACCOUNT_TYPE_CORPORATE',
  'BANK_ACCOUNT_TYPE_PERSONAL',
]);

/** 最终受益人（企业主体必填，个体户不填），最多 4 人 */
export const MerchantUboSchema = z.object({
  idCardFrontUrl: z.string().min(1, '请上传受益人身份证人像面'),
  idCardBackUrl: z.string().min(1, '请上传受益人身份证国徽面'),
  name: z.string().min(2, '请填写受益人姓名'),
  idCardNumber: z.string().min(15, '请填写受益人身份证号'),
  validTime: z.string().min(1, '请填写证件有效期'),
});
export type MerchantUbo = z.infer<typeof MerchantUboSchema>;

export const MerchantApplymentFormSchema = z
  .object({
    subjectType: MerchantSubjectTypeSchema,
    // —— 超级管理员（默认法定代表人本人，可免汇款账户验证）——
    contact: z.object({
      contactName: z.string().min(2, '请填写超管姓名'),
      mobilePhone: z.string().regex(/^1\d{10}$/, '手机号格式不正确'),
      contactEmail: z.string().email('邮箱格式不正确'),
    }),
    // —— 主体资料：营业执照 + 经营者/法人身份证 ——
    subject: z.object({
      licenseCopyUrl: z.string().min(1, '请上传营业执照照片'),
      licenseNumber: z
        .string()
        .min(15, '请填写统一社会信用代码')
        .max(18, '统一社会信用代码最长 18 位'),
      merchantName: z.string().min(2, '请填写营业执照商户名称'),
      legalPerson: z.string().min(2, '请填写经营者/法定代表人姓名'),
      licenseAddress: z.string().min(4, '请填写注册地址'),
      periodBegin: z.string().min(8, '请选择执照有效期起'),
      periodEnd: z.string().min(1, '请选择执照有效期止（长期填「长期」）'),
      idCardFrontUrl: z.string().min(1, '请上传身份证人像面'),
      idCardBackUrl: z.string().min(1, '请上传身份证国徽面'),
      idCardName: z.string().min(2, '请填写证件姓名'),
      idCardNumber: z.string().min(15, '请填写身份证号'),
      idCardValidTime: z.string().min(1, '请选择证件有效期（长期填「长期」）'),
      uboList: z.array(MerchantUboSchema).max(4).default([]),
    }),
    // —— 经营资料：简称 + 客服电话 + 品牌小程序场景截图 ——
    business: z.object({
      merchantShortname: z.string().min(2, '请填写商户简称').max(64),
      servicePhone: z.string().min(5, '请填写客服电话'),
      miniProgramPics: z.array(z.string().min(1)).min(1, '请上传品牌小程序页面截图').max(5),
    }),
    // —— 结算规则：留空时由系统参数（MERCHANT_SETTLEMENT_ID / MERCHANT_QUALIFICATION_TYPE）注入 ——
    settlement: z.object({
      settlementId: z.string().optional().default(''),
      qualificationType: z.string().optional().default(''),
    }),
    // —— 结算银行账户 ——
    bank: z.object({
      bankAccountType: MerchantBankAccountTypeSchema,
      accountName: z.string().min(2, '请填写开户名称'),
      accountNumber: z.string().min(8, '请填写银行账号'),
      accountBank: z.string().min(2, '请填写开户银行（如「工商银行」）'),
      bankName: z.string().optional().default(''), // 支行全名（与联行号二选一，留空走 account_bank）
    }),
  })
  .superRefine((form, ctx) => {
    if (form.subjectType === 'SUBJECT_TYPE_ENTERPRISE') {
      if (form.bank.bankAccountType !== 'BANK_ACCOUNT_TYPE_CORPORATE') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['bank', 'bankAccountType'],
          message: '企业主体必须使用对公账户',
        });
      }
      if (form.subject.uboList.length === 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['subject', 'uboList'],
          message: '企业主体至少填写 1 位最终受益人',
        });
      }
    }
  });

export type MerchantApplymentForm = z.infer<typeof MerchantApplymentFormSchema>;

/**
 * 草稿宽松校验（saveMyForm 用）：与 FormSchema 同构但必填约束全部放宽（缺省补空值）。
 * 分步进件的「下一步」会频繁保存不完整表单，完整性（全量必填）在 submitMyForm 解密后兜底。
 * 各分节对象本身也带默认值，兼容前端仅提交已完成步骤、未触达分节为 undefined 的草稿保存。
 * ⚠️ 修改 FormSchema 字段结构时必须同步本 schema（平行定义）。
 */
export const MerchantApplymentDraftSchema = z.object({
  subjectType: MerchantSubjectTypeSchema,
  contact: z
    .object({
      contactName: z.string().default(''),
      mobilePhone: z.string().default(''),
      contactEmail: z.string().default(''),
    })
    .default({
      contactName: '',
      mobilePhone: '',
      contactEmail: '',
    }),
  subject: z
    .object({
      licenseCopyUrl: z.string().default(''),
      licenseNumber: z.string().default(''),
      merchantName: z.string().default(''),
      legalPerson: z.string().default(''),
      licenseAddress: z.string().default(''),
      periodBegin: z.string().default(''),
      periodEnd: z.string().default(''),
      idCardFrontUrl: z.string().default(''),
      idCardBackUrl: z.string().default(''),
      idCardName: z.string().default(''),
      idCardNumber: z.string().default(''),
      idCardValidTime: z.string().default(''),
      uboList: z
        .array(
          z.object({
            idCardFrontUrl: z.string().default(''),
            idCardBackUrl: z.string().default(''),
            name: z.string().default(''),
            idCardNumber: z.string().default(''),
            validTime: z.string().default(''),
          }),
        )
        .max(4)
        .default([]),
    })
    .default({
      licenseCopyUrl: '',
      licenseNumber: '',
      merchantName: '',
      legalPerson: '',
      licenseAddress: '',
      periodBegin: '',
      periodEnd: '',
      idCardFrontUrl: '',
      idCardBackUrl: '',
      idCardName: '',
      idCardNumber: '',
      idCardValidTime: '',
      uboList: [],
    }),
  business: z
    .object({
      merchantShortname: z.string().default(''),
      servicePhone: z.string().default(''),
      miniProgramPics: z.array(z.string()).max(5).default([]),
    })
    .default({
      merchantShortname: '',
      servicePhone: '',
      miniProgramPics: [],
    }),
  settlement: z
    .object({
      settlementId: z.string().default(''),
      qualificationType: z.string().default(''),
    })
    .default({
      settlementId: '',
      qualificationType: '',
    }),
  bank: z
    .object({
      bankAccountType: MerchantBankAccountTypeSchema.default('BANK_ACCOUNT_TYPE_PERSONAL'),
      accountName: z.string().default(''),
      accountNumber: z.string().default(''),
      accountBank: z.string().default(''),
      bankName: z.string().default(''),
    })
    .default({
      bankAccountType: 'BANK_ACCOUNT_TYPE_PERSONAL',
      accountName: '',
      accountNumber: '',
      accountBank: '',
      bankName: '',
    }),
});
export type MerchantApplymentDraft = z.infer<typeof MerchantApplymentDraftSchema>;

/** 逐项驳回原因（微信 audit_detail 结构） */
export const MerchantAuditDetailItemSchema = z.object({
  param_name: z.string(),
  reject_reason: z.string(),
});
export type MerchantAuditDetailItem = z.infer<typeof MerchantAuditDetailItemSchema>;

/** 汇款账户验证信息（ACCOUNT_NEED_VERIFY 时透出到两端） */
export const MerchantAccountValidationSchema = z.object({
  pay_amount: z.number().optional(),
  destination_account_number: z.string().optional(),
  destination_account_name: z.string().optional(),
  destination_account_bank: z.string().optional(),
  remark: z.string().optional(),
  deadline: z.string().optional(),
  /** 付款户名（RSA 加密返回，api 解密后回填；失败留空） */
  account_name: z.string().optional(),
});
export type MerchantAccountValidation = z.infer<typeof MerchantAccountValidationSchema>;

/** 连锁品牌分账接收方与品牌主的关系类型（官方 4012467100 六枚举） */
export const BRAND_PROFIT_SHARING_RELATION_TYPES = [
  'SUPPLIER', // 供应商
  'DISTRIBUTOR', // 分销商（经销商默认）
  'SERVICE_PROVIDER', // 服务商
  'PLATFORM', // 平台
  'STAFF', // 员工
  'OTHERS', // 其他
] as const;
export const BrandProfitSharingRelationTypeSchema = z.enum(BRAND_PROFIT_SHARING_RELATION_TYPES);
export type BrandProfitSharingRelationType = z.infer<typeof BrandProfitSharingRelationTypeSchema>;

/** 普通服务商分账接收方关系类型（官方 11 枚举；CUSTOM 须同时传 custom_relation） */
export const STANDARD_PROFIT_SHARING_RELATION_TYPES = [
  'SERVICE_PROVIDER', // 服务商
  'STORE', // 门店
  'STAFF', // 员工
  'STORE_OWNER', // 店长
  'PARTNER', // 合伙人
  'HEADQUARTER', // 总部
  'BRAND', // 品牌
  'DISTRIBUTOR', // 分销商（经销商默认）
  'USER', // 用户
  'SUPPLIER', // 供应商
  'CUSTOM', // 自定义
] as const;
export const StandardProfitSharingRelationTypeSchema = z.enum(
  STANDARD_PROFIT_SHARING_RELATION_TYPES,
);
export type StandardProfitSharingRelationType = z.infer<
  typeof StandardProfitSharingRelationTypeSchema
>;

/** 商户号来源：本品牌申请进件 vs 管理端手工绑定（跨品牌复用 / 已有特约商户） */
export const MerchantBindSourceSchema = z.enum(['APPLY4SUB', 'MANUAL_BIND']);
export type MerchantBindSource = z.infer<typeof MerchantBindSourceSchema>;

/**
 * 管理端手工绑定已有特约商户（跨品牌复用 / 已有商户号）入参。
 * - 同一营业执照只需在服务商下进件一次，跨品牌直接绑定已有 sub_mchid，严禁重复进件；
 * - 直营店（品牌子公司同主体门店）共用品牌商户号，仅支持 ownerType=STORE，允许 sub_mchid 为空；
 * - 非直营时必须传纯数字 subMchid 与商户全称 merchantFullName（连锁品牌分账 MERCHANT_ID 强制要求）。
 */
export const MerchantManualBindSchema = z
  .object({
    ownerType: z.enum(['STORE', 'DEALER']),
    storeId: z.string().optional(),
    dealerId: z.string().optional(),
    subMchid: z.string().optional(),
    merchantFullName: z.string().optional(),
    merchantShortname: z.string().optional(),
    brandStoreJoined: z.boolean().optional(),
    isDirectOperated: z.boolean().default(false),
  })
  .superRefine((input, ctx) => {
    if (input.ownerType === 'STORE') {
      if (!input.storeId?.trim()) {
        ctx.addIssue({
          code: 'custom',
          path: ['storeId'],
          message: '请选择要绑定的门店',
        });
      }
    } else if (!input.dealerId?.trim()) {
      ctx.addIssue({
        code: 'custom',
        path: ['dealerId'],
        message: '请选择要绑定的经销商',
      });
    }

    if (input.isDirectOperated) {
      if (input.ownerType !== 'STORE') {
        ctx.addIssue({
          code: 'custom',
          path: ['isDirectOperated'],
          message: '直营店仅支持门店主体',
        });
      }
      return;
    }

    if (!input.subMchid?.trim()) {
      ctx.addIssue({
        code: 'custom',
        path: ['subMchid'],
        message: '请填写已有的特约商户号（sub_mchid）',
      });
    }
    if (!input.merchantFullName?.trim()) {
      ctx.addIssue({
        code: 'custom',
        path: ['merchantFullName'],
        message: '请填写商户全称（连锁品牌分账必填）',
      });
    }
  });
export type MerchantManualBindInput = z.infer<typeof MerchantManualBindSchema>;

import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import axios from 'axios';
import { PrismaService } from '../../../prisma/prisma.service';
import { SettingsService } from '../../settings/settings.service';
import { FileStorageService } from '../../../shared/services/file-storage.service';
import {
  MerchantApplymentFormSchema,
  MerchantApplymentDraftSchema,
  MERCHANT_TERMINAL_STATES,
  type MerchantApplymentDraft,
  type MerchantAuditDetailItem,
  type BrandProfitSharingRelationType,
  type StandardProfitSharingRelationType,
  type MerchantManualBindInput,
  BRAND_PROFIT_SHARING_RELATION_TYPES,
  STANDARD_PROFIT_SHARING_RELATION_TYPES,
} from '@meiliclub/shared';
import {
  ForbiddenBusinessException,
  ConflictException,
  ValidationException,
} from '../../../core/exceptions';
import { WechatApplymentService } from './wechat-applyment.service';
import {
  encryptSensitiveField,
  decryptSensitiveField,
  maskSensitiveField,
} from './sensitive-crypto.util';
import type { StaffIdentity } from '../../staff/staff.tokens';

/** 表单里可回传的媒体字段键 → mediaRefs 引用 */
type MediaRefs = Record<string, { url: string; mediaId?: string }>;

/** 进件可发起的主体（门店/经销商 1:1） */
interface MerchantableOwner {
  ownerType: 'STORE' | 'DEALER';
  storeId?: string;
  dealerId?: string;
  name: string;
}

/**
 * 商户进件业务服务：资格解析、草稿、提交、状态同步、台账与分账接收方。
 *
 * 状态口径：MerchantApplyment.state = DRAFT + 微信 8 态；
 * 同一主体同时最多一张「进行中」申请单（微信重入限制），
 * 终态（FINISH/FROZEN/CANCELED/REJECTED）后允许开新单重提（新 business_code）。
 */
@Injectable()
export class MerchantService {
  private readonly logger = new Logger(MerchantService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(SettingsService) private settings: SettingsService,
    private readonly fileStorage: FileStorageService,
    private readonly wx: WechatApplymentService,
  ) {}

  // ============================================
  // staffapp 端
  // ============================================

  /**
   * 资格解析：按员工 scope 折算可进件主体。
   * STORE → 归属门店（Store.externalId = 票里 dealerId）；DEALER → 本经销商；HQ/SELF 不可。
   */
  async resolveEligibility(staff: StaffIdentity): Promise<MerchantableOwner | null> {
    if (staff.scope === 'STORE') {
      const store = await this.prisma.store.findFirst({
        where: { externalId: staff.dealerId, deletedAt: null },
      });
      if (!store) return null;
      return { ownerType: 'STORE', storeId: store.id, name: store.name };
    }
    if (staff.scope === 'DEALER') {
      const dealer = await this.prisma.dealer.findUnique({
        where: { externalId: staff.dealerId },
      });
      if (!dealer || !dealer.isActive) return null;
      return { ownerType: 'DEALER', dealerId: dealer.id, name: dealer.name };
    }
    return null;
  }

  /** 找到（或按需创建）主体的 Merchant 行 */
  private async ensureMerchant(owner: MerchantableOwner) {
    const existing = await this.prisma.merchant.findFirst({
      where:
        owner.ownerType === 'STORE' ? { storeId: owner.storeId } : { dealerId: owner.dealerId },
    });
    if (existing) return existing;
    return this.prisma.merchant.create({
      data:
        owner.ownerType === 'STORE'
          ? { ownerType: 'STORE', storeId: owner.storeId }
          : { ownerType: 'DEALER', dealerId: owner.dealerId },
    });
  }

  /** staffapp 首页视图：可进件主体 + 商户状态 + 当前申请单（脱敏） */
  async getMyOverview(staff: StaffIdentity) {
    const owner = await this.resolveEligibility(staff);
    if (!owner) {
      return { eligible: false, merchant: null, applyment: null };
    }
    const merchant = await this.prisma.merchant.findFirst({
      where:
        owner.ownerType === 'STORE' ? { storeId: owner.storeId } : { dealerId: owner.dealerId },
      include: { store: { select: { name: true } }, dealer: { select: { name: true } } },
    });
    if (!merchant) return { eligible: true, merchant: null, applyment: null };

    const applyment = merchant.activeApplymentId
      ? await this.prisma.merchantApplyment.findUnique({
          where: { id: merchant.activeApplymentId },
        })
      : null;
    return {
      eligible: true,
      merchant: {
        id: merchant.id,
        ownerType: merchant.ownerType,
        name: owner.name,
        subMchid: merchant.subMchid,
        applyState: merchant.applyState,
        signState: merchant.signState,
        profitSharingStatus: merchant.profitSharingStatus,
      },
      applyment: applyment ? this.toMaskedView(applyment) : null,
    };
  }

  /**
   * 保存/更新草稿。进行中的申请单不可改（驳回/作废后重提会开新单）。
   * 敏感字段合并规则：回传掩码值（含 *）或空值 → 沿用已存加密值；明文 → 重新加密。
   */
  async saveMyForm(staff: StaffIdentity, rawForm: unknown): Promise<{ applymentId: string }> {
    const owner = await this.resolveEligibility(staff);
    if (!owner) throw new ForbiddenBusinessException('当前账号没有可进件的门店/经销商');

    // 草稿宽松校验：分步进件的「下一步」会保存不完整表单，完整性在 submitMyForm 兜底
    const parsed = MerchantApplymentDraftSchema.safeParse(rawForm);
    if (!parsed.success) {
      throw new ValidationException('表单结构不合法，请刷新后重试');
    }
    const form = parsed.data;

    const merchant = await this.ensureMerchant(owner);
    const current = merchant.activeApplymentId
      ? await this.prisma.merchantApplyment.findUnique({
          where: { id: merchant.activeApplymentId },
        })
      : null;

    if (current && !MERCHANT_TERMINAL_STATES.includes(current.state) && current.state !== 'DRAFT') {
      throw new ConflictException('已有进行中的申请单，等待微信审核结果后再修改');
    }

    // 掩码回填基准：无论草稿还是驳回单，旧敏感密文都保留（掩码值回传时沿用）
    const storedForm = (current?.form as Record<string, any>) ?? null;

    const encryptedForm = this.encryptForm(form, storedForm);

    // 商户快照字段同步（admin 列表展示用）
    await this.prisma.merchant.update({
      where: { id: merchant.id },
      data: {
        merchantShortname: form.business.merchantShortname,
        servicePhone: form.business.servicePhone,
      },
    });

    if (current && current.state === 'DRAFT') {
      await this.prisma.merchantApplyment.update({
        where: { id: current.id },
        data: { form: encryptedForm },
      });
      return { applymentId: current.id };
    }

    const created = await this.prisma.merchantApplyment.create({
      data: {
        merchantId: merchant.id,
        businessCode: this.nextBusinessCode(),
        state: 'DRAFT',
        form: encryptedForm,
      },
    });
    await this.prisma.merchant.update({
      where: { id: merchant.id },
      data: { activeApplymentId: created.id, applyState: 'DRAFT' },
    });
    return { applymentId: created.id };
  }

  /** business_code：仅字母数字下划线，建议服务商号前缀（微信要求全局唯一） */
  private nextBusinessCode(): string {
    const sp = (this.settings.get('WX_PAY_SP_MCH_ID') || 'SP').replace(/[^\w]/g, '');
    return `MC${sp}${Date.now()}${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  }

  /** 明文表单 → 加密表单（结合已存草稿做掩码回填） */
  private encryptForm(form: MerchantApplymentDraft, storedForm: Record<string, any> | null) {
    const enc = (
      incoming: string,
      path: string,
      maskKind: 'phone' | 'idcard' | 'bankno' | 'email' | 'name',
    ): string => {
      const stored = storedForm ? this.pickPath(storedForm, path) : '';
      return this.mergeSensitive(incoming, stored, maskKind);
    };

    return {
      subjectType: form.subjectType,
      contact: {
        contactName: enc(form.contact.contactName, 'contact.contactName', 'name'),
        mobilePhone: enc(form.contact.mobilePhone, 'contact.mobilePhone', 'phone'),
        contactEmail: enc(form.contact.contactEmail, 'contact.contactEmail', 'email'),
      },
      subject: {
        licenseCopyUrl: form.subject.licenseCopyUrl,
        licenseNumber: form.subject.licenseNumber,
        merchantName: form.subject.merchantName,
        legalPerson: form.subject.legalPerson,
        licenseAddress: form.subject.licenseAddress,
        periodBegin: form.subject.periodBegin,
        periodEnd: form.subject.periodEnd,
        idCardFrontUrl: form.subject.idCardFrontUrl,
        idCardBackUrl: form.subject.idCardBackUrl,
        idCardName: enc(form.subject.idCardName, 'subject.idCardName', 'name'),
        idCardNumber: enc(form.subject.idCardNumber, 'subject.idCardNumber', 'idcard'),
        idCardValidTime: form.subject.idCardValidTime,
        uboList: form.subject.uboList.map((ubo, i) => ({
          idCardFrontUrl: ubo.idCardFrontUrl,
          idCardBackUrl: ubo.idCardBackUrl,
          name: enc(ubo.name, `subject.uboList.${i}.name`, 'name'),
          idCardNumber: enc(ubo.idCardNumber, `subject.uboList.${i}.idCardNumber`, 'idcard'),
          validTime: ubo.validTime,
        })),
      },
      business: {
        merchantShortname: form.business.merchantShortname,
        servicePhone: form.business.servicePhone,
        miniProgramPics: form.business.miniProgramPics,
      },
      settlement: {
        settlementId: form.settlement.settlementId ?? '',
        qualificationType: form.settlement.qualificationType ?? '',
      },
      bank: {
        bankAccountType: form.bank.bankAccountType,
        accountName: enc(form.bank.accountName, 'bank.accountName', 'name'),
        accountNumber: enc(form.bank.accountNumber, 'bank.accountNumber', 'bankno'),
        accountBank: form.bank.accountBank,
        bankName: form.bank.bankName ?? '',
      },
    };
  }

  /** 密文表单 → 明文表单（仅提交校验与微信侧加密用，不落库不外发明文；解密失败/未填 → 空串触发对应必填校验） */
  private decryptFormForValidation(form: Record<string, any>) {
    const dec = (v: unknown): string => (typeof v === 'string' ? decryptSensitiveField(v) : '');
    const raw = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback);
    return {
      subjectType: raw(form.subjectType, 'SUBJECT_TYPE_INDIVIDUAL'),
      contact: {
        contactName: dec(form.contact?.contactName),
        mobilePhone: dec(form.contact?.mobilePhone),
        contactEmail: dec(form.contact?.contactEmail),
      },
      subject: {
        licenseCopyUrl: raw(form.subject?.licenseCopyUrl),
        licenseNumber: raw(form.subject?.licenseNumber),
        merchantName: raw(form.subject?.merchantName),
        legalPerson: raw(form.subject?.legalPerson),
        licenseAddress: raw(form.subject?.licenseAddress),
        periodBegin: raw(form.subject?.periodBegin),
        periodEnd: raw(form.subject?.periodEnd),
        idCardFrontUrl: raw(form.subject?.idCardFrontUrl),
        idCardBackUrl: raw(form.subject?.idCardBackUrl),
        idCardName: dec(form.subject?.idCardName),
        idCardNumber: dec(form.subject?.idCardNumber),
        idCardValidTime: raw(form.subject?.idCardValidTime),
        uboList: (Array.isArray(form.subject?.uboList) ? form.subject.uboList : []).map(
          (u: any) => ({
            idCardFrontUrl: raw(u?.idCardFrontUrl),
            idCardBackUrl: raw(u?.idCardBackUrl),
            name: dec(u?.name),
            idCardNumber: dec(u?.idCardNumber),
            validTime: raw(u?.validTime),
          }),
        ),
      },
      business: {
        merchantShortname: raw(form.business?.merchantShortname),
        servicePhone: raw(form.business?.servicePhone),
        miniProgramPics: Array.isArray(form.business?.miniProgramPics)
          ? form.business.miniProgramPics
          : [],
      },
      settlement: {
        settlementId: raw(form.settlement?.settlementId),
        qualificationType: raw(form.settlement?.qualificationType),
      },
      bank: {
        bankAccountType: raw(form.bank?.bankAccountType, 'BANK_ACCOUNT_TYPE_PERSONAL'),
        accountName: dec(form.bank?.accountName),
        accountNumber: dec(form.bank?.accountNumber),
        accountBank: raw(form.bank?.accountBank),
        bankName: raw(form.bank?.bankName),
      },
    };
  }

  private pickPath(obj: Record<string, any>, path: string): string {
    let cur: any = obj;
    for (const key of path.split('.')) {
      if (cur === undefined || cur === null) return '';
      const idx = /^\d+$/.test(key) ? Number(key) : key;
      cur = cur[idx];
    }
    return typeof cur === 'string' ? cur : '';
  }

  /** 掩码/空 → 沿用已存密文；明文 → 重新加密 */
  private mergeSensitive(
    incoming: string,
    storedEncrypted: string,
    _kind: 'phone' | 'idcard' | 'bankno' | 'email' | 'name',
  ): string {
    if (!incoming) return storedEncrypted || '';
    if (incoming.includes('*')) return storedEncrypted || '';
    return encryptSensitiveField(incoming);
  }

  /**
   * 提交草稿到微信（直透传，拍板项 4）。
   * 媒体先传微信换 MediaID（mediaRefs 缓存幂等），敏感字段 RSA-OAEP 加密后组装 apply4sub 请求体。
   */
  async submitMyForm(
    staff: StaffIdentity,
  ): Promise<{ applymentId: string; wxApplymentId: number }> {
    const owner = await this.resolveEligibility(staff);
    if (!owner) throw new ForbiddenBusinessException('当前账号没有可进件的门店/经销商');

    const merchant = await this.prisma.merchant.findFirst({
      where:
        owner.ownerType === 'STORE' ? { storeId: owner.storeId } : { dealerId: owner.dealerId },
    });
    const applyment = merchant?.activeApplymentId
      ? await this.prisma.merchantApplyment.findUnique({
          where: { id: merchant.activeApplymentId },
        })
      : null;
    if (!merchant || !applyment || applyment.state !== 'DRAFT') {
      throw new ConflictException('没有可提交的草稿申请单');
    }

    const storedForm = (applyment.form ?? {}) as Record<string, any>;

    // 提交前全量校验：解密敏感字段回明文后跑完整 schema（saveMyForm 是草稿宽松校验，完整性在此兜底）
    const parsed = MerchantApplymentFormSchema.safeParse(this.decryptFormForValidation(storedForm));
    if (!parsed.success) {
      throw new ValidationException(parsed.error.issues.map((i) => i.message).join('；'));
    }
    // 明文仅在提交瞬间存在于内存，用于微信侧 RSA-OAEP 加密，不回写 DB
    const form = parsed.data;

    // 结算规则：表单值优先，回落系统参数；两者都缺 → 拒绝提交
    const settlementId =
      form.settlement?.settlementId || this.settings.get('MERCHANT_SETTLEMENT_ID') || '';
    const qualificationType =
      form.settlement?.qualificationType || this.settings.get('MERCHANT_QUALIFICATION_TYPE') || '';
    if (!settlementId || !qualificationType) {
      throw new ValidationException(
        '进件结算规则未配置，请先在管理后台「平台参数 → 微信支付（服务商）」填写结算规则 ID 与行业类目',
      );
    }

    const miniProgramAppid = this.settings.get('WX_PAY_APP_ID') || '';
    if (!miniProgramAppid) {
      throw new ValidationException(
        '未配置品牌小程序 AppID（WX_PAY_APP_ID），无法声明小程序经营场景',
      );
    }

    // 1) 媒体 → MediaID（缓存复用，重提不重传）
    const mediaRefs: MediaRefs = (applyment.mediaRefs as MediaRefs) || {};
    const mediaIdOf = async (fieldKey: string, url: string): Promise<string> => {
      if (mediaRefs[fieldKey]?.mediaId && mediaRefs[fieldKey]?.url === url) {
        return mediaRefs[fieldKey].mediaId!;
      }
      const buffer = await this.readMediaBuffer(url);
      const { mediaId } = await this.wx.uploadImage({
        buffer,
        filename: `apply-${fieldKey.replace(/[^\w-]/g, '')}-${url.split('/').pop() || 'img.jpg'}`,
      });
      mediaRefs[fieldKey] = { url, mediaId };
      return mediaId;
    };

    const licenseMediaId = await mediaIdOf('licenseCopy', form.subject.licenseCopyUrl);
    const idFrontMediaId = await mediaIdOf('idCardFront', form.subject.idCardFrontUrl);
    const idBackMediaId = await mediaIdOf('idCardBack', form.subject.idCardBackUrl);
    const miniProgramMediaIds: string[] = [];
    for (let i = 0; i < form.business.miniProgramPics.length; i++) {
      miniProgramMediaIds.push(
        await mediaIdOf(`miniProgram_${i}`, form.business.miniProgramPics[i]),
      );
    }
    const uboMediaIds: Array<{ front: string; back: string }> = [];
    for (let i = 0; i < (form.subject.uboList || []).length; i++) {
      const ubo = form.subject.uboList[i];
      uboMediaIds.push({
        front: await mediaIdOf(`ubo_${i}_front`, ubo.idCardFrontUrl),
        back: await mediaIdOf(`ubo_${i}_back`, ubo.idCardBackUrl),
      });
    }

    // 2) 敏感字段微信侧加密（同一公钥 serial 共用）
    const serial = this.wx.getSensitiveSerial();
    const enc = (v: string) => this.wx.encryptSensitive(v).ciphertext;

    const isEnterprise = form.subjectType === 'SUBJECT_TYPE_ENTERPRISE';
    const body: Record<string, unknown> = {
      business_code: applyment.businessCode,
      contact_info: {
        contact_type: 'LEGAL', // 默认超管=法定代表人：个体户/企业均免汇款账户验证（拍板项 6 指引）
        contact_name: enc(form.contact.contactName),
        mobile_phone: enc(form.contact.mobilePhone),
        contact_email: enc(form.contact.contactEmail),
      },
      subject_info: {
        subject_type: form.subjectType,
        finance_institution: false,
        business_license_info: {
          license_copy: licenseMediaId,
          license_number: form.subject.licenseNumber,
          merchant_name: form.subject.merchantName,
          legal_person: form.subject.legalPerson,
          license_address: form.subject.licenseAddress,
          period_begin: form.subject.periodBegin,
          period_end: form.subject.periodEnd,
        },
        identity_info: {
          id_holder_type: 'LEGAL',
          id_doc_type: 'ID_CARD',
          id_card_info: {
            id_card_copy: idFrontMediaId,
            id_card_copy_back: idBackMediaId,
            id_card_name: enc(form.subject.idCardName),
            id_card_number: enc(form.subject.idCardNumber),
            id_card_valid_time: form.subject.idCardValidTime,
          },
        },
        ...(isEnterprise
          ? {
              ubo_info_list: form.subject.uboList.map((ubo, i) => ({
                ubo_id_doc_type: 'ID_CARD',
                ubo_id_doc_copy: uboMediaIds[i].front,
                ubo_id_doc_copy_back: uboMediaIds[i].back,
                ubo_id_doc_name: enc(ubo.name),
                ubo_id_doc_number: enc(ubo.idCardNumber),
                ubo_id_doc_period: ubo.validTime,
              })),
            }
          : {}),
      },
      business_info: {
        merchant_shortname: form.business.merchantShortname,
        service_phone: form.business.servicePhone,
        sales_info: {
          sales_scenes_type: ['SALES_SCENES_MINI_PROGRAM'],
          mini_program_info: {
            mini_program_appid: miniProgramAppid,
            mini_program_pics: miniProgramMediaIds,
          },
        },
      },
      settlement_info: {
        settlement_id: settlementId,
        qualification_type: qualificationType,
      },
      bank_account_info: {
        bank_account_type: form.bank.bankAccountType,
        account_name: enc(form.bank.accountName),
        account_number: enc(form.bank.accountNumber),
        account_bank: form.bank.accountBank,
        ...(form.bank.bankName ? { bank_name: form.bank.bankName } : {}),
      },
    };

    // 3) 提交 + 落库
    const { applymentId: wxApplymentId } = await this.wx.submitApplyment({ body, serial });

    await this.prisma.merchantApplyment.update({
      where: { id: applyment.id },
      data: {
        applymentId: wxApplymentId,
        state: 'CHECKING',
        stateDesc: '资料校验中',
        mediaRefs,
        submittedAt: new Date(),
      },
    });
    await this.prisma.merchant.update({
      where: { id: merchant.id },
      data: {
        applyState: 'CHECKING',
        settlementId,
        merchantShortname: form.business.merchantShortname,
        servicePhone: form.business.servicePhone,
      },
    });

    this.logger.log(
      `进件申请已提交微信: applyment=${applyment.id}, business_code=${applyment.businessCode}`,
    );
    return { applymentId: applyment.id, wxApplymentId };
  }

  /** 读回本方附件字节：优先存储层读文件，回落 HTTP 拉取（OSS 模式） */
  private async readMediaBuffer(url: string): Promise<Buffer> {
    const relKey = url.replace(/^https?:\/\/[^/]+/i, '').replace(/^\//, '');
    try {
      return await this.fileStorage.readFile(relKey);
    } catch {
      const res = await axios.get(url, { responseType: 'arraybuffer', timeout: 15000 });
      return Buffer.from(res.data);
    }
  }

  /** staffapp 申请单详情（脱敏）：状态时间线 + 驳回原因 + 汇款验证 + 签约链接 */
  async getMyApplyment(staff: StaffIdentity) {
    const owner = await this.resolveEligibility(staff);
    if (!owner) throw new ForbiddenBusinessException('当前账号没有可进件的门店/经销商');
    const merchant = await this.prisma.merchant.findFirst({
      where:
        owner.ownerType === 'STORE' ? { storeId: owner.storeId } : { dealerId: owner.dealerId },
    });
    const applyment = merchant?.activeApplymentId
      ? await this.prisma.merchantApplyment.findUnique({
          where: { id: merchant.activeApplymentId },
        })
      : null;
    return applyment ? this.toMaskedView(applyment) : null;
  }

  /** staffapp 手动触发查单同步（回调丢失时前端兜底），返回脱敏视图 */
  async staffSync(staff: StaffIdentity) {
    const owner = await this.resolveEligibility(staff);
    if (!owner) throw new ForbiddenBusinessException('当前账号没有可进件的门店/经销商');
    const merchant = await this.prisma.merchant.findFirst({
      where:
        owner.ownerType === 'STORE' ? { storeId: owner.storeId } : { dealerId: owner.dealerId },
    });
    if (!merchant?.activeApplymentId) throw new ConflictException('没有申请单');
    await this.syncApplymentById(merchant.activeApplymentId);
    return this.getMyApplyment(staff);
  }

  /** 台账脱敏视图：表单敏感字段以掩码返回（密文不出服务端） */
  private toMaskedView(a: {
    id: string;
    businessCode: string;
    applymentId: number | null;
    state: string;
    stateDesc: string | null;
    signUrl: string | null;
    subMchid: string | null;
    auditDetail: unknown;
    accountValidation: unknown;
    form: unknown;
    mediaRefs: unknown;
    submittedAt: Date | null;
    finishedAt: Date | null;
    createdAt: Date;
  }) {
    const form = (a.form ?? {}) as Record<string, any>;
    const m = (kind: 'phone' | 'idcard' | 'bankno' | 'email' | 'name', v: string) =>
      maskSensitiveField(kind, decryptSensitiveField(v));

    const accountValidation = (a.accountValidation ?? null) as Record<string, any> | null;
    const validation = accountValidation
      ? {
          ...accountValidation,
          account_name: accountValidation.account_name_encrypted
            ? this.wx.decryptResponseField(String(accountValidation.account_name_encrypted))
            : accountValidation.account_name || '',
          account_name_encrypted: undefined,
        }
      : null;

    return {
      id: a.id,
      businessCode: a.businessCode,
      wxApplymentId: a.applymentId,
      state: a.state,
      stateDesc: a.stateDesc,
      signUrl: a.signUrl,
      subMchid: a.subMchid,
      auditDetail: (a.auditDetail ?? null) as MerchantAuditDetailItem[] | null,
      accountValidation: validation,
      form: {
        subjectType: form.subjectType,
        contact: {
          contactName: m('name', form.contact?.contactName),
          mobilePhone: m('phone', form.contact?.mobilePhone),
          contactEmail: m('email', form.contact?.contactEmail),
        },
        subject: {
          licenseCopyUrl: form.subject?.licenseCopyUrl,
          licenseNumber: form.subject?.licenseNumber,
          merchantName: form.subject?.merchantName,
          legalPerson: form.subject?.legalPerson,
          licenseAddress: form.subject?.licenseAddress,
          periodBegin: form.subject?.periodBegin,
          periodEnd: form.subject?.periodEnd,
          idCardFrontUrl: form.subject?.idCardFrontUrl,
          idCardBackUrl: form.subject?.idCardBackUrl,
          idCardName: m('name', form.subject?.idCardName),
          idCardNumber: m('idcard', form.subject?.idCardNumber),
          idCardValidTime: form.subject?.idCardValidTime,
          uboList: (form.subject?.uboList || []).map((u: any) => ({
            idCardFrontUrl: u.idCardFrontUrl,
            idCardBackUrl: u.idCardBackUrl,
            name: m('name', u.name),
            idCardNumber: m('idcard', u.idCardNumber),
            validTime: u.validTime,
          })),
        },
        business: form.business,
        settlement: form.settlement,
        bank: {
          bankAccountType: form.bank?.bankAccountType,
          accountName: m('name', form.bank?.accountName),
          accountNumber: m('bankno', form.bank?.accountNumber),
          accountBank: form.bank?.accountBank,
          bankName: form.bank?.bankName,
        },
      },
      submittedAt: a.submittedAt,
      finishedAt: a.finishedAt,
      createdAt: a.createdAt,
    };
  }

  // ============================================
  // 状态同步（回调 + 查单兜底）
  // ============================================

  /**
   * 从 applyment.form 提炼连锁品牌分账 MERCHANT_ID 所需的商户全称。
   * 与 submitMyForm 组装的 apply4sub 表单口径一致：
   * - 企业：subject.merchantName = 营业执照上的商户全称（明文存储）；
   * - 个体户/小微：subject.merchantName 一般为营业执照名称或经营者姓名；若为空或填的是泛称「小微」
   *   （小微商户无字号），回退取 subject.idCardName（经营者证件姓名，AES 密文需解密），
   *   再回退 bank.accountName（结算开户名，AES 密文需解密）。
   */
  private resolveMerchantFullName(form: Record<string, any>): string | null {
    const subjectType = typeof form.subjectType === 'string' ? form.subjectType : '';
    const merchantName =
      typeof form.subject?.merchantName === 'string' ? form.subject.merchantName.trim() : '';
    const isEnterprise = subjectType === 'SUBJECT_TYPE_ENTERPRISE';
    if (merchantName && (isEnterprise || merchantName !== '小微')) return merchantName;

    const readName = (v: unknown): string => {
      if (typeof v !== 'string' || !v) return '';
      return (v.startsWith('v1.') ? decryptSensitiveField(v) : v).trim();
    };
    const idCardName = readName(form.subject?.idCardName);
    if (idCardName) return idCardName;
    const accountName = readName(form.bank?.accountName);
    if (accountName) return accountName;
    return merchantName || null;
  }

  /** 以微信查单为唯一真相源同步一张申请单，并镜像商户行 */
  async syncApplymentById(applymentRowId: string) {
    const row = await this.prisma.merchantApplyment.findUnique({
      where: { id: applymentRowId },
    });
    if (!row?.applymentId) return row;

    const resp = await this.wx.queryApplyment({ applymentId: row.applymentId });
    const state = String(resp.applyment_state || row.state);
    // 汇款验证 + 法人验证链接一并透出（account_name 是 RSA 密文，存原串展示层解）
    const accountValidationRaw =
      resp.account_validation || resp.legal_validation_url
        ? {
            ...(resp.account_validation || {}),
            legal_validation_url: resp.legal_validation_url || '',
            account_name_encrypted: resp.account_validation?.account_name || '',
            account_name: '',
          }
        : null;

    const updated = await this.prisma.merchantApplyment.update({
      where: { id: row.id },
      data: {
        state,
        stateDesc: resp.applyment_state_desc ? String(resp.applyment_state_desc) : row.stateDesc,
        signUrl: resp.sign_url ? String(resp.sign_url) : row.signUrl,
        signState: resp.sign_state ? String(resp.sign_state) : null,
        subMchid: resp.sub_mchid ? String(resp.sub_mchid) : row.subMchid,
        auditDetail: (resp.audit_detail as MerchantAuditDetailItem[]) ?? row.auditDetail,
        accountValidation: accountValidationRaw ?? row.accountValidation,
        finishedAt: state === 'FINISH' && !row.finishedAt ? new Date() : row.finishedAt,
      },
    });

    // 进件 FINISH 时自动回填商户全称（连锁品牌分账 MERCHANT_ID 必传）
    const merchantFullName =
      state === 'FINISH'
        ? this.resolveMerchantFullName((row.form ?? {}) as Record<string, any>)
        : null;

    await this.prisma.merchant.update({
      where: { id: row.merchantId },
      data: {
        applyState: state,
        signState: updated.signState,
        subMchid: updated.subMchid ?? undefined,
        ...(merchantFullName ? { merchantFullName } : {}),
      },
    });

    if (state !== row.state) {
      this.logger.log(`进件状态推进: ${row.businessCode} ${row.state} → ${state}`);
    }
    return updated;
  }

  /**
   * 微信进件状态回调（POST /api/merchants/wechat/applyment-notify）。
   * 解密资源 → 以查单为真相源同步（回调报文字段仅用于定位）。
   */
  async handleNotify(notification: {
    resource?: { ciphertext?: string; nonce?: string; associated_data?: string };
  }): Promise<void> {
    const resource = notification?.resource;
    if (!resource?.ciphertext) {
      this.logger.warn('进件回调缺少 resource.ciphertext，忽略');
      return;
    }
    const decrypted = this.wx.decryptNotifyResource(resource as any);
    const businessCode = (decrypted as any).business_code || (decrypted as any).out_request_no;
    const applymentId = (decrypted as any).applyment_id;

    const row = await this.prisma.merchantApplyment.findFirst({
      where: businessCode
        ? { businessCode: String(businessCode) }
        : { applymentId: Number(applymentId) },
    });
    if (!row) {
      this.logger.warn(
        `进件回调无法定位申请单: business_code=${businessCode}, applyment_id=${applymentId}`,
      );
      return;
    }
    await this.syncApplymentById(row.id);
  }

  /** 兜底 Cron：同步所有进行中的申请单（回调丢失时收敛状态） */
  async syncAllInflight(): Promise<number> {
    const rows = await this.prisma.merchantApplyment.findMany({
      where: {
        applymentId: { not: null },
        state: { notIn: ['DRAFT', 'FINISH', 'CANCELED', 'FROZEN', 'REJECTED'] },
      },
      select: { id: true },
    });
    let ok = 0;
    for (const row of rows) {
      try {
        await this.syncApplymentById(row.id);
        ok += 1;
      } catch (error: any) {
        this.logger.warn(`进件兜底同步失败: ${row.id}`, error.message);
      }
    }
    return ok;
  }

  /** 每 30 分钟兜底同步一轮；服务商未配置时静默跳过（本地环境常态） */
  @Cron(CronExpression.EVERY_30_MINUTES)
  async inflightSyncCron() {
    if (!this.wx.isReady()) return;
    const ok = await this.syncAllInflight();
    if (ok > 0) this.logger.log(`进件兜底同步完成: ${ok} 单`);
  }

  /** 服务商配置自检（admin 台账页顶部提示用） */
  wxSpReady(): boolean {
    return this.wx.isReady();
  }

  // ============================================
  // admin 端
  // ============================================

  async adminGetMany(params: {
    page?: number;
    pageSize?: number;
    search?: string;
    state?: string;
  }) {
    const page = params.page ?? 1;
    const pageSize = params.pageSize ?? 10;
    const merchantWhere: any = {};
    if (params.state) merchantWhere.applyState = params.state;
    if (params.search) {
      merchantWhere.OR = [
        { store: { name: { contains: params.search, mode: 'insensitive' } } },
        { dealer: { name: { contains: params.search, mode: 'insensitive' } } },
        { merchantShortname: { contains: params.search, mode: 'insensitive' } },
      ];
    }

    const [items, total] = await Promise.all([
      this.prisma.merchant.findMany({
        where: merchantWhere,
        include: {
          store: { select: { id: true, name: true, code: true } },
          dealer: { select: { id: true, name: true, level: true } },
          applyments: { orderBy: { createdAt: 'desc' }, take: 1 },
        },
        skip: (page - 1) * pageSize,
        take: pageSize,
        orderBy: { updatedAt: 'desc' },
      }),
      this.prisma.merchant.count({ where: merchantWhere }),
    ]);
    return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
  }

  async adminGetOne(id: string) {
    const merchant = await this.prisma.merchant.findUnique({
      where: { id },
      include: {
        store: { select: { id: true, name: true, code: true, address: true, phone: true } },
        dealer: { select: { id: true, name: true, level: true, contact: true, phone: true } },
        applyments: { orderBy: { createdAt: 'desc' } },
      },
    });
    if (!merchant) throw new ValidationException('商户不存在');
    return {
      ...merchant,
      applyments: merchant.applyments.map((a) => this.toMaskedView(a as any)),
    };
  }

  /** admin 手动触发查单同步 */
  async adminSync(merchantId: string) {
    const merchant = await this.prisma.merchant.findUnique({ where: { id: merchantId } });
    if (!merchant?.activeApplymentId) throw new ValidationException('该商户没有申请单');
    return this.syncApplymentById(merchant.activeApplymentId);
  }

  /** 绑定弹窗候选：未删除门店 + 启用经销商（仅 id/name 等最小字段） */
  async adminListBindCandidates() {
    const [stores, dealers] = await Promise.all([
      this.prisma.store.findMany({
        where: { deletedAt: null },
        select: { id: true, name: true, code: true },
        orderBy: { name: 'asc' },
        take: 500,
      }),
      this.prisma.dealer.findMany({
        where: { isActive: true },
        select: { id: true, name: true, level: true },
        orderBy: { name: 'asc' },
        take: 500,
      }),
    ]);
    return { stores, dealers };
  }

  /**
   * 按经销商外部 ID（一物一码中台 externalId）查询本地经销商及其特约商户信息（脱敏只读）。
   * 找不到本地经销商返回 null；经销商存在但未绑定商户时 merchant 为 null。
   * merchant 字段与 store.getDetail 的商户视图同口径。
   */
  async adminGetDealerOwnerMerchant(dealerExternalId: number) {
    const dealer = await this.prisma.dealer.findUnique({
      where: { externalId: dealerExternalId },
      select: { id: true },
    });
    if (!dealer) return null;
    const merchant = await this.prisma.merchant.findFirst({
      where: { dealerId: dealer.id },
      select: {
        id: true,
        ownerType: true,
        merchantShortname: true,
        merchantFullName: true,
        subMchid: true,
        applyState: true,
        signState: true,
        profitSharingStatus: true,
        brandStoreJoined: true,
        isDirectOperated: true,
        bindSource: true,
        updatedAt: true,
      },
    });
    return { dealerId: dealer.id, merchant };
  }

  /** 已有进行中的进件申请单（非终态）时拦截手工绑定，避免同主体重复进件 */
  private async assertNoInflightApplyment(
    merchant: { activeApplymentId: string | null } | null,
    ownerLabel: string,
  ) {
    if (!merchant?.activeApplymentId) return;
    const applyment = await this.prisma.merchantApplyment.findUnique({
      where: { id: merchant.activeApplymentId },
    });
    if (!applyment) return;
    const closedStates = [...MERCHANT_TERMINAL_STATES, 'REJECTED'];
    if (!closedStates.includes(applyment.state)) {
      throw new ValidationException(
        `该${ownerLabel}已有进行中的进件申请单（状态：${applyment.state}），请先等待微信审核结果或作废后，再手工绑定已有商户号`,
      );
    }
  }

  /**
   * 管理端手工绑定已有特约商户（跨品牌复用 / 已有商户号）或标记直营店。
   * - 跨品牌复用：同一营业执照只进件一次，这里直接绑定已有 sub_mchid，不走 apply4sub；
   * - 直营店（仅 STORE）：共用品牌商户号，清空 sub_mchid 与分账状态。
   */
  async adminBindExisting(input: MerchantManualBindInput) {
    const ownerType = input.ownerType;
    const isDirect = Boolean(input.isDirectOperated);
    if (isDirect && ownerType !== 'STORE') {
      throw new ValidationException('直营店仅支持门店主体');
    }

    let storeId: string | undefined;
    let dealerId: string | undefined;
    let existing: Awaited<ReturnType<typeof this.prisma.merchant.findFirst>> = null;
    if (ownerType === 'STORE') {
      storeId = (input.storeId || '').trim();
      if (!storeId) throw new ValidationException('请选择要绑定的门店');
      const store = await this.prisma.store.findFirst({
        where: { id: storeId, deletedAt: null },
      });
      if (!store) throw new ValidationException('门店不存在或已删除');
      existing = await this.prisma.merchant.findFirst({ where: { storeId } });
      await this.assertNoInflightApplyment(existing, '门店');
    } else {
      dealerId = (input.dealerId || '').trim();
      if (!dealerId) throw new ValidationException('请选择要绑定的经销商');
      const dealer = await this.prisma.dealer.findUnique({ where: { id: dealerId } });
      if (!dealer) throw new ValidationException('经销商不存在');
      existing = await this.prisma.merchant.findFirst({ where: { dealerId } });
      await this.assertNoInflightApplyment(existing, '经销商');
    }

    const where = ownerType === 'STORE' ? { storeId: storeId! } : { dealerId: dealerId! };
    const ownerCreate =
      ownerType === 'STORE'
        ? { ownerType: 'STORE' as const, storeId: storeId! }
        : { ownerType: 'DEALER' as const, dealerId: dealerId! };
    const merchantShortname = input.merchantShortname?.trim();

    if (isDirect) {
      const data = {
        isDirectOperated: true,
        bindSource: 'MANUAL_BIND',
        subMchid: null,
        brandStoreJoined: false,
        profitSharingStatus: 'NONE',
        merchantFullName: input.merchantFullName?.trim() || null,
        ...(merchantShortname !== undefined
          ? { merchantShortname: merchantShortname || null }
          : {}),
      };
      return this.prisma.merchant.upsert({
        where,
        create: { ...ownerCreate, ...data },
        update: data,
      });
    }

    const subMchid = (input.subMchid || '').trim();
    if (!subMchid || !/^\d+$/.test(subMchid)) {
      throw new ValidationException('请填写纯数字的特约商户号（sub_mchid）');
    }
    const merchantFullName = (input.merchantFullName || '').trim();
    if (!merchantFullName) {
      throw new ValidationException('请填写商户全称（连锁品牌分账 MERCHANT_ID 必传）');
    }
    const subMchidChanged = !existing?.subMchid || existing.subMchid !== subMchid;
    const data = {
      subMchid,
      merchantFullName,
      bindSource: 'MANUAL_BIND',
      applyState: 'FINISH',
      signState: 'SIGNED',
      isDirectOperated: false,
      brandStoreJoined: ownerType === 'STORE' ? Boolean(input.brandStoreJoined) : false,
      ...(merchantShortname !== undefined ? { merchantShortname: merchantShortname || null } : {}),
      ...(subMchidChanged ? { profitSharingStatus: 'NONE' } : {}),
    };
    return this.prisma.merchant.upsert({
      where,
      create: { ...ownerCreate, ...data },
      update: data,
    });
  }

  /** 标记/取消门店已通过微信支付「连锁品牌工具箱」加入本品牌（仅 STORE 且非直营、已有 subMchid） */
  async adminSetBrandStoreJoined(merchantId: string, joined: boolean) {
    const merchant = await this.prisma.merchant.findUnique({ where: { id: merchantId } });
    if (!merchant) throw new ValidationException('商户不存在');
    if (merchant.ownerType !== 'STORE') {
      throw new ValidationException('仅门店商户支持标记连锁品牌工具箱入品牌');
    }
    if (merchant.isDirectOperated) {
      throw new ValidationException('品牌直营店共用品牌商户号，无需标记入品牌');
    }
    if (!merchant.subMchid) {
      throw new ValidationException('该商户尚未绑定特约商户号，无法标记入品牌');
    }
    return this.prisma.merchant.update({
      where: { id: merchantId },
      data: { brandStoreJoined: joined },
    });
  }

  /** 是否开启连锁品牌分账（WX_PAY_BRAND_SHARING_ENABLED，默认 false = 普通服务商分账） */
  private isBrandSharingEnabled(): boolean {
    const raw = this.settings.get('WX_PAY_BRAND_SHARING_ENABLED');
    if (raw == null) return false;
    const v = String(raw).trim().toLowerCase();
    return v === 'true' || v === '1';
  }

  /**
   * 添加分账接收方（按 WX_PAY_BRAND_SHARING_ENABLED 分支）：
   *   - 普通服务商分账（默认）：POST /v3/profitsharing/receivers/add，sub_mchid=WX_PAY_SUB_MCH_ID、
   *     appid=WX_PAY_APP_ID，name RSA 加密 + Wechatpay-Serial，relation_type 11 枚举，
   *     不检查连锁品牌工具箱/入品牌标记；
   *   - 连锁品牌分账：POST /v3/brand/profitsharing/receivers/add（品牌主商户号维度，保持现状）。
   */
  async adminAddReceiver(
    merchantId: string,
    relationType?: BrandProfitSharingRelationType | StandardProfitSharingRelationType,
    customRelation?: string,
  ) {
    const merchant = await this.prisma.merchant.findUnique({ where: { id: merchantId } });
    if (!merchant) throw new ValidationException('商户不存在');
    if (merchant.isDirectOperated) {
      throw new ValidationException('品牌直营店共用品牌商户号，无需添加分账接收方');
    }
    if (!merchant.subMchid) {
      throw new ValidationException('该商户尚未绑定特约商户号，无法添加分账接收方');
    }
    const merchantFullName = (merchant.merchantFullName || '').trim();
    if (!merchantFullName) {
      throw new ValidationException('该商户缺少商户全称（merchantFullName），请先在台账补全');
    }
    const appid = (this.settings.get('WX_PAY_APP_ID') || '').trim();
    if (!appid) {
      throw new ValidationException('未配置品牌小程序 AppID（WX_PAY_APP_ID），无法添加分账接收方');
    }

    if (!this.isBrandSharingEnabled()) {
      const subMchid = (this.settings.get('WX_PAY_SUB_MCH_ID') || '').trim();
      if (!subMchid) {
        throw new ValidationException(
          '未配置收款子商户号（WX_PAY_SUB_MCH_ID），请先在管理后台「平台参数 → 微信支付」配置',
        );
      }
      const candidateRelation =
        relationType ?? (merchant.ownerType === 'DEALER' ? 'DISTRIBUTOR' : 'STORE');
      if (
        !(STANDARD_PROFIT_SHARING_RELATION_TYPES as readonly string[]).includes(candidateRelation)
      ) {
        throw new ValidationException(
          `普通服务商分账不支持的关系类型：${candidateRelation}（可选：${STANDARD_PROFIT_SHARING_RELATION_TYPES.join(' / ')}）`,
        );
      }
      const resolvedRelation = candidateRelation as StandardProfitSharingRelationType;
      const custom = (customRelation || '').trim();
      if (resolvedRelation === 'CUSTOM' && !custom) {
        throw new ValidationException(
          '关系类型选择 CUSTOM 时必须填写自定义关系（custom_relation）',
        );
      }
      await this.wx.addStandardProfitSharingReceiver({
        subMchid,
        appid,
        account: merchant.subMchid,
        name: merchantFullName,
        relationType: resolvedRelation,
        ...(resolvedRelation === 'CUSTOM' ? { customRelation: custom } : {}),
      });
      return this.prisma.merchant.update({
        where: { id: merchantId },
        data: { profitSharingStatus: 'RECEIVER_ADDED' },
      });
    }

    if (merchant.ownerType === 'STORE' && merchant.brandStoreJoined) {
      throw new ValidationException(
        '该门店已通过连锁品牌工具箱加入品牌，品牌可直接向其分账，无需重复添加接收方',
      );
    }
    const brandMchid = (this.settings.get('WX_PAY_SUB_MCH_ID') || '').trim();
    if (!brandMchid) {
      throw new ValidationException(
        '未配置品牌主商户号（WX_PAY_SUB_MCH_ID），请先在管理后台「平台参数 → 微信支付」配置',
      );
    }
    const candidateRelation =
      relationType ?? (merchant.ownerType === 'DEALER' ? 'DISTRIBUTOR' : 'OTHERS');
    if (!(BRAND_PROFIT_SHARING_RELATION_TYPES as readonly string[]).includes(candidateRelation)) {
      throw new ValidationException(
        `连锁品牌分账不支持的关系类型：${candidateRelation}（可选：${BRAND_PROFIT_SHARING_RELATION_TYPES.join(' / ')}）`,
      );
    }
    const resolvedRelation = candidateRelation as BrandProfitSharingRelationType;
    await this.wx.addBrandProfitSharingReceiver({
      brandMchid,
      appid,
      account: merchant.subMchid,
      name: merchantFullName,
      relationType: resolvedRelation,
    });
    return this.prisma.merchant.update({
      where: { id: merchantId },
      data: { profitSharingStatus: 'RECEIVER_ADDED' },
    });
  }
}

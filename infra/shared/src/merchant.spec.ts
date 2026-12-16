import { describe, expect, it } from 'vitest';
import {
  BrandProfitSharingRelationTypeSchema,
  MerchantApplymentDraftSchema,
  MerchantApplymentFormSchema,
  MerchantBindSourceSchema,
  MerchantManualBindSchema,
  MerchantUboSchema,
} from './merchant.js';

describe('MerchantApplymentDraftSchema', () => {
  it('接受仅填写第 1 步（省略其余分节）的分步草稿并补齐默认值', () => {
    const parsed = MerchantApplymentDraftSchema.parse({
      subjectType: 'SUBJECT_TYPE_INDIVIDUAL',
      contact: {
        contactName: '张三',
        mobilePhone: '13800138000',
      },
    });

    expect(parsed).toEqual({
      subjectType: 'SUBJECT_TYPE_INDIVIDUAL',
      contact: {
        contactName: '张三',
        mobilePhone: '13800138000',
        contactEmail: '',
      },
      subject: {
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
      },
      business: {
        merchantShortname: '',
        servicePhone: '',
        miniProgramPics: [],
      },
      settlement: {
        settlementId: '',
        qualificationType: '',
      },
      bank: {
        bankAccountType: 'BANK_ACCOUNT_TYPE_PERSONAL',
        accountName: '',
        accountNumber: '',
        accountBank: '',
        bankName: '',
      },
    });
  });

  it('接受仅提供 subjectType（所有子分节均省略）与部分受益人字段的草稿', () => {
    const parsed = MerchantApplymentDraftSchema.parse({
      subjectType: 'SUBJECT_TYPE_ENTERPRISE',
      subject: {
        merchantName: '罗丽芬美业有限公司',
        uboList: [{ name: '李四' }],
      },
    });

    expect(parsed.subjectType).toBe('SUBJECT_TYPE_ENTERPRISE');
    expect(parsed.subject.merchantName).toBe('罗丽芬美业有限公司');
    expect(parsed.subject.uboList).toEqual([
      {
        idCardFrontUrl: '',
        idCardBackUrl: '',
        name: '李四',
        idCardNumber: '',
        validTime: '',
      },
    ]);
    // 企业草稿允许暂未填写对公账户或受益人完整信息（完整性由 submitMyForm 校验兜底）
    expect(parsed.bank.bankAccountType).toBe('BANK_ACCOUNT_TYPE_PERSONAL');
  });

  it('拒绝非法 subjectType、非法 bankAccountType、非对象分节', () => {
    expect(
      MerchantApplymentDraftSchema.safeParse({
        subjectType: 'SUBJECT_TYPE_MICRO',
      }).success,
    ).toBe(false);

    expect(MerchantApplymentDraftSchema.safeParse({}).success).toBe(false);

    expect(
      MerchantApplymentDraftSchema.safeParse({
        subjectType: 'SUBJECT_TYPE_INDIVIDUAL',
        bank: { bankAccountType: 'BANK_ACCOUNT_TYPE_UNKNOWN' },
      }).success,
    ).toBe(false);

    expect(
      MerchantApplymentDraftSchema.safeParse({
        subjectType: 'SUBJECT_TYPE_INDIVIDUAL',
        contact: 'not-an-object',
      }).success,
    ).toBe(false);

    expect(
      MerchantApplymentDraftSchema.safeParse({
        subjectType: 'SUBJECT_TYPE_INDIVIDUAL',
        settlement: null,
      }).success,
    ).toBe(false);
  });

  it('拒绝超长 uboList（>4）与超长 miniProgramPics（>5）', () => {
    expect(
      MerchantApplymentDraftSchema.safeParse({
        subjectType: 'SUBJECT_TYPE_ENTERPRISE',
        subject: {
          uboList: [{}, {}, {}, {}, {}],
        },
      }).success,
    ).toBe(false);

    expect(
      MerchantApplymentDraftSchema.safeParse({
        subjectType: 'SUBJECT_TYPE_INDIVIDUAL',
        business: {
          miniProgramPics: ['1', '2', '3', '4', '5', '6'],
        },
      }).success,
    ).toBe(false);
  });

  it('字段集与 MerchantApplymentFormSchema 完全对齐（无遗漏）', () => {
    const formShape = MerchantApplymentFormSchema.shape;
    const draftShape = MerchantApplymentDraftSchema.shape;

    expect(Object.keys(draftShape).sort()).toEqual(Object.keys(formShape).sort());
    expect(Object.keys(draftShape.contact.unwrap().shape).sort()).toEqual(
      Object.keys(formShape.contact.shape).sort(),
    );
    expect(Object.keys(draftShape.subject.unwrap().shape).sort()).toEqual(
      Object.keys(formShape.subject.shape).sort(),
    );
    expect(Object.keys(draftShape.business.unwrap().shape).sort()).toEqual(
      Object.keys(formShape.business.shape).sort(),
    );
    expect(Object.keys(draftShape.settlement.unwrap().shape).sort()).toEqual(
      Object.keys(formShape.settlement.shape).sort(),
    );
    expect(Object.keys(draftShape.bank.unwrap().shape).sort()).toEqual(
      Object.keys(formShape.bank.shape).sort(),
    );

    const draftUboItemShape = draftShape.subject.unwrap().shape.uboList.unwrap().element.shape;
    expect(Object.keys(draftUboItemShape).sort()).toEqual(
      Object.keys(MerchantUboSchema.shape).sort(),
    );
  });
});

describe('BrandProfitSharingRelationTypeSchema', () => {
  it('接受连锁品牌分账官方 6 枚举', () => {
    for (const value of [
      'SUPPLIER',
      'DISTRIBUTOR',
      'SERVICE_PROVIDER',
      'PLATFORM',
      'STAFF',
      'OTHERS',
    ]) {
      expect(BrandProfitSharingRelationTypeSchema.parse(value)).toBe(value);
    }
  });

  it('拒绝旧普通分账枚举与其他非法值', () => {
    for (const value of ['HEADQUARTER', 'BRAND', 'PARTNER', 'DEALER', '']) {
      expect(BrandProfitSharingRelationTypeSchema.safeParse(value).success).toBe(false);
    }
  });
});

describe('MerchantBindSourceSchema', () => {
  it('仅接受 APPLY4SUB 与 MANUAL_BIND', () => {
    expect(MerchantBindSourceSchema.parse('APPLY4SUB')).toBe('APPLY4SUB');
    expect(MerchantBindSourceSchema.parse('MANUAL_BIND')).toBe('MANUAL_BIND');
    expect(MerchantBindSourceSchema.safeParse('MANUAL').success).toBe(false);
  });
});

describe('MerchantManualBindSchema', () => {
  it('接受非直营门店手工绑定：subMchid 与商户全称必填，isDirectOperated 默认 false', () => {
    const parsed = MerchantManualBindSchema.parse({
      ownerType: 'STORE',
      storeId: 'store-1',
      subMchid: '1900000900',
      merchantFullName: '厦门罗丽芬美容店',
      brandStoreJoined: true,
    });
    expect(parsed).toEqual({
      ownerType: 'STORE',
      storeId: 'store-1',
      subMchid: '1900000900',
      merchantFullName: '厦门罗丽芬美容店',
      brandStoreJoined: true,
      isDirectOperated: false,
    });
  });

  it('接受经销商手工绑定（dealerId）', () => {
    const parsed = MerchantManualBindSchema.parse({
      ownerType: 'DEALER',
      dealerId: 'dealer-1',
      subMchid: '1900000901',
      merchantFullName: '厦门经销商有限公司',
    });
    expect(parsed.ownerType).toBe('DEALER');
    expect(parsed.dealerId).toBe('dealer-1');
  });

  it('直营店仅允许 STORE，且允许省略 subMchid / merchantFullName', () => {
    const parsed = MerchantManualBindSchema.parse({
      ownerType: 'STORE',
      storeId: 'store-1',
      isDirectOperated: true,
    });
    expect(parsed.isDirectOperated).toBe(true);

    const dealerDirect = MerchantManualBindSchema.safeParse({
      ownerType: 'DEALER',
      dealerId: 'dealer-1',
      isDirectOperated: true,
    });
    expect(dealerDirect.success).toBe(false);
  });

  it('拦截缺失主体 ID、非直营缺商户号/全称', () => {
    expect(
      MerchantManualBindSchema.safeParse({
        ownerType: 'STORE',
        subMchid: '1900000900',
        merchantFullName: '某门店',
      }).success,
    ).toBe(false);

    expect(
      MerchantManualBindSchema.safeParse({
        ownerType: 'DEALER',
        subMchid: '1900000900',
        merchantFullName: '某经销商',
      }).success,
    ).toBe(false);

    expect(
      MerchantManualBindSchema.safeParse({
        ownerType: 'STORE',
        storeId: 'store-1',
        merchantFullName: '厦门罗丽芬美容店',
      }).success,
    ).toBe(false);

    expect(
      MerchantManualBindSchema.safeParse({
        ownerType: 'STORE',
        storeId: 'store-1',
        subMchid: '1900000900',
        merchantFullName: '   ',
      }).success,
    ).toBe(false);
  });
});

import { describe, expect, it } from 'vitest';
import {
  MerchantApplymentDraftSchema,
  MerchantApplymentFormSchema,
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

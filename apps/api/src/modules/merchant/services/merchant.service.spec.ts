import { describe, expect, it, vi } from 'vitest';
import type { MerchantApplymentForm } from '@meiliclub/shared';
import { ValidationException } from '../../../core/exceptions';
import type { StaffIdentity } from '../../staff/staff.tokens';
import { MerchantService } from './merchant.service';
import { decryptSensitiveField } from './sensitive-crypto.util';

const STORE_STAFF: StaffIdentity = {
  accountId: 'staff-1',
  staffExtId: 2001,
  scope: 'STORE',
  dealerId: 1001,
  name: '张店长',
  identities: [],
};

function buildCompleteIndividualForm(
  overrides: Partial<MerchantApplymentForm> = {},
): MerchantApplymentForm {
  return {
    subjectType: 'SUBJECT_TYPE_INDIVIDUAL',
    contact: {
      contactName: '张三',
      mobilePhone: '13800138000',
      contactEmail: 'zhangsan@example.com',
    },
    subject: {
      licenseCopyUrl: 'https://cdn.example.com/merchant-apply/license.jpg',
      licenseNumber: '92350200MA31ABCD1X',
      merchantName: '厦门罗丽芬美容店',
      legalPerson: '张三',
      licenseAddress: '福建省厦门市思明区软件园二期 1 号楼',
      periodBegin: '2020-01-01',
      periodEnd: '长期',
      idCardFrontUrl: 'https://cdn.example.com/merchant-apply/id-front.jpg',
      idCardBackUrl: 'https://cdn.example.com/merchant-apply/id-back.jpg',
      idCardName: '张三',
      idCardNumber: '350203199001011234',
      idCardValidTime: '2030-01-01',
      uboList: [],
    },
    business: {
      merchantShortname: '罗丽芬思明店',
      servicePhone: '4008001234',
      miniProgramPics: ['https://cdn.example.com/merchant-apply/mp-home.jpg'],
    },
    settlement: {
      settlementId: '719',
      qualificationType: '零售/美妆护肤',
    },
    bank: {
      bankAccountType: 'BANK_ACCOUNT_TYPE_PERSONAL',
      accountName: '张三',
      accountNumber: '6222021234567890123',
      accountBank: '工商银行',
      bankName: '中国工商银行厦门软件园支行',
    },
    ...overrides,
  };
}

function createHarness() {
  let merchantRow: any = null;
  const applymentMap = new Map<string, any>();
  let seq = 0;

  const prisma: any = {
    store: {
      findFirst: vi.fn(async () => ({ id: 'store-1', externalId: 1001, name: '思明门店' })),
    },
    dealer: {
      findUnique: vi.fn(async () => null),
    },
    merchant: {
      findFirst: vi.fn(async () => merchantRow),
      create: vi.fn(async ({ data }: any) => {
        merchantRow = {
          id: 'merchant-1',
          activeApplymentId: null,
          applyState: null,
          ...data,
        };
        return merchantRow;
      }),
      update: vi.fn(async ({ data }: any) => {
        merchantRow = { ...merchantRow, ...data };
        return merchantRow;
      }),
    },
    merchantApplyment: {
      findUnique: vi.fn(async ({ where }: any) => applymentMap.get(where.id) ?? null),
      create: vi.fn(async ({ data }: any) => {
        seq += 1;
        const row = {
          id: `apply-${seq}`,
          applymentId: null,
          stateDesc: null,
          signUrl: null,
          signState: null,
          subMchid: null,
          auditDetail: null,
          accountValidation: null,
          mediaRefs: null,
          submittedAt: null,
          finishedAt: null,
          createdAt: new Date(),
          ...data,
        };
        applymentMap.set(row.id, row);
        return row;
      }),
      update: vi.fn(async ({ where, data }: any) => {
        const existing = applymentMap.get(where.id);
        const updated = { ...existing, ...data };
        applymentMap.set(where.id, updated);
        return updated;
      }),
    },
  };

  const settingsMap: Record<string, string> = {
    WX_PAY_SP_MCH_ID: '1900000001',
    WX_PAY_APP_ID: 'wx1234567890abcdef',
    MERCHANT_SETTLEMENT_ID: '719',
    MERCHANT_QUALIFICATION_TYPE: '零售/美妆护肤',
  };
  const settings: any = {
    get: vi.fn((key: string) => settingsMap[key] ?? ''),
  };

  const fileStorage: any = {
    readFile: vi.fn(async () => Buffer.from('fake-image-bytes')),
  };

  const wx: any = {
    uploadImage: vi.fn(async ({ filename }: { filename: string }) => ({
      mediaId: `MEDIA_${filename}`,
    })),
    getSensitiveSerial: vi.fn(() => 'PUB_KEY_ID_TEST_001'),
    encryptSensitive: vi.fn((plaintext: string) => ({
      ciphertext: `RSA(${plaintext})`,
      serial: 'PUB_KEY_ID_TEST_001',
    })),
    submitApplyment: vi.fn(async () => ({ applymentId: 200000123456 })),
  };

  const service = new MerchantService(prisma, settings, fileStorage, wx);
  return {
    service,
    prisma,
    settings,
    fileStorage,
    wx,
    getApplyment: (id: string) => applymentMap.get(id),
    setApplymentForm: (id: string, form: Record<string, any>) => {
      const row = applymentMap.get(id);
      applymentMap.set(id, { ...row, form });
    },
  };
}

describe('MerchantService 草稿宽松保存与提交前解密校验', () => {
  it('saveMyForm 允许保存仅填第 1 步（其余分节省略）的不完整草稿并加密已有敏感字段', async () => {
    const { service, getApplyment } = createHarness();

    const { applymentId } = await service.saveMyForm(STORE_STAFF, {
      subjectType: 'SUBJECT_TYPE_INDIVIDUAL',
      contact: {
        contactName: '张三',
        mobilePhone: '13800138000',
        contactEmail: '',
      },
    });

    const saved = getApplyment(applymentId);
    expect(saved.state).toBe('DRAFT');
    // 已填敏感字段应以 AES-256-GCM 密文落库且可解回明文
    expect(saved.form.contact.contactName).toMatch(/^v1\./);
    expect(saved.form.contact.mobilePhone).toMatch(/^v1\./);
    expect(decryptSensitiveField(saved.form.contact.contactName)).toBe('张三');
    expect(decryptSensitiveField(saved.form.contact.mobilePhone)).toBe('13800138000');
    // 未填敏感字段保持空串，不写入无效密文
    expect(saved.form.contact.contactEmail).toBe('');
    expect(saved.form.subject.idCardName).toBe('');
    expect(saved.form.subject.idCardNumber).toBe('');
    expect(saved.form.bank.accountName).toBe('');
    expect(saved.form.bank.accountNumber).toBe('');
    // 缺省分节自动补齐默认值
    expect(saved.form.bank.bankAccountType).toBe('BANK_ACCOUNT_TYPE_PERSONAL');
    expect(saved.form.business.miniProgramPics).toEqual([]);
  });

  it('saveMyForm 后续步骤回传掩码（含 *）或空串时沿用已存密文，不破坏前序步骤敏感字段', async () => {
    const { service, getApplyment } = createHarness();

    const { applymentId } = await service.saveMyForm(STORE_STAFF, {
      subjectType: 'SUBJECT_TYPE_INDIVIDUAL',
      contact: {
        contactName: '张三',
        mobilePhone: '13800138000',
        contactEmail: 'zhangsan@example.com',
      },
    });
    const firstForm = getApplyment(applymentId).form;

    // 第 2 步保存：前端回传脱敏占位值，并新填主体证件敏感字段
    await service.saveMyForm(STORE_STAFF, {
      subjectType: 'SUBJECT_TYPE_INDIVIDUAL',
      contact: {
        contactName: '张**',
        mobilePhone: '138****8000',
        contactEmail: '',
      },
      subject: {
        idCardName: '张三',
        idCardNumber: '350203199001011234',
      },
    });

    const updatedForm = getApplyment(applymentId).form;
    expect(updatedForm.contact.contactName).toBe(firstForm.contact.contactName);
    expect(updatedForm.contact.mobilePhone).toBe(firstForm.contact.mobilePhone);
    expect(updatedForm.contact.contactEmail).toBe(firstForm.contact.contactEmail);
    expect(decryptSensitiveField(updatedForm.subject.idCardName)).toBe('张三');
    expect(decryptSensitiveField(updatedForm.subject.idCardNumber)).toBe('350203199001011234');
  });

  it('saveMyForm 遇到结构非法输入时抛出 ValidationException 且不写库', async () => {
    const { service, prisma } = createHarness();

    await expect(
      service.saveMyForm(STORE_STAFF, { subjectType: 'INVALID_TYPE' }),
    ).rejects.toThrowError(new ValidationException('表单结构不合法，请刷新后重试'));

    await expect(
      service.saveMyForm(STORE_STAFF, {
        subjectType: 'SUBJECT_TYPE_INDIVIDUAL',
        contact: 'bad-shape',
      }),
    ).rejects.toThrowError(ValidationException);

    await expect(
      service.saveMyForm(STORE_STAFF, {
        subjectType: 'SUBJECT_TYPE_INDIVIDUAL',
        business: { miniProgramPics: ['1', '2', '3', '4', '5', '6'] },
      }),
    ).rejects.toThrowError(ValidationException);

    expect(prisma.merchantApplyment.create).not.toHaveBeenCalled();
  });

  it('submitMyForm 对不完整草稿在解密后触发完整 schema 拒绝并返回具体错误提示（不调微信接口）', async () => {
    const { service, wx } = createHarness();

    await service.saveMyForm(STORE_STAFF, {
      subjectType: 'SUBJECT_TYPE_INDIVIDUAL',
      contact: {
        contactName: '张三',
        mobilePhone: '13800138000',
      },
    });

    let thrown: unknown;
    try {
      await service.submitMyForm(STORE_STAFF);
    } catch (err) {
      thrown = err;
    }

    expect(thrown).toBeInstanceOf(ValidationException);
    const message = (thrown as Error).message;
    expect(message).toContain('邮箱格式不正确');
    expect(message).toContain('请上传营业执照照片');
    expect(message).toContain('请上传品牌小程序页面截图');
    expect(message).toContain('请填写开户名称');
    expect(wx.uploadImage).not.toHaveBeenCalled();
    expect(wx.getSensitiveSerial).not.toHaveBeenCalled();
    expect(wx.encryptSensitive).not.toHaveBeenCalled();
    expect(wx.submitApplyment).not.toHaveBeenCalled();
  });

  it('submitMyForm 遇到无法解密的损坏密文时不抛底层加密异常，而是触发对应字段校验提示', async () => {
    const { service, wx, setApplymentForm } = createHarness();

    const { applymentId } = await service.saveMyForm(STORE_STAFF, buildCompleteIndividualForm());
    const stored = (await service.getMyApplyment(STORE_STAFF))!;
    expect(stored.form.contact.mobilePhone).toBe('138****8000');

    // 破坏手机号密文（例如密钥变更或字段损坏）
    setApplymentForm(applymentId, {
      ...buildCompleteIndividualForm(),
      contact: {
        contactName: 'v1.bad.cipher.tag',
        mobilePhone: 'v1.bad.cipher.tag',
        contactEmail: 'v1.bad.cipher.tag',
      },
    });

    await expect(service.submitMyForm(STORE_STAFF)).rejects.toThrowError(/手机号格式不正确/);
    expect(wx.submitApplyment).not.toHaveBeenCalled();
  });

  it('submitMyForm 对企业主体草稿校验对公账户与受益人必填（superRefine 生效）', async () => {
    const { service, wx } = createHarness();

    const enterpriseIncomplete = buildCompleteIndividualForm({
      subjectType: 'SUBJECT_TYPE_ENTERPRISE',
    });
    await service.saveMyForm(STORE_STAFF, enterpriseIncomplete);

    let thrown: unknown;
    try {
      await service.submitMyForm(STORE_STAFF);
    } catch (err) {
      thrown = err;
    }

    expect(thrown).toBeInstanceOf(ValidationException);
    expect((thrown as Error).message).toContain('企业主体必须使用对公账户');
    expect((thrown as Error).message).toContain('企业主体至少填写 1 位最终受益人');
    expect(wx.submitApplyment).not.toHaveBeenCalled();
  });

  it('submitMyForm 对已完整加密落库的个体户草稿解密校验通过，且以明文送微信侧 RSA 加密并提交', async () => {
    const { service, wx, getApplyment } = createHarness();
    const fullForm = buildCompleteIndividualForm();

    const { applymentId } = await service.saveMyForm(STORE_STAFF, fullForm);
    // 确认落库已是 AES 密文
    expect(getApplyment(applymentId).form.contact.contactName).toMatch(/^v1\./);

    const res = await service.submitMyForm(STORE_STAFF);

    expect(res).toEqual({ applymentId, wxApplymentId: 200000123456 });
    expect(wx.uploadImage).toHaveBeenCalledTimes(4);
    expect(wx.submitApplyment).toHaveBeenCalledTimes(1);

    // 关键断言：微信侧加密收到的一定是解密后的明文，绝不是库里的 v1.* AES 密文
    const encryptedInputs = wx.encryptSensitive.mock.calls.map((c: [string]) => c[0]);
    expect(encryptedInputs).toEqual([
      '张三',
      '13800138000',
      'zhangsan@example.com',
      '张三',
      '350203199001011234',
      '张三',
      '6222021234567890123',
    ]);
    for (const val of encryptedInputs) {
      expect(val).not.toMatch(/^v1\./);
    }

    // 提交后状态推进为 CHECKING，且 DB 中 form 仍保持 AES 密文不落明文
    const after = getApplyment(applymentId);
    expect(after.state).toBe('CHECKING');
    expect(after.applymentId).toBe(200000123456);
    expect(after.form.contact.contactName).toMatch(/^v1\./);
  });

  it('submitMyForm 对完整企业主体（含受益人）草稿解密 UBO 敏感字段后正常提交', async () => {
    const { service, wx } = createHarness();
    const base = buildCompleteIndividualForm();
    const enterpriseForm: MerchantApplymentForm = {
      ...base,
      subjectType: 'SUBJECT_TYPE_ENTERPRISE',
      subject: {
        ...base.subject,
        uboList: [
          {
            idCardFrontUrl: 'https://cdn.example.com/merchant-apply/ubo-front.jpg',
            idCardBackUrl: 'https://cdn.example.com/merchant-apply/ubo-back.jpg',
            name: '李四',
            idCardNumber: '350203198805054321',
            validTime: '2035-05-05',
          },
        ],
      },
      bank: {
        ...base.bank,
        bankAccountType: 'BANK_ACCOUNT_TYPE_CORPORATE',
        accountName: '厦门罗丽芬美业有限公司',
      },
    };

    await service.saveMyForm(STORE_STAFF, enterpriseForm);
    await service.submitMyForm(STORE_STAFF);

    expect(wx.uploadImage).toHaveBeenCalledTimes(6);
    const submitBody = wx.submitApplyment.mock.calls[0][0].body;
    expect(submitBody.subject_info.ubo_info_list).toEqual([
      {
        ubo_id_doc_type: 'ID_CARD',
        ubo_id_doc_copy: 'MEDIA_apply-ubo_0_front-ubo-front.jpg',
        ubo_id_doc_copy_back: 'MEDIA_apply-ubo_0_back-ubo-back.jpg',
        ubo_id_doc_name: 'RSA(李四)',
        ubo_id_doc_number: 'RSA(350203198805054321)',
        ubo_id_doc_period: '2035-05-05',
      },
    ]);
  });
});

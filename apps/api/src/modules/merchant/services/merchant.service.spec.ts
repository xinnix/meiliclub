import { describe, expect, it, vi } from 'vitest';
import type { MerchantApplymentForm } from '@meiliclub/shared';
import { ValidationException } from '../../../core/exceptions';
import type { StaffIdentity } from '../../staff/staff.tokens';
import { MerchantService } from './merchant.service';
import { decryptSensitiveField, encryptSensitiveField } from './sensitive-crypto.util';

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

function createAdminHarness() {
  const state: {
    merchant: any;
    applyment: any;
    stores: any[];
    dealers: any[];
  } = {
    merchant: null,
    applyment: null,
    stores: [{ id: 'store-1', name: '思明门店', code: 'S001', deletedAt: null }],
    dealers: [
      { id: 'dealer-1', externalId: 501, name: '厦门经销商', level: '地区', isActive: true },
    ],
  };
  const pick = (row: any, select?: Record<string, boolean>) =>
    row && select ? Object.fromEntries(Object.keys(select).map((key) => [key, row[key]])) : row;
  const settingsMap: Record<string, string> = {
    WX_PAY_BRAND_SHARING_ENABLED: 'true',
    WX_PAY_SUB_MCH_ID: '1900000108',
    WX_PAY_APP_ID: 'wx1234567890abcdef',
  };

  const prisma: any = {
    store: {
      findFirst: vi.fn(async ({ where }: any) => {
        const row = state.stores.find((s) => s.id === where?.id);
        return row && !row.deletedAt ? row : null;
      }),
      findMany: vi.fn(async () => state.stores.filter((s) => !s.deletedAt)),
    },
    dealer: {
      findUnique: vi.fn(async ({ where, select }: any) =>
        pick(
          state.dealers.find((d) =>
            where?.id != null ? d.id === where.id : d.externalId === where?.externalId,
          ) ?? null,
          select,
        ),
      ),
      findMany: vi.fn(async () => state.dealers.filter((d) => d.isActive)),
    },
    merchant: {
      findUnique: vi.fn(async ({ where }: any) =>
        state.merchant && state.merchant.id === where.id ? state.merchant : null,
      ),
      findFirst: vi.fn(async ({ where, select }: any) => {
        const m = state.merchant;
        if (!m) return null;
        if (where?.storeId) return m.storeId === where.storeId ? pick(m, select) : null;
        if (where?.dealerId) return m.dealerId === where.dealerId ? pick(m, select) : null;
        return null;
      }),
      upsert: vi.fn(async ({ where, create, update }: any) => {
        const m = state.merchant;
        const matched =
          m &&
          ((where.storeId && m.storeId === where.storeId) ||
            (where.dealerId && m.dealerId === where.dealerId));
        if (matched) {
          state.merchant = { ...m, ...update };
        } else {
          state.merchant = {
            id: 'merchant-1',
            activeApplymentId: null,
            applyState: null,
            signState: null,
            subMchid: null,
            merchantFullName: null,
            merchantShortname: null,
            profitSharingStatus: 'NONE',
            brandStoreJoined: false,
            isDirectOperated: false,
            bindSource: 'APPLY4SUB',
            ...create,
          };
        }
        return state.merchant;
      }),
      update: vi.fn(async ({ data }: any) => {
        state.merchant = { ...state.merchant, ...data };
        return state.merchant;
      }),
    },
    merchantApplyment: {
      findUnique: vi.fn(async ({ where }: any) =>
        state.applyment && state.applyment.id === where.id ? state.applyment : null,
      ),
      update: vi.fn(async ({ data }: any) => {
        state.applyment = { ...state.applyment, ...data };
        return state.applyment;
      }),
    },
  };

  const settings: any = {
    get: vi.fn((key: string) => settingsMap[key] ?? ''),
  };
  const fileStorage: any = { readFile: vi.fn(async () => Buffer.from('fake')) };
  const wx: any = {
    queryApplyment: vi.fn(async () => ({
      applyment_state: 'FINISH',
      sub_mchid: '1900000900',
      sign_state: 'SIGNED',
    })),
    addBrandProfitSharingReceiver: vi.fn(async () => undefined),
    addStandardProfitSharingReceiver: vi.fn(async () => undefined),
  };

  const service = new MerchantService(prisma, settings, fileStorage, wx);
  return { service, prisma, wx, settings, state, settingsMap };
}

describe('MerchantService 台账扩展与连锁品牌分账', () => {
  describe('adminBindExisting', () => {
    it('门店手工绑定已有特约商户：写入手工绑定来源与完整进件完成态', async () => {
      const { service, prisma, state } = createAdminHarness();

      await service.adminBindExisting({
        ownerType: 'STORE',
        storeId: 'store-1',
        subMchid: '1900000900',
        merchantFullName: '厦门罗丽芬美容店',
        merchantShortname: '罗丽芬思明店',
        brandStoreJoined: true,
        isDirectOperated: false,
      });

      expect(prisma.merchant.upsert).toHaveBeenCalledTimes(1);
      expect(state.merchant).toMatchObject({
        ownerType: 'STORE',
        storeId: 'store-1',
        subMchid: '1900000900',
        merchantFullName: '厦门罗丽芬美容店',
        merchantShortname: '罗丽芬思明店',
        bindSource: 'MANUAL_BIND',
        applyState: 'FINISH',
        signState: 'SIGNED',
        isDirectOperated: false,
        brandStoreJoined: true,
        profitSharingStatus: 'NONE',
      });
    });

    it('经销商手工绑定：强制 brandStoreJoined=false 且默认非直营', async () => {
      const { service, state } = createAdminHarness();

      await service.adminBindExisting({
        ownerType: 'DEALER',
        dealerId: 'dealer-1',
        subMchid: '1900000901',
        merchantFullName: '厦门经销商有限公司',
        brandStoreJoined: true,
        isDirectOperated: false,
      });

      expect(state.merchant).toMatchObject({
        ownerType: 'DEALER',
        dealerId: 'dealer-1',
        subMchid: '1900000901',
        bindSource: 'MANUAL_BIND',
        applyState: 'FINISH',
        signState: 'SIGNED',
        brandStoreJoined: false,
        isDirectOperated: false,
      });
    });

    it('跨品牌改号时重置分账状态；同号复用则保留 RECEIVER_ADDED', async () => {
      const changed = createAdminHarness();
      changed.state.merchant = {
        id: 'merchant-1',
        ownerType: 'DEALER',
        dealerId: 'dealer-1',
        subMchid: '1900000111',
        profitSharingStatus: 'RECEIVER_ADDED',
        activeApplymentId: null,
      };
      await changed.service.adminBindExisting({
        ownerType: 'DEALER',
        dealerId: 'dealer-1',
        subMchid: '1900000222',
        merchantFullName: '厦门经销商有限公司',
        isDirectOperated: false,
      });
      expect(changed.state.merchant.subMchid).toBe('1900000222');
      expect(changed.state.merchant.profitSharingStatus).toBe('NONE');

      const same = createAdminHarness();
      same.state.merchant = {
        id: 'merchant-1',
        ownerType: 'DEALER',
        dealerId: 'dealer-1',
        subMchid: '1900000111',
        profitSharingStatus: 'RECEIVER_ADDED',
        activeApplymentId: null,
      };
      await same.service.adminBindExisting({
        ownerType: 'DEALER',
        dealerId: 'dealer-1',
        subMchid: '1900000111',
        merchantFullName: '厦门经销商有限公司',
        isDirectOperated: false,
      });
      expect(same.state.merchant.profitSharingStatus).toBe('RECEIVER_ADDED');
    });

    it('标记直营店：仅 STORE，清空 subMchid/入品牌/分账状态', async () => {
      const { service, state } = createAdminHarness();

      await service.adminBindExisting({
        ownerType: 'STORE',
        storeId: 'store-1',
        isDirectOperated: true,
      });

      expect(state.merchant).toMatchObject({
        ownerType: 'STORE',
        storeId: 'store-1',
        isDirectOperated: true,
        bindSource: 'MANUAL_BIND',
        subMchid: null,
        brandStoreJoined: false,
        profitSharingStatus: 'NONE',
      });
    });

    it('目标主体已有进行中的进件申请单（非终态）时拦截手工绑定', async () => {
      const { service, prisma, state } = createAdminHarness();
      state.merchant = {
        id: 'merchant-1',
        ownerType: 'STORE',
        storeId: 'store-1',
        activeApplymentId: 'apply-1',
      };
      state.applyment = { id: 'apply-1', state: 'AUDITING' };

      await expect(
        service.adminBindExisting({
          ownerType: 'STORE',
          storeId: 'store-1',
          subMchid: '1900000900',
          merchantFullName: '厦门罗丽芬美容店',
          isDirectOperated: false,
        }),
      ).rejects.toThrowError(/已有进行中的进件申请单/);
      expect(prisma.merchant.upsert).not.toHaveBeenCalled();
    });

    it('非直营时校验纯数字商户号与商户全称，且门店/经销商必须存在', async () => {
      const { service } = createAdminHarness();

      await expect(
        service.adminBindExisting({
          ownerType: 'STORE',
          storeId: 'missing-store',
          subMchid: '1900000900',
          merchantFullName: '某店',
          isDirectOperated: false,
        }),
      ).rejects.toThrowError(/门店不存在/);

      await expect(
        service.adminBindExisting({
          ownerType: 'STORE',
          storeId: 'store-1',
          subMchid: 'ABC123',
          merchantFullName: '某店',
          isDirectOperated: false,
        }),
      ).rejects.toThrowError(/纯数字的特约商户号/);

      await expect(
        service.adminBindExisting({
          ownerType: 'STORE',
          storeId: 'store-1',
          subMchid: '1900000900',
          merchantFullName: '  ',
          isDirectOperated: false,
        }),
      ).rejects.toThrowError(/请填写商户全称/);
    });
  });

  describe('adminGetDealerOwnerMerchant', () => {
    it('本地无该经销商（externalId 未命中）返回 null', async () => {
      const { service, prisma } = createAdminHarness();

      await expect(service.adminGetDealerOwnerMerchant(999)).resolves.toBeNull();
      expect(prisma.merchant.findFirst).not.toHaveBeenCalled();
    });

    it('本地经销商存在但未绑定特约商户时返回 dealerId 与 merchant=null', async () => {
      const { service } = createAdminHarness();

      await expect(service.adminGetDealerOwnerMerchant(501)).resolves.toEqual({
        dealerId: 'dealer-1',
        merchant: null,
      });
    });

    it('返回经销商 id 与同口径脱敏商户字段（不泄漏内部/敏感列）', async () => {
      const { service, state } = createAdminHarness();
      state.merchant = {
        id: 'm-1',
        ownerType: 'DEALER',
        dealerId: 'dealer-1',
        subMchid: '1900000901',
        merchantFullName: '厦门经销商有限公司',
        merchantShortname: '厦门经销',
        applyState: 'FINISH',
        signState: 'SIGNED',
        profitSharingStatus: 'RECEIVER_ADDED',
        brandStoreJoined: false,
        isDirectOperated: false,
        bindSource: 'MANUAL_BIND',
        updatedAt: new Date('2026-12-20T02:00:00.000Z'),
        activeApplymentId: 'apply-1',
        settlementId: '719',
      };

      const res = await service.adminGetDealerOwnerMerchant(501);

      expect(res).toEqual({
        dealerId: 'dealer-1',
        merchant: {
          id: 'm-1',
          ownerType: 'DEALER',
          merchantShortname: '厦门经销',
          merchantFullName: '厦门经销商有限公司',
          subMchid: '1900000901',
          applyState: 'FINISH',
          signState: 'SIGNED',
          profitSharingStatus: 'RECEIVER_ADDED',
          brandStoreJoined: false,
          isDirectOperated: false,
          bindSource: 'MANUAL_BIND',
          updatedAt: new Date('2026-12-20T02:00:00.000Z'),
        },
      });
    });
  });

  describe('adminSetBrandStoreJoined', () => {
    it('门店标记入品牌并持久化', async () => {
      const { service, state } = createAdminHarness();
      state.merchant = {
        id: 'm-1',
        ownerType: 'STORE',
        storeId: 'store-1',
        subMchid: '1900000900',
        isDirectOperated: false,
        brandStoreJoined: false,
      };

      await service.adminSetBrandStoreJoined('m-1', true);
      expect(state.merchant.brandStoreJoined).toBe(true);
    });

    it('直营店、非门店、未绑定商户号时拦截', async () => {
      const direct = createAdminHarness();
      direct.state.merchant = {
        id: 'm-1',
        ownerType: 'STORE',
        subMchid: '1900000900',
        isDirectOperated: true,
      };
      await expect(direct.service.adminSetBrandStoreJoined('m-1', true)).rejects.toThrowError(
        /直营店共用品牌商户号/,
      );

      const dealer = createAdminHarness();
      dealer.state.merchant = {
        id: 'm-1',
        ownerType: 'DEALER',
        subMchid: '1900000900',
        isDirectOperated: false,
      };
      await expect(dealer.service.adminSetBrandStoreJoined('m-1', true)).rejects.toThrowError(
        /仅门店商户支持/,
      );

      const noSub = createAdminHarness();
      noSub.state.merchant = {
        id: 'm-1',
        ownerType: 'STORE',
        subMchid: null,
        isDirectOperated: false,
      };
      await expect(noSub.service.adminSetBrandStoreJoined('m-1', true)).rejects.toThrowError(
        /尚未绑定特约商户号/,
      );
    });
  });

  describe('syncApplymentById FINISH 自动回填 merchantFullName', () => {
    it('企业主体取 subject.merchantName', async () => {
      const { service, state } = createAdminHarness();
      state.merchant = { id: 'm-1', applyState: 'AUDITING', subMchid: null };
      state.applyment = {
        id: 'apply-1',
        merchantId: 'm-1',
        businessCode: 'BC1',
        applymentId: 123,
        state: 'NEED_SIGN',
        signState: 'UNSIGNED',
        subMchid: null,
        auditDetail: null,
        accountValidation: null,
        finishedAt: null,
        form: {
          subjectType: 'SUBJECT_TYPE_ENTERPRISE',
          subject: { merchantName: '罗丽芬美业有限公司' },
          bank: { accountName: encryptSensitiveField('罗丽芬美业有限公司') },
        },
      };

      await service.syncApplymentById('apply-1');

      expect(state.merchant.merchantFullName).toBe('罗丽芬美业有限公司');
      expect(state.merchant.subMchid).toBe('1900000900');
    });

    it('个体户/小微 merchantName 为「小微」时回退解密 idCardName', async () => {
      const { service, state } = createAdminHarness();
      state.merchant = { id: 'm-1', applyState: 'AUDITING', subMchid: null };
      state.applyment = {
        id: 'apply-1',
        merchantId: 'm-1',
        businessCode: 'BC2',
        applymentId: 124,
        state: 'NEED_SIGN',
        signState: 'UNSIGNED',
        subMchid: null,
        auditDetail: null,
        accountValidation: null,
        finishedAt: null,
        form: {
          subjectType: 'SUBJECT_TYPE_INDIVIDUAL',
          subject: {
            merchantName: '小微',
            idCardName: encryptSensitiveField('张三'),
          },
          bank: { accountName: encryptSensitiveField('张三') },
        },
      };

      await service.syncApplymentById('apply-1');

      expect(state.merchant.merchantFullName).toBe('张三');
    });
  });

  describe('adminAddReceiver 走连锁品牌分账', () => {
    const baseMerchant = {
      id: 'm-1',
      ownerType: 'DEALER',
      subMchid: '1900000900',
      merchantFullName: '厦门经销商有限公司',
      isDirectOperated: false,
      brandStoreJoined: false,
      profitSharingStatus: 'NONE',
    };

    it('经销商默认 DISTRIBUTOR 并透传 brand_mchid / appid / account / name / relation_type', async () => {
      const { service, wx, state } = createAdminHarness();
      state.merchant = { ...baseMerchant };

      await service.adminAddReceiver('m-1');

      expect(wx.addBrandProfitSharingReceiver).toHaveBeenCalledTimes(1);
      expect(wx.addBrandProfitSharingReceiver).toHaveBeenCalledWith({
        brandMchid: '1900000108',
        appid: 'wx1234567890abcdef',
        account: '1900000900',
        name: '厦门经销商有限公司',
        relationType: 'DISTRIBUTOR',
      });
      expect(state.merchant.profitSharingStatus).toBe('RECEIVER_ADDED');
    });

    it('门店默认 OTHERS，支持显式指定关系类型', async () => {
      const { service, wx, state } = createAdminHarness();
      state.merchant = {
        ...baseMerchant,
        ownerType: 'STORE',
        storeId: 'store-1',
        merchantFullName: '厦门罗丽芬美容店',
      };

      await service.adminAddReceiver('m-1');
      expect(wx.addBrandProfitSharingReceiver).toHaveBeenCalledWith(
        expect.objectContaining({ relationType: 'OTHERS' }),
      );

      await service.adminAddReceiver('m-1', 'PLATFORM');
      expect(wx.addBrandProfitSharingReceiver).toHaveBeenLastCalledWith(
        expect.objectContaining({ relationType: 'PLATFORM' }),
      );
    });

    it('直营店拦截', async () => {
      const { service, wx, state } = createAdminHarness();
      state.merchant = { ...baseMerchant, ownerType: 'STORE', isDirectOperated: true };

      await expect(service.adminAddReceiver('m-1')).rejects.toThrowError(
        /品牌直营店共用品牌商户号，无需添加分账接收方/,
      );
      expect(wx.addBrandProfitSharingReceiver).not.toHaveBeenCalled();
    });

    it('已通过品牌工具箱入品牌的门店拦截', async () => {
      const { service, wx, state } = createAdminHarness();
      state.merchant = { ...baseMerchant, ownerType: 'STORE', brandStoreJoined: true };

      await expect(service.adminAddReceiver('m-1')).rejects.toThrowError(
        /已通过连锁品牌工具箱加入品牌/,
      );
      expect(wx.addBrandProfitSharingReceiver).not.toHaveBeenCalled();
    });

    it('缺少商户全称拦截', async () => {
      const { service, wx, state } = createAdminHarness();
      state.merchant = { ...baseMerchant, merchantFullName: null };

      await expect(service.adminAddReceiver('m-1')).rejects.toThrowError(/缺少商户全称/);
      expect(wx.addBrandProfitSharingReceiver).not.toHaveBeenCalled();
    });

    it('缺少 subMchid 拦截', async () => {
      const { service, wx, state } = createAdminHarness();
      state.merchant = { ...baseMerchant, subMchid: null };

      await expect(service.adminAddReceiver('m-1')).rejects.toThrowError(/尚未绑定特约商户号/);
      expect(wx.addBrandProfitSharingReceiver).not.toHaveBeenCalled();
    });

    it('缺少 WX_PAY_SUB_MCH_ID 拦截', async () => {
      const { service, wx, state, settingsMap } = createAdminHarness();
      state.merchant = { ...baseMerchant };
      delete settingsMap.WX_PAY_SUB_MCH_ID;

      await expect(service.adminAddReceiver('m-1')).rejects.toThrowError(
        /未配置品牌主商户号（WX_PAY_SUB_MCH_ID）/,
      );
      expect(wx.addBrandProfitSharingReceiver).not.toHaveBeenCalled();
    });
  });

  describe('adminAddReceiver 走普通服务商分账（WX_PAY_BRAND_SHARING_ENABLED=false）', () => {
    const baseMerchant = {
      id: 'm-1',
      ownerType: 'DEALER',
      subMchid: '1900000900',
      merchantFullName: '厦门经销商有限公司',
      isDirectOperated: false,
      brandStoreJoined: false,
      profitSharingStatus: 'NONE',
    };

    const standardHarness = () => {
      const h = createAdminHarness();
      h.settingsMap.WX_PAY_BRAND_SHARING_ENABLED = 'false';
      return h;
    };

    it('经销商默认 DISTRIBUTOR，sub_mchid 取 WX_PAY_SUB_MCH_ID、appid 取 WX_PAY_APP_ID，不调品牌接口', async () => {
      const { service, wx, state } = standardHarness();
      state.merchant = { ...baseMerchant };

      await service.adminAddReceiver('m-1');

      expect(wx.addStandardProfitSharingReceiver).toHaveBeenCalledTimes(1);
      expect(wx.addStandardProfitSharingReceiver).toHaveBeenCalledWith({
        subMchid: '1900000108',
        appid: 'wx1234567890abcdef',
        account: '1900000900',
        name: '厦门经销商有限公司',
        relationType: 'DISTRIBUTOR',
      });
      expect(wx.addBrandProfitSharingReceiver).not.toHaveBeenCalled();
      expect(state.merchant.profitSharingStatus).toBe('RECEIVER_ADDED');
    });

    it('门店默认 STORE；普通模式不因 brandStoreJoined 拦截；支持 11 枚举显式关系', async () => {
      const { service, wx, state } = standardHarness();
      state.merchant = {
        ...baseMerchant,
        ownerType: 'STORE',
        storeId: 'store-1',
        brandStoreJoined: true,
        merchantFullName: '厦门罗丽芬美容店',
      };

      await service.adminAddReceiver('m-1');
      expect(wx.addStandardProfitSharingReceiver).toHaveBeenLastCalledWith(
        expect.objectContaining({ relationType: 'STORE', subMchid: '1900000108' }),
      );

      await service.adminAddReceiver('m-1', 'STORE_OWNER');
      expect(wx.addStandardProfitSharingReceiver).toHaveBeenLastCalledWith(
        expect.objectContaining({ relationType: 'STORE_OWNER' }),
      );
    });

    it('CUSTOM 关系透传 customRelation；缺少自定义关系拦截', async () => {
      const { service, wx, state } = standardHarness();
      state.merchant = { ...baseMerchant };

      await expect(service.adminAddReceiver('m-1', 'CUSTOM')).rejects.toThrowError(
        /必须填写自定义关系/,
      );
      expect(wx.addStandardProfitSharingReceiver).not.toHaveBeenCalled();

      await service.adminAddReceiver('m-1', 'CUSTOM', '区域代理');
      expect(wx.addStandardProfitSharingReceiver).toHaveBeenCalledWith(
        expect.objectContaining({ relationType: 'CUSTOM', customRelation: '区域代理' }),
      );
    });

    it('品牌专属关系 PLATFORM / OTHERS 在普通模式被拒绝', async () => {
      const { service, wx, state } = standardHarness();
      state.merchant = { ...baseMerchant };

      await expect(service.adminAddReceiver('m-1', 'PLATFORM')).rejects.toThrowError(
        /普通服务商分账不支持的关系类型/,
      );
      await expect(service.adminAddReceiver('m-1', 'OTHERS')).rejects.toThrowError(
        /普通服务商分账不支持的关系类型/,
      );
      expect(wx.addStandardProfitSharingReceiver).not.toHaveBeenCalled();
    });

    it('缺少 WX_PAY_SUB_MCH_ID 拦截为收款子商户号提示', async () => {
      const { service, wx, state, settingsMap } = standardHarness();
      state.merchant = { ...baseMerchant };
      delete settingsMap.WX_PAY_SUB_MCH_ID;

      await expect(service.adminAddReceiver('m-1')).rejects.toThrowError(
        /未配置收款子商户号（WX_PAY_SUB_MCH_ID）/,
      );
      expect(wx.addStandardProfitSharingReceiver).not.toHaveBeenCalled();
    });
  });
});

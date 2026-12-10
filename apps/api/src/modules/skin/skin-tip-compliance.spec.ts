import { describe, expect, it } from 'vitest';
import { SKIN_TIP_MEDICAL_CLAIM_WORDS, findSkinTipMedicalViolations } from '@meiliclub/shared';
import { UnprocessableEntityException } from '@nestjs/common';
import { KfComplianceService } from '../conversation/services/kf-compliance.service';
import { assertSkinTipCompliance } from './skin-tip-compliance';

/** 真实 KfComplianceService + mock Settings（平台参数词表可注入，覆盖热生效路径） */
const makeCompliance = (configuredWords: string[] = []) =>
  new KfComplianceService({
    get: (key: string) =>
      key === 'KF_COMPLIANCE_BLOCKED_WORDS' ? configuredWords.join('\n') : undefined,
  } as any);

describe('SKIN_TIP_MEDICAL_CLAIM_WORDS', () => {
  it('词表至少 12 个医疗功效词', () => {
    expect(SKIN_TIP_MEDICAL_CLAIM_WORDS.length).toBeGreaterThanOrEqual(12);
    expect(SKIN_TIP_MEDICAL_CLAIM_WORDS).toContain('治疗');
    expect(SKIN_TIP_MEDICAL_CLAIM_WORDS).toContain('祛斑');
    expect(SKIN_TIP_MEDICAL_CLAIM_WORDS).toContain('处方');
  });

  it('findSkinTipMedicalViolations 子串命中', () => {
    expect(findSkinTipMedicalViolations('坚持四周，祛斑看得见')).toEqual(['祛斑']);
    expect(findSkinTipMedicalViolations('温水洁面后记得保湿')).toEqual([]);
  });
});

describe('assertSkinTipCompliance', () => {
  it('双表全过 → 放行不抛', () => {
    expect(() =>
      assertSkinTipCompliance(makeCompliance(), '换季干燥，早晚面霜记得补一层'),
    ).not.toThrow();
  });

  it('命中 KF 违禁词（内置表）→ 422 带命中词', () => {
    expect(() => assertSkinTipCompliance(makeCompliance(), '用了它，痘痘彻底消失')).toThrow(
      UnprocessableEntityException,
    );
    try {
      assertSkinTipCompliance(makeCompliance(), '用了它，痘痘彻底消失');
    } catch (e) {
      expect((e as UnprocessableEntityException).message).toContain('彻底');
      expect((e as UnprocessableEntityException).message).toContain('违禁词');
    }
  });

  it('命中 KF 平台参数配置词 → 同样拦截（词表热生效）', () => {
    expect(() => assertSkinTipCompliance(makeCompliance(['赛博']), '这瓶精华是赛博黑科技')).toThrow(
      /违禁词：赛博/,
    );
  });

  it('命中医疗功效词 → 422 带命中词', () => {
    expect(() => assertSkinTipCompliance(makeCompliance(), '深层祛斑，干净看得见')).toThrow(
      /医疗功效宣称词：祛斑/,
    );
  });

  it('KF 违禁词优先（根治两表都有，先报违禁词口径）', () => {
    try {
      assertSkinTipCompliance(makeCompliance(), '三天根治敏感肌');
    } catch (e) {
      expect((e as UnprocessableEntityException).message).toContain('违禁词');
    }
  });
});

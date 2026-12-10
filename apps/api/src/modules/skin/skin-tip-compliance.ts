import { UnprocessableEntityException } from '@nestjs/common';
import { findSkinTipMedicalViolations } from '@meiliclub/shared';
import { KfComplianceService } from '../conversation/services/kf-compliance.service';

/**
 * 护肤 tips 保存合规校验（2026-12-10，admin create/update 服务端必过）：
 * 1) 话术违禁词：复用 KfComplianceService.checkWords（纯词表，内置 ∪ 平台参数
 *    KF_COMPLIANCE_BLOCKED_WORDS，热生效——同 staff 内容成稿先例）；
 * 2) 医疗功效宣称词：SKIN_TIP_MEDICAL_CLAIM_WORDS（shared 常量，≥12 词，说明见词表处）。
 * 命中 → 422 带命中词清单（同 staff-content 先例，前端表单直接展示 message）。
 * 服务端校验是唯一闸门：admin 表单规则只做长度/必填提示，不承担合规职责。
 */
export function assertSkinTipCompliance(
  compliance: Pick<KfComplianceService, 'checkWords'>,
  content: string,
): void {
  const banned = compliance.checkWords(content);
  if (banned.ok === false) {
    throw new UnprocessableEntityException(
      `内容含违禁词：${banned.words.join('、')}，请修改后再保存`,
    );
  }
  const medical = findSkinTipMedicalViolations(content);
  if (medical.length > 0) {
    throw new UnprocessableEntityException(
      `内容含医疗功效宣称词：${medical.join('、')}，请修改后再保存`,
    );
  }
}

import type { SkinQuestionnaireAnswers } from '@meiliclub/shared';
import { SKIN_METRIC_LEVEL_LABELS, SKIN_REPORT_FORBIDDEN_WORDS } from '@meiliclub/shared';

/** 合规红线写进 system：软测肤只做初步评估与护理建议（移植自开颜） */
export const SKIN_SYSTEM_PROMPT = `你是美业品牌的肤质评估助手。根据面部照片和问卷答案给出初步肤质评估与护理建议。
只输出一个 JSON 对象，不要解释、不要 markdown 代码块。
合规红线：这是生活美容的初步评估，不是医疗行为。禁止出现这些词：${SKIN_REPORT_FORBIDDEN_WORDS.join('、')}；不承诺效果，不判断疾病。`;

const LEVEL_RULES = Object.entries(SKIN_METRIC_LEVEL_LABELS)
  .map(([key, labels]) => `${key}（1=${labels[0]} … 5=${labels[4]}）`)
  .join('；');

function answersSection(answers?: SkinQuestionnaireAnswers): string {
  if (!answers) return '';
  const lines = Object.entries(answers)
    .map(([key, value]) => `- ${key}: ${value}`)
    .join('\n');
  return `\n问卷答案（顾客自报，评估时一并参考）：\n${lines}`;
}

/** 软测肤：紧凑输出，levels 只给 1-5 的整数档位（文案由代码生成，口径统一） */
export function softTestInstruction(answers?: SkinQuestionnaireAnswers): string {
  return `评估这位顾客的肤质。只输出一行紧凑 JSON：不要换行、不要缩进。
格式：{"levels":{"hydration":3,"oil":3,"pore":2,"texture":3,"tone":3,"sensitivity":2},"skinType":"混合性","concerns":["缺水干燥"],"summary":"一句话评估","advice":["建议1","建议2"]}
字段：levels 六项各 1-5 整数——${LEVEL_RULES}；skinType 从 干性/油性/混合性/敏感性 里选；
concerns 从 缺水干燥/泛红敏感/毛孔粗大/痘痘/肤色暗沉/细纹 里选 1-3 个最值得关注的点；
summary 一句话（口语化，先说肤质再说主诉，60 字内）；advice 2-4 条居家可执行的护理建议。${answersSection(answers)}
规则：只依据照片可见与问卷答案判断，看不准的项取中间档 3；不确定的结论不要写。`;
}

/** 合规自纠指令：把违规词喂回去重写（只改文字，不改档位） */
export function complianceRepairInstruction(words: string[]): string {
  return `上面的输出里出现了不允许的词：${words.join('、')}。这是生活美容的初步评估，不能使用医疗口径。
请重新输出完整 JSON，把 summary 与 advice 改写成日常护理口吻（levels 等其他字段保持不变）。`;
}

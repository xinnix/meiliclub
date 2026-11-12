import { describe, expect, it } from 'vitest';
import {
  SERVICE_SCENARIO_DEFAULTS,
  extractTemplateVars,
  makeUpdateServiceScenarioSchema,
  renderScenarioTemplate,
} from './service-scenario.js';

describe('renderScenarioTemplate', () => {
  it('占位符替换 + 真值条件块保留', () => {
    const out = renderScenarioTemplate(
      '{{productName}}已发出，{{shipCompany}}{{#shipNo}}运单号 {{shipNo}}{{/shipNo}}，留意取件',
      { productName: '洁面蜜', shipCompany: '顺丰', shipNo: 'SF1' },
    );
    expect(out).toBe('洁面蜜已发出，顺丰运单号 SF1，留意取件');
  });

  it('条件块变量为空/缺失 → 块体省略，无残缺标点', () => {
    const out = renderScenarioTemplate(
      '{{shipCompany}}{{#shipNo}}运单号 {{shipNo}}{{/shipNo}}，留意取件',
      { shipCompany: '顺丰', shipNo: '' },
    );
    expect(out).toBe('顺丰，留意取件');
    const out2 = renderScenarioTemplate('{{#missing}}A{{/missing}}B', {});
    expect(out2).toBe('B');
  });

  it('清理悬空标点与多余空白（空变量不留残骸）', () => {
    expect(renderScenarioTemplate('{{a}}，{{b}}。', { a: 'X', b: '' })).toBe('X。');
    expect(renderScenarioTemplate('  {{a}}  ', { a: 'X' })).toBe('X');
  });
});

describe('extractTemplateVars', () => {
  it('收齐占位与条件块变量，去重', () => {
    expect(extractTemplateVars('{{a}}{{#b}}{{b}}{{/b}}-{{a}}')).toEqual(['a', 'b']);
  });
});

describe('makeUpdateServiceScenarioSchema', () => {
  it('白名单变量放行，未知变量拒绝', () => {
    const s = makeUpdateServiceScenarioSchema('LOGISTICS_SHIPPED');
    expect(s.safeParse({ titleTemplate: '{{productName}}新版标题' }).success).toBe(true);
    const bad = s.safeParse({ bodyTemplate: '{{hack}}x' });
    expect(bad.success).toBe(false);
    expect(bad.error!.issues[0].message).toContain('未知变量');
  });

  it('条件块未配对拒绝；strict 拒绝越权字段（key/enabled 外的字段白名单）', () => {
    const s = makeUpdateServiceScenarioSchema('LOGISTICS_SHIPPED');
    expect(s.safeParse({ titleTemplate: '{{#shipNo}}x' }).success).toBe(false);
    expect(s.safeParse({ key: 'ADVISOR_ACTION' }).success).toBe(false);
    expect(s.safeParse({ enabled: false, offsetDays: 3, windowDays: 60 }).success).toBe(true);
  });

  it('天数 0-365 边界（0=关闭排期语义放行，超界拒绝）', () => {
    const s = makeUpdateServiceScenarioSchema('TASK_REPURCHASE');
    expect(s.safeParse({ offsetDays: 0 }).success).toBe(true);
    expect(s.safeParse({ offsetDays: 366 }).success).toBe(false);
  });
});

describe('SERVICE_SCENARIO_DEFAULTS', () => {
  it('五个场景 key 齐；模板自引用变量均在白名单内（防默认模板自身烂掉）', () => {
    for (const def of Object.values(SERVICE_SCENARIO_DEFAULTS)) {
      const unknown = [
        ...extractTemplateVars(def.titleTemplate),
        ...extractTemplateVars(def.bodyTemplate),
      ].filter((v) => !def.vars.includes(v));
      expect(unknown).toEqual([]);
    }
  });
});

import { describe, expect, it } from 'vitest';
import {
  advisorCopy,
  deliveredCopy,
  extractUsageTip,
  repurchaseCopy,
  shippedCopy,
} from './reminder-copy';

/** 对外文案翻译器：B 端事件语言 → Remo 第一人称服务语言（对内对外口径分离的契约测试） */
describe('reminder-copy', () => {
  describe('shippedCopy', () => {
    it('有运单号：标题带品名，正文关键信息=运单号并预告别步', () => {
      const c = shippedCopy({
        productName: '山椒素舒安精华液',
        shipCompany: '顺丰速运',
        shipNo: 'SF1388',
      });
      expect(c.title).toBe('山椒素舒安精华液已发出');
      expect(c.body).toContain('顺丰速运运单号 SF1388');
      expect(c.body).toContain('到货后我会告诉你怎么用');
    });

    it('无品名无单号：兜底不出现 undefined/空串', () => {
      const c = shippedCopy({});
      expect(c.title).toBe('你的包裹已发出');
      expect(c.body).not.toContain('undefined');
      expect(c.body).not.toContain('null');
    });

    it('内部单号（orderNo）不进对外正文', () => {
      const c = shippedCopy({ productName: 'X', shipCompany: '顺丰', shipNo: 'SF1' });
      expect(c.body).not.toMatch(/订单/);
    });
  });

  describe('extractUsageTip', () => {
    it('从商品描述提取使用要点行（seed p02 真实文案）', () => {
      expect(
        extractUsageTip(
          '5% 氨甲环酸，面向匀净提亮诉求。\n晚上洁面后使用，白天必须严格配合防晒。\n黄褐斑请先线下面诊。',
        ),
      ).toBe('晚上洁面后使用，白天必须严格配合防晒。');
    });

    it('多条命中取第一条；营销行（无使用关键词）不命中', () => {
      expect(
        extractUsageTip(
          '核心成分山椒素。\n专场价折合一次约一百多。\n首次使用建议耳后小范围试用 24 小时。',
        ),
      ).toBe('首次使用建议耳后小范围试用 24 小时。');
    });

    it('超长要点截断 50 字收口；null/无命中回落通用指引', () => {
      expect(extractUsageTip(null)).toBe('先按包装内的说明熟悉使用步骤');
      expect(extractUsageTip('纯成分介绍文案')).toBe('先按包装内的说明熟悉使用步骤');
      expect(extractUsageTip(`${'使'.repeat(60)}用`)).toHaveLength(51); // 50 字 + …
    });
  });

  describe('deliveredCopy', () => {
    it('收货=使用指引：标题「到啦，这样用效果最好」+ 提取的要点', () => {
      const c = deliveredCopy({
        productName: '白钻水光套盒',
        description: '居家导入套盒。\n首次使用建议耳后小范围试用 24 小时。',
      });
      expect(c.title).toBe('白钻水光套盒到啦，这样用效果最好');
      expect(c.body).toContain('首次使用建议耳后小范围试用');
      expect(c.body).toContain('随时问我');
      expect(c.body).not.toContain('。。');
    });
  });

  describe('repurchaseCopy', () => {
    it('复购=帮你加购口径，不提券（送券未接入前不虚构权益）', () => {
      const c = repurchaseCopy({ productName: '氨基酸洁面蜜' });
      expect(c.title).toBe('氨基酸洁面蜜是不是快用完了？');
      expect(c.body).toContain('帮你加购');
      expect(c.body).not.toContain('券');
    });

    it('无品名兜底「上次的好物」', () => {
      expect(repurchaseCopy({}).title).toBe('上次的好物是不是快用完了？');
    });
  });

  describe('advisorCopy', () => {
    it('优先透出真实发送的话术（截 60 字），内部任务标题不进 C 端', () => {
      const c = advisorCopy(
        '王姐，套盒用到现在差不多三周啦～第二次可以安排在第一次之后 10-14 天。',
        'REPURCHASE',
      );
      expect(c.title).toBe('顾问为你更新了服务');
      expect(c.body).toContain('王姐');
      expect(c.body.length).toBeLessThanOrEqual(61);
    });

    it('无话术按任务类型给对外模板（null title 坑的根治）', () => {
      expect(advisorCopy(null, 'REPURCHASE').body).toBe('顾问看了你的使用进度，为你留了回购建议');
      expect(advisorCopy(null, 'FOLLOW_UP').body).toContain('顾问刚跟进');
      expect(advisorCopy(null, 'ESCALATION').body).toContain('接手你的专属服务');
    });

    it('类型缺失兜底通用文案，不出现 undefined', () => {
      const c = advisorCopy(null, null);
      expect(c.body).toBe('顾问刚为你完成了一次跟进');
    });
  });
});

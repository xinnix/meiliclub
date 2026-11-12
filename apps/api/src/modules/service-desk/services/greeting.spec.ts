import { describe, expect, it } from 'vitest';
import { buildChips, buildGreeting, timeBucketGreeting, type DeskReminderRow } from './greeting';

/** 首页开屏问候语 + 建议 chips：纯模板拼真实快照的契约测试（红线 7：不虚构、不编造皮肤状态） */
describe('greeting', () => {
  const NOW = new Date('2026-11-11T10:30:00'); // 上午 → 早上好

  function row(type: string, occurredAt: Date, metadata: unknown = null): DeskReminderRow {
    return { type, occurredAt, metadata } as DeskReminderRow;
  }

  describe('timeBucketGreeting', () => {
    it('四时段口径', () => {
      expect(timeBucketGreeting(new Date('2026-11-11T06:00:00'))).toBe('早上好');
      expect(timeBucketGreeting(new Date('2026-11-11T12:00:00'))).toBe('中午好');
      expect(timeBucketGreeting(new Date('2026-11-11T15:00:00'))).toBe('下午好');
      expect(timeBucketGreeting(new Date('2026-11-11T20:00:00'))).toBe('晚上好');
      expect(timeBucketGreeting(new Date('2026-11-11T02:00:00'))).toBe('晚上好');
    });
  });

  describe('buildGreeting 信号优先级', () => {
    const delivered = row('LOGISTICS_DELIVERED', new Date('2026-10-30T09:00:00'), {
      productName: '屏障修护高保湿霜',
    });
    // 10-30 09:00 → 11-11 10:30 = 12 天余 + 1 = 第 13 天（跨 12 个午夜）
    const facts = { now: NOW, reminders: [delivered], latestDelivered: delivered, cycleDays: 35 };

    it('周期进行中：品名+第 N 天+周期总长，只说天数事实', () => {
      const g = buildGreeting(facts);
      expect(g.text).toBe(
        '早上好。你的屏障修护高保湿霜到第 13 天了，按 35 天一个使用周期，我到点会提醒你回购。',
      );
      expect(g.cycleDay).toBe(13);
      expect(g.cycleTotal).toBe(35);
      expect(g.productName).toBe('屏障修护高保湿霜');
    });

    it('超周期（dayN > cycleDays）：不提天数，回落「有提醒」信号', () => {
      const old = row('LOGISTICS_DELIVERED', new Date('2026-09-01T09:00:00'), {
        productName: '屏障修护高保湿霜',
      });
      const g = buildGreeting({ ...facts, latestDelivered: old, reminders: [old] });
      expect(g.text).toContain('1 个服务提醒');
      expect(g.cycleDay).toBeUndefined();
    });

    it('cycleDays null（平台参数关闭）：不走周期信号', () => {
      const g = buildGreeting({ ...facts, cycleDays: null });
      expect(g.cycleDay).toBeUndefined();
      expect(g.text).toContain('1 个服务提醒');
    });

    it('metadata 缺品名：不走周期信号（不知品名不说）', () => {
      const noName = row('LOGISTICS_DELIVERED', new Date('2026-11-05T09:00:00'), null);
      const g = buildGreeting({ ...facts, latestDelivered: noName, reminders: [noName] });
      expect(g.cycleDay).toBeUndefined();
    });

    it('同日收货=第 1 天；时钟偏移（dayN<1）不走周期信号', () => {
      const today = row('LOGISTICS_DELIVERED', new Date('2026-11-11T08:00:00'), {
        productName: '洁面蜜',
      });
      expect(buildGreeting({ ...facts, latestDelivered: today, reminders: [today] }).cycleDay).toBe(
        1,
      );
      const future = row('LOGISTICS_DELIVERED', new Date('2026-11-12T08:00:00'), {
        productName: '洁面蜜',
      });
      expect(
        buildGreeting({ ...facts, latestDelivered: future, reminders: [future] }).cycleDay,
      ).toBeUndefined();
    });

    it('无周期信号但有提醒：N 个服务提醒；全空：时段兜底空态', () => {
      const shipped = row('LOGISTICS_SHIPPED', new Date('2026-11-11T09:00:00'));
      const g = buildGreeting({ ...facts, reminders: [shipped], latestDelivered: null });
      expect(g.text).toBe('早上好。今天有 1 个服务提醒需要你看一眼，我帮你整理好了。');
      const empty = buildGreeting({ ...facts, reminders: [], latestDelivered: null });
      expect(empty.text).toBe('早上好。今天没有待办，有问题随时问我。');
    });
  });

  describe('buildChips', () => {
    it('DELIVERED 映射 usage chip：q 含全品名，label 品名截 10 字', () => {
      const long = row('LOGISTICS_DELIVERED', new Date('2026-11-10T09:00:00'), {
        productName: '山椒素舒安精华液Pro加强版',
      });
      const chips = buildChips({ reminders: [long], latestDelivered: long });
      expect(chips[0].label).toBe('山椒素舒安精华液Pr…怎么用');
      const action = chips[0].action as { type: string; q: string };
      expect(action.type).toBe('chat');
      expect(action.q).toBe('山椒素舒安精华液Pro加强版怎么用效果最好？');
    });

    it('SHIPPED → 包裹到哪了；REPURCHASE 无品名 → 回购装推荐', () => {
      const shipped = row('LOGISTICS_SHIPPED', new Date('2026-11-10T09:00:00'));
      const repurchase = row('REPURCHASE_WINDOW', new Date('2026-11-09T09:00:00'), null);
      const chips = buildChips({ reminders: [shipped, repurchase], latestDelivered: null });
      expect(chips.map((c) => c.label)).toContain('包裹到哪了');
      expect(chips.map((c) => c.label)).toContain('回购装推荐');
    });

    it('REPURCHASE 有品名：label 与 q 均带品名', () => {
      const repurchase = row('REPURCHASE_WINDOW', new Date('2026-11-09T09:00:00'), {
        productName: '氨基酸温和洁面蜜',
      });
      const chips = buildChips({ reminders: [repurchase], latestDelivered: null });
      const action = chips[0].action as { type: string; q: string };
      expect(chips[0].label).toBe('回购氨基酸温和洁面蜜');
      expect(action.q).toContain('氨基酸温和洁面蜜');
    });

    it('latestDelivered 不在前 3 条也产 chip；同类型（两单收货）去重只取最新一枚', () => {
      const oldDelivered = row('LOGISTICS_DELIVERED', new Date('2026-11-01T09:00:00'), {
        productName: '洁面蜜',
      });
      const olderDelivered = row('LOGISTICS_DELIVERED', new Date('2026-10-20T09:00:00'), {
        productName: '保湿霜',
      });
      const newShipped = row('LOGISTICS_SHIPPED', new Date('2026-11-11T09:00:00'));
      const chips = buildChips({
        reminders: [newShipped, oldDelivered, olderDelivered],
        latestDelivered: oldDelivered,
      });
      const labels = chips.map((c) => c.label);
      expect(labels.filter((l) => l.includes('怎么用'))).toHaveLength(1);
      expect(labels.filter((l) => l.includes('怎么用'))[0]).toContain('洁面蜜'); // 取的是最新一条
      expect(labels).toContain('包裹到哪了');
    });

    it('提醒不足按序兜底补位；上限 4 不超', () => {
      const chips = buildChips({ reminders: [], latestDelivered: null });
      expect(chips.map((c) => c.label)).toEqual(['逛逛好物', '查我的订单']);

      const shipped = row('LOGISTICS_SHIPPED', new Date('2026-11-10T09:00:00'));
      const advisor = row('ADVISOR_ACTION', new Date('2026-11-09T09:00:00'));
      const chipsFull = buildChips({ reminders: [shipped, advisor], latestDelivered: null });
      expect(chipsFull).toHaveLength(4);
      expect(chipsFull.map((c) => c.label)).toEqual([
        '包裹到哪了',
        '看看顾问建议',
        '逛逛好物',
        '查我的订单', // 兜底补到 4 截止
      ]);
    });

    it('未知提醒类型不产 chip（走兜底）', () => {
      const unknown = row('SOMETHING_ELSE', new Date('2026-11-10T09:00:00'));
      const chips = buildChips({ reminders: [unknown], latestDelivered: null });
      expect(chips.every((c) => c.id !== 'SOMETHING_ELSE')).toBe(true);
    });
  });
});

import { describe, expect, it } from 'vitest';
import { parseChatLog, samplePairsForAnalysis } from './chat-log-parser';

describe('parseChatLog 行式解析', () => {
  it('基础角色别名识别与配对', () => {
    const raw = ['客户: 你好，有货吗', '客服: 亲，有货的', '买家: 多少钱', '销售: 99 元包邮'].join(
      '\n',
    );
    const r = parseChatLog(raw);
    expect(r.fatal).toBeUndefined();
    expect(r.pairs).toEqual([
      { customerMsg: '你好，有货吗', servicerReply: '亲，有货的' },
      { customerMsg: '多少钱', servicerReply: '99 元包邮' },
    ]);
    expect(r.turnCount).toBe(4);
    expect(r.skipped).toHaveLength(0);
  });

  it('全量别名表：customer 侧与 servicer 侧逐个识别', () => {
    const aliases: [string, 'customer' | 'servicer'][] = [
      ['客户', 'customer'],
      ['顾客', 'customer'],
      ['买家', 'customer'],
      ['用户', 'customer'],
      ['客人', 'customer'],
      ['customer', 'customer'],
      ['guest', 'customer'],
      ['客服', 'servicer'],
      ['销售', 'servicer'],
      ['商家', 'servicer'],
      ['顾问', 'servicer'],
      ['店长', 'servicer'],
      ['我', 'servicer'],
      ['seller', 'servicer'],
      ['service', 'servicer'],
    ];
    for (const [name, role] of aliases) {
      // customer 别名打头、servicer 别名收尾，两种摆放都必须恰好配成一队
      const raw =
        role === 'customer' ? `${name}: 消息A\n客服: 回复B` : `客户: 消息A\n${name}: 回复B`;
      const r = parseChatLog(raw);
      expect(r.skipped, `别名「${name}」应被识别`).toHaveLength(0);
      expect(r.pairs, `别名「${name}」应正确配对`).toEqual([
        { customerMsg: '消息A', servicerReply: '回复B' },
      ]);
    }
  });

  it('时间戳前缀多种形态剥离', () => {
    const raw = [
      '[2026-01-01 12:00] 客户: 你好',
      '2026-01-01 12:00:30 客服: 在的',
      '01-02 12:00 买家: 还有吗',
      '2026年1月2日 13:00:00 销售: 有',
      '[12:30] 顾客: 拍了',
      '[下午 12:31] 客服: 好的',
    ].join('\n');
    const r = parseChatLog(raw);
    expect(r.skipped).toHaveLength(0);
    expect(r.pairs).toEqual([
      { customerMsg: '你好', servicerReply: '在的' },
      { customerMsg: '还有吗', servicerReply: '有' },
      { customerMsg: '拍了', servicerReply: '好的' },
    ]);
  });

  it('括号角色形态 [客服]: / 【客服】：', () => {
    const raw = ['[客户]: 在吗', '【客服】：在的'].join('\n');
    const r = parseChatLog(raw);
    expect(r.pairs).toEqual([{ customerMsg: '在吗', servicerReply: '在的' }]);
  });

  it('连续同角色行合并为一条消息', () => {
    const raw = ['客户: 你好', '客户: 我想问下那个眼霜', '客服: 亲在的', '客服: 眼霜有货的'].join(
      '\n',
    );
    const r = parseChatLog(raw);
    expect(r.turnCount).toBe(2);
    expect(r.pairs).toEqual([
      { customerMsg: '你好\n我想问下那个眼霜', servicerReply: '亲在的\n眼霜有货的' },
    ]);
  });

  it('无角色上下文的续行并入上一条消息；无法识别的行首行被跳过', () => {
    const raw = [
      '这是开头一句没有角色',
      '客户: 你好',
      'https://example.com/x',
      '客服: 看',
      '纯文本无冒号',
    ].join('\n');
    const r = parseChatLog(raw);
    expect(r.skipped).toEqual([{ line: 1, reason: expect.stringContaining('未识别的角色标记') }]);
    expect(r.pairs).toEqual([
      { customerMsg: '你好\nhttps://example.com/x', servicerReply: '看\n纯文本无冒号' },
    ]);
  });

  it('尾部无回复的客户轮计轮次不成对', () => {
    const raw = ['客户: 你好', '客服: 在', '客户: 再问下'].join('\n');
    const r = parseChatLog(raw);
    expect(r.pairs).toEqual([{ customerMsg: '你好', servicerReply: '在' }]);
    expect(r.turnCount).toBe(3);
  });

  it('开场客服发言不成对', () => {
    const raw = ['客服: 欢迎光临', '客户: 你好', '客服: 在的'].join('\n');
    const r = parseChatLog(raw);
    expect(r.pairs).toEqual([{ customerMsg: '你好', servicerReply: '在的' }]);
    expect(r.turnCount).toBe(3);
  });
});

describe('parseChatLog CSV 模式', () => {
  it('英文表头两列直接成对', () => {
    const raw = ['customerMsg,servicerReply', '"你好，在吗","在的亲"', '多少钱,99 元'].join('\n');
    const r = parseChatLog(raw);
    expect(r.fatal).toBeUndefined();
    expect(r.pairs).toEqual([
      { customerMsg: '你好，在吗', servicerReply: '在的亲' },
      { customerMsg: '多少钱', servicerReply: '99 元' },
    ]);
  });

  it('中文表头识别', () => {
    const raw = ['客户消息,客服回复', '有货吗,有'].join('\n');
    const r = parseChatLog(raw);
    expect(r.pairs).toEqual([{ customerMsg: '有货吗', servicerReply: '有' }]);
  });

  it('CSV 行不足两列计 skipped 不中断', () => {
    const raw = ['customerMsg,servicerReply', '只有一列', 'a,b'].join('\n');
    const r = parseChatLog(raw);
    expect(r.pairs).toEqual([{ customerMsg: 'a', servicerReply: 'b' }]);
    expect(r.skipped).toHaveLength(1);
  });
});

describe('parseChatLog 边界', () => {
  it('空内容 fatal', () => {
    expect(parseChatLog('').fatal).toBeTruthy();
    expect(parseChatLog('  \n  ').fatal).toBeTruthy();
  });

  it('超行数上限 fatal', () => {
    const raw = Array.from({ length: 21 }, (_, i) => `客户: m${i}`).join('\n');
    expect(parseChatLog(raw, { maxLines: 20 }).fatal).toContain('20 行上限');
  });

  it('全部无法识别 → pairs 为空但不 fatal（由服务层判定拒收）', () => {
    const r = parseChatLog('随便一句话\n另一句话');
    expect(r.fatal).toBeUndefined();
    expect(r.pairs).toHaveLength(0);
  });
});

describe('samplePairsForAnalysis', () => {
  const mk = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ customerMsg: `q${i}`, servicerReply: `a${i}` }));

  it('0 对：空且不截断', () => {
    expect(samplePairsForAnalysis([])).toEqual({ pairs: [], total: 0, truncated: false });
  });

  it('≤maxPairs 全取不截断', () => {
    const s = samplePairsForAnalysis(mk(40), 40, 100_000);
    expect(s.pairs).toHaveLength(40);
    expect(s.total).toBe(40);
    expect(s.truncated).toBe(false);
  });

  it('>maxPairs 等距抽样：首尾必含、有序', () => {
    const s = samplePairsForAnalysis(mk(41), 40, 100_000);
    expect(s.pairs).toHaveLength(40);
    expect(s.truncated).toBe(true);
    expect(s.pairs[0].customerMsg).toBe('q0');
    expect(s.pairs[39].customerMsg).toBe('q40');
    // 单调递增
    for (let i = 1; i < s.pairs.length; i++) {
      expect(Number(s.pairs[i].customerMsg.slice(1))).toBeGreaterThan(
        Number(s.pairs[i - 1].customerMsg.slice(1)),
      );
    }
  });

  it('单对截 300 字', () => {
    const long = { customerMsg: 'x'.repeat(500), servicerReply: 'y'.repeat(500) };
    const s = samplePairsForAnalysis([long]);
    expect(s.pairs[0].customerMsg).toHaveLength(300);
    expect(s.pairs[0].servicerReply).toHaveLength(300);
  });

  it('累计超 maxChars 停止', () => {
    const pairs = mk(10);
    const s = samplePairsForAnalysis(pairs, 40, 8); // 每对 4 字符，最多放 2 对
    expect(s.pairs).toHaveLength(2);
    expect(s.truncated).toBe(true);
  });
});

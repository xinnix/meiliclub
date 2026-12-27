import { describe, expect, it } from 'vitest';
import {
  buildPersonIndex,
  isDryRun,
  normalizePhone,
  normalizeWecomUserid,
  parseCsvRows,
  parseIdList,
  parsePersonMap,
  parsePersonMapText,
  parsePersonMapTextWithStats,
  planEmployeeMatch,
  planRowToReport,
  planStaffAccountMatch,
  planStoreStaffMatch,
  resolveMapFile,
} from './person-master-backfill';

const MAPPINGS = [
  {
    personId: 101,
    phone: '13800000001',
    wecomUserid: 'zhangxl',
    expertIds: [301, 302],
    guideIds: [11],
    staffIds: [12],
    baseUserIds: [34],
  },
  {
    personId: 102,
    phone: '+86 138-0000-0002',
    wecomUserid: 'lisi',
    expertIds: [303],
    guideIds: [],
    staffIds: [13, 14],
    baseUserIds: [],
  },
];

describe('person-master-backfill 纯逻辑', () => {
  it('导入模块不触发顶层执行副作用', () => {
    expect(planEmployeeMatch).toBeTypeOf('function');
  });

  describe('normalizePhone', () => {
    it('去空格/连字符与 +86/0086/86 前缀后规范为 11 位', () => {
      expect(normalizePhone('13800000001')).toBe('13800000001');
      expect(normalizePhone(' 138-0000-0001 ')).toBe('13800000001');
      expect(normalizePhone('+86 138 0000 0001')).toBe('13800000001');
      expect(normalizePhone('008613800000001')).toBe('13800000001');
      expect(normalizePhone('8613800000001')).toBe('13800000001');
    });

    it('非法/空白返回 null', () => {
      expect(normalizePhone('')).toBeNull();
      expect(normalizePhone(null)).toBeNull();
      expect(normalizePhone('12345')).toBeNull();
      expect(normalizePhone('23800000001')).toBeNull();
    });
  });

  it('normalizeWecomUserid 去空白，空串为 null', () => {
    expect(normalizeWecomUserid(' zhangxl ')).toBe('zhangxl');
    expect(normalizeWecomUserid('')).toBeNull();
    expect(normalizeWecomUserid(null)).toBeNull();
  });

  describe('parseIdList', () => {
    it('支持数组 / JSON 字符串 / 分隔符字符串，去重且过滤非法值', () => {
      expect(parseIdList([301, '302', 301, 0, -1, 'x'])).toEqual([301, 302]);
      expect(parseIdList('[301,302]')).toEqual([301, 302]);
      expect(parseIdList('301|302;303,304')).toEqual([301, 302, 303, 304]);
      expect(parseIdList('')).toEqual([]);
    });
  });

  describe('parsePersonMap / parsePersonMapText', () => {
    it('JSON 数组与 { persons } 均容错解析（含蛇形字段别名）', () => {
      const fromArray = parsePersonMap([
        { person_id: 1, phone: '13800000001', wecom_userid: 'w1', expert_ids: '301|302' },
      ]);
      expect(fromArray[0]).toMatchObject({
        personId: 1,
        normalizedPhone: '13800000001',
        wecomUserid: 'w1',
        expertIds: [301, 302],
        staffIds: [],
      });
      const fromWrapped = parsePersonMap({
        persons: [{ personId: 2, expertIds: [303], staffIds: '[12,13]' }],
      });
      expect(fromWrapped).toHaveLength(1);
      expect(fromWrapped[0].staffIds).toEqual([12, 13]);
      // 缺 personId 的条目录被忽略
      expect(parsePersonMap([{ phone: '13800000001' }])).toEqual([]);
    });

    it('CSV 解析：带引号/CRLF/数组列，按表头映射', () => {
      const csv = [
        'personId,phone,wecomUserid,expertIds,guideIds,staffIds,baseUserIds',
        '101,13800000001,zhangxl,"[301,302]",11,12,34',
        '102,+86 138-0000-0002,lisi,303,,13|14,',
      ].join('\r\n');
      const parsed = parsePersonMapText(csv);
      expect(parsed).toHaveLength(2);
      expect(parsed[0]).toMatchObject({
        personId: 101,
        normalizedPhone: '13800000001',
        wecomUserid: 'zhangxl',
        expertIds: [301, 302],
        staffIds: [12],
        baseUserIds: [34],
      });
      expect(parsed[1].normalizedPhone).toBe('13800000002');
      expect(parsed[1].staffIds).toEqual([13, 14]);
    });

    it('parseCsvRows 支持转义双引号', () => {
      expect(parseCsvRows('a,b\n"x""y",z')).toEqual([
        ['a', 'b'],
        ['x"y', 'z'],
      ]);
    });

    it('JSON 文本解析', () => {
      const parsed = parsePersonMapText(JSON.stringify(MAPPINGS));
      expect(parsed).toHaveLength(2);
    });

    it('mono 批 2 导出格式：顶层元字段 + persons；personId 为 null 的条目跳过并计数', () => {
      const monoExport = {
        format: 'person-master-map',
        version: 1,
        encoding: 'utf-8',
        generatedAt: '2026-12-27T10:00:00.000Z',
        mode: 'dry-run',
        note: 'preview',
        fields: [
          'personId',
          'personName',
          'phone',
          'wecomUserid',
          'expertIds',
          'guideIds',
          'staffIds',
          'baseUserIds',
        ],
        persons: [
          {
            personId: 101,
            personName: '张三',
            phone: '13800000001',
            wecomUserid: 'zhangxl',
            expertIds: [301],
            guideIds: [],
            staffIds: [12],
            baseUserIds: [34],
          },
          {
            personId: null,
            personName: '李四',
            phone: '13800000002',
            wecomUserid: null,
            expertIds: [],
            guideIds: [],
            staffIds: [],
            baseUserIds: [],
          },
        ],
      };
      const result = parsePersonMapTextWithStats(JSON.stringify(monoExport));
      expect(result.skipped).toBe(1);
      expect(result.mappings).toHaveLength(1);
      expect(result.mappings[0]).toMatchObject({
        personId: 101,
        normalizedPhone: '13800000001',
        wecomUserid: 'zhangxl',
        expertIds: [301],
        staffIds: [12],
        baseUserIds: [34],
      });
    });
  });

  describe('匹配计划', () => {
    const index = buildPersonIndex(parsePersonMap(MAPPINGS));

    it('channel_store_staff：external_id 命中 expertIds，只补空', () => {
      expect(planStoreStaffMatch({ id: 's1', externalId: 301, personExtId: null }, index)).toEqual({
        status: 'filled',
        personExtId: 101,
      });
      // 已有值保留不覆盖
      expect(planStoreStaffMatch({ id: 's2', externalId: 301, personExtId: 999 }, index)).toEqual({
        status: 'kept',
        existingPersonExtId: 999,
      });
      // 无命中 → 人工
      expect(
        planStoreStaffMatch({ id: 's3', externalId: 999, personExtId: null }, index),
      ).toMatchObject({ status: 'no_match' });
    });

    it('staff_accounts：staff_ext_id 命中 staffIds', () => {
      expect(planStaffAccountMatch({ id: 'a1', staffExtId: 13, personExtId: null }, index)).toEqual(
        { status: 'filled', personExtId: 102 },
      );
      expect(
        planStaffAccountMatch({ id: 'a2', staffExtId: 999, personExtId: null }, index).status,
      ).toBe('no_match');
    });

    it('employees：wecomUserid 优先，再规范化 phone 唯一命中', () => {
      // wecomUserid 命中（phone 无关）
      expect(
        planEmployeeMatch(
          { id: 'e1', wecomUserid: 'zhangxl', phone: null, personExtId: null },
          index,
        ),
      ).toEqual({ status: 'filled', personExtId: 101 });
      // wecomUserid 未命中 → 退化 phone 命中
      expect(
        planEmployeeMatch(
          { id: 'e2', wecomUserid: 'unknown', phone: '+86 138-0000-0002', personExtId: null },
          index,
        ),
      ).toEqual({ status: 'filled', personExtId: 102 });
      // 无有效手机号且企微未命中 → 人工
      expect(
        planEmployeeMatch(
          { id: 'e3', wecomUserid: 'unknown', phone: '', personExtId: null },
          index,
        ),
      ).toMatchObject({ status: 'no_match' });
      // 已有值保留
      expect(
        planEmployeeMatch(
          { id: 'e4', wecomUserid: 'zhangxl', phone: null, personExtId: 555 },
          index,
        ),
      ).toEqual({ status: 'kept', existingPersonExtId: 555 });
    });

    it('多命中不猜：同一 expertId/wecomUserid/phone 映射多个 person → ambiguous 带候选', () => {
      const dupIndex = buildPersonIndex(
        parsePersonMap([
          { ...MAPPINGS[0], personId: 101 },
          { ...MAPPINGS[0], personId: 201 },
          { personId: 202, phone: '13900000003' },
          { personId: 203, phone: '13900000003' },
        ]),
      );
      expect(
        planStoreStaffMatch({ id: 's', externalId: 301, personExtId: null }, dupIndex),
      ).toEqual({ status: 'ambiguous', candidates: [101, 201], reason: 'expertIds[301] 多命中' });
      expect(
        planEmployeeMatch(
          { id: 'e', wecomUserid: 'zhangxl', phone: null, personExtId: null },
          dupIndex,
        ).status,
      ).toBe('ambiguous');
      // 企微多命中直接判歧义，不再退化 phone
      expect(
        planEmployeeMatch(
          { id: 'e', wecomUserid: 'zhangxl', phone: '13900000003', personExtId: null },
          dupIndex,
        ).status,
      ).toBe('ambiguous');
      // 仅有 phone 多命中
      expect(
        planEmployeeMatch(
          { id: 'e', wecomUserid: null, phone: '13900000003', personExtId: null },
          dupIndex,
        ),
      ).toEqual({
        status: 'ambiguous',
        candidates: [202, 203],
        reason: 'phone[13900000003] 多命中',
      });
    });

    it('planRowToReport 仅对 ambiguous/no_match 出行', () => {
      expect(planRowToReport('employees', 'e1', 'k', { status: 'kept' })).toBeNull();
      expect(
        planRowToReport('employees', 'e1', 'k', { status: 'filled', personExtId: 1 }),
      ).toBeNull();
      expect(
        planRowToReport('employees', 'e2', 'wecom_userid=x', {
          status: 'ambiguous',
          candidates: [1, 2],
          reason: 'phone[1] 多命中',
        }),
      ).toEqual({
        table: 'employees',
        id: 'e2',
        key: 'wecom_userid=x',
        status: 'ambiguous',
        reason: 'phone[1] 多命中',
        candidates: [1, 2],
      });
    });
  });

  it('isDryRun / resolveMapFile 环境变量与位置参数', () => {
    expect(isDryRun('1')).toBe(true);
    expect(isDryRun('true')).toBe(true);
    expect(isDryRun('0')).toBe(false);
    expect(resolveMapFile(['node', 'x.ts', '/tmp/map.json'], {})).toBe('/tmp/map.json');
    expect(resolveMapFile(['node', 'x.ts'], { PERSON_MAP_FILE: '/tmp/env.json' })).toBe(
      '/tmp/env.json',
    );
    expect(resolveMapFile(['node', 'x.ts'], {})).toBeNull();
  });
});

import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { AreaCodePublicController } from './area-code-public.controller';

// @nestjs/throttler 6.x 把 @Throttle 的方法级配置写到方法函数自身的 metadata 上，
// 键为 `THROTTLER:LIMIT<name>` / `THROTTLER:TTL<name>`（见 throttler.constants.js）。
const LIMIT_KEY = 'THROTTLER:LIMITdefault';
const TTL_KEY = 'THROTTLER:TTLdefault';

describe('AreaCodePublicController 限流元数据', () => {
  it.each(['resolve', 'stores'] as const)(
    '%s：匿名公开接口限流为 30 次/分钟（防刷但不误伤正常扫码刷新/切店）',
    (method) => {
      const handler = AreaCodePublicController.prototype[method];
      expect(Reflect.getMetadata(LIMIT_KEY, handler)).toBe(30);
      expect(Reflect.getMetadata(TTL_KEY, handler)).toBe(60_000);
    },
  );
});

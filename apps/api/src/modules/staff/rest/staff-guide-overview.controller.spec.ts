import { describe, expect, it, vi } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { StaffGuideOverviewController } from './staff-guide-overview.controller';
import type { StaffIdentity } from '../staff.tokens';

function setup() {
  const service: any = {
    overview: vi.fn(async () => ({ ok: true })),
    detail: vi.fn(async () => ({ ok: true })),
  };
  return { controller: new StaffGuideOverviewController(service), service };
}

const dealer: StaffIdentity = {
  accountId: 'a1',
  staffExtId: 501,
  scope: 'DEALER',
  dealerId: 55,
  name: '经销商甲',
  identities: [],
};

describe('StaffGuideOverviewController', () => {
  it('GET /：days 缺省 30，dealerId 可选透传', async () => {
    const { controller, service } = setup();
    await controller.overview(dealer, {});
    expect(service.overview).toHaveBeenCalledWith(dealer, { days: 30 });
    await controller.overview(dealer, { days: '7', dealerId: '99' });
    expect(service.overview).toHaveBeenLastCalledWith(dealer, { days: 7, dealerId: 99 });
  });

  it('GET /：days 越界/非整数 → 400，不调服务', () => {
    const { controller, service } = setup();
    expect(() => controller.overview(dealer, { days: '0' })).toThrow(BadRequestException);
    expect(() => controller.overview(dealer, { days: '91' })).toThrow(BadRequestException);
    expect(() => controller.overview(dealer, { dealerId: '-1' })).toThrow(BadRequestException);
    expect(service.overview).not.toHaveBeenCalled();
  });

  it('GET /guides/:guideExtId：正整数校验 + 透传', async () => {
    const { controller, service } = setup();
    await controller.detail(dealer, '301', { days: '30' });
    expect(service.detail).toHaveBeenCalledWith(dealer, 301, { days: 30 });
    expect(() => controller.detail(dealer, 'abc', {})).toThrow(BadRequestException);
    expect(() => controller.detail(dealer, '0', {})).toThrow(BadRequestException);
    expect(service.detail).toHaveBeenCalledTimes(1);
  });
});

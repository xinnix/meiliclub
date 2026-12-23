import { Injectable } from '@nestjs/common';
import type { GuideStoresResponse } from '@meiliclub/shared';
import { BusinessException, ForbiddenBusinessException } from '../../../core/exceptions';
import { StaffMonoClientService } from '../../staff/services/staff-mono-client.service';
import {
  ItemcodeApiError,
  ItemcodeAuthError,
  ItemcodeConfigError,
  ItemcodeNetworkError,
} from '../../itemcode/services/itemcode-client.service';

export const CHANNEL_GUIDE_STORES_ERRORS = {
  CONFIG_MISSING: 'CHANNEL_GUIDE_STORES_CONFIG_MISSING',
  SCOPE_DENIED: 'CHANNEL_GUIDE_STORES_SCOPE_DENIED',
  UPSTREAM_AUTH: 'CHANNEL_GUIDE_STORES_UPSTREAM_AUTH',
  UPSTREAM_UNAVAILABLE: 'CHANNEL_GUIDE_STORES_UPSTREAM_UNAVAILABLE',
} as const;

/**
 * 管理端只读「美导与门店」（item 124）：
 * 透传 StaffMonoClientService.queryGuideStores（GET /open/mall/query/guide_stores），
 * 并把 Itemcode* 错误映射为 BusinessException：
 *   - 配置缺失 → 503 + 平台参数配置提示；
 *   - 上游 403 SCOPE_DENIED（如 dealerId 不存在/无权）→ 403；
 *   - 上游鉴权失败 → 502；其余上游/传输失败 → 503。
 */
@Injectable()
export class ChannelGuideStoresService {
  constructor(private readonly monoClient: StaffMonoClientService) {}

  async list(opts?: { dealerId?: number; keyword?: string }): Promise<GuideStoresResponse> {
    try {
      return await this.monoClient.queryGuideStores(opts);
    } catch (e) {
      if (e instanceof ItemcodeConfigError) {
        throw new BusinessException({
          message: `美导与门店查询暂不可用：${e.message}。请在管理后台「平台参数 → 一物一码」确认已启用并配置凭据。`,
          errorCode: CHANNEL_GUIDE_STORES_ERRORS.CONFIG_MISSING,
          statusCode: 503,
        });
      }
      if (e instanceof ItemcodeApiError && e.status === 403) {
        throw new ForbiddenBusinessException(
          e.message || '无权查看该范围的美导与门店数据',
          CHANNEL_GUIDE_STORES_ERRORS.SCOPE_DENIED,
        );
      }
      if (e instanceof ItemcodeAuthError) {
        throw new BusinessException({
          message: `一物一码开放通道鉴权失败：${e.message}`,
          errorCode: CHANNEL_GUIDE_STORES_ERRORS.UPSTREAM_AUTH,
          statusCode: 502,
        });
      }
      if (e instanceof ItemcodeNetworkError || e instanceof ItemcodeApiError) {
        throw new BusinessException({
          message: `美导与门店数据暂不可用：${e.message}`,
          errorCode: CHANNEL_GUIDE_STORES_ERRORS.UPSTREAM_UNAVAILABLE,
          statusCode: 503,
        });
      }
      throw e;
    }
  }
}

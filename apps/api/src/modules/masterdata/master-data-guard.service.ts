import { Injectable } from '@nestjs/common';
import {
  MASTER_DATA_DOMAIN_LABELS,
  MASTER_DATA_READONLY_ERROR_CODE,
  MASTER_DATA_READONLY_MESSAGE,
  MASTER_DATA_SETTING_KEYS,
  resolveMasterDataMode,
  resolveMasterDataModes,
  type MasterDataDomain,
  type MasterDataMode,
  type MasterDataModeView,
} from '@meiliclub/shared';
import { BusinessException } from '../../core/exceptions';
import { SettingsService } from '../settings/settings.service';

/**
 * 主数据托管模式守卫（item 234 P0）：
 * 读取 SettingsService 最新值（写入后 reload 缓存 → 热切换即时生效，无重启）。
 *
 * 域与受管数据对应关系：
 *   ORG_PERSON   → Employee（员工/顾问）、StoreStaff ↔ Employee 配对/手机号、企微组织同步
 *   STORE_DEALER → Store（externalId 非空 = Mono/Mono 同步门店；本地手工门店永远可编辑）
 *   PRODUCT_DICT → Product（itemcodeExternalId 非空 = 同步商品，商城商品受管字段联动）
 *   GUIDE_STORE  → 美导门店（只读透传 Mono guide_stores）
 *
 * 写保护统一抛 409 BusinessException，errorCode = MASTER_DATA_READONLY，details.domain 标明触发域。
 */
@Injectable()
export class MasterDataGuardService {
  constructor(private readonly settings: SettingsService) {}

  /** 某域当前生效模式（分域覆盖 LOCAL/MONO 优先，INHERIT/未配置继承总开关，默认 LOCAL） */
  getMode(domain: MasterDataDomain): MasterDataMode {
    return resolveMasterDataMode(
      this.settings.get(MASTER_DATA_SETTING_KEYS.source),
      this.settings.get(MASTER_DATA_SETTING_KEYS[domain]),
    );
  }

  /** 某域是否处于 Mono 只读托管 */
  isMono(domain: MasterDataDomain): boolean {
    return this.getMode(domain) === 'MONO';
  }

  /** 所有域生效模式（前端只读表现用；与后端同一套解析口径） */
  getAllModes(): MasterDataModeView {
    return resolveMasterDataModes((key) => this.settings.get(key));
  }

  /** 构造 409 只读业务异常（供路由在批量操作中列出冲突项等场景复用） */
  readonlyError(
    domain: MasterDataDomain,
    opts: { action?: string; conflictIds?: string[] } = {},
  ): BusinessException {
    const { action, conflictIds } = opts;
    const suffix =
      conflictIds && conflictIds.length > 0 ? `（冲突 ID：${conflictIds.join(', ')}）` : '';
    const prefix = action ? `[${action}] ` : '';
    return new BusinessException({
      message: `${prefix}${MASTER_DATA_READONLY_MESSAGE}${suffix}`,
      errorCode: MASTER_DATA_READONLY_ERROR_CODE,
      statusCode: 409,
      details: {
        domain,
        domainLabel: MASTER_DATA_DOMAIN_LABELS[domain],
        ...(action ? { action } : {}),
        ...(conflictIds && conflictIds.length > 0 ? { conflictIds } : {}),
      },
    });
  }

  /**
   * P1 预留通用写保护入口：域处于 MONO 时拒绝写操作。
   * P0 已在 store/employee/channel 路由按行粒度接入；后续商品域等可直接复用本方法。
   */
  assertDomainEditable(
    domain: MasterDataDomain,
    action?: string,
    opts: { conflictIds?: string[] } = {},
  ): void {
    if (this.isMono(domain)) {
      throw this.readonlyError(domain, { action, ...opts });
    }
  }
}

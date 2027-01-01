import { z } from 'zod';

/**
 * 主数据托管模式（item 234 P0）：
 *   LOCAL = 本地手工维护（默认，老系统/演示环境零影响）
 *   MONO  = 由上游 Mono 主数据同步，后台只读
 *
 * 总开关 MASTER_DATA_SOURCE + 分域覆盖 MASTER_DATA_MODE_<DOMAIN>（INHERIT 继承总开关）。
 * 永远本地不受影响：客户/订单/券/活动/内容/测肤/分账/商户进件/渠道绑定/活码/员工端钱包、
 * WecomDepartment 映射、ItemcodeCategory 倍率、本地归类 categoryId。
 */

export const MASTER_DATA_MODES = ['LOCAL', 'MONO'] as const;
export type MasterDataMode = (typeof MASTER_DATA_MODES)[number];
export const MasterDataModeSchema = z.enum(MASTER_DATA_MODES);

export const MASTER_DATA_OVERRIDES = ['INHERIT', 'LOCAL', 'MONO'] as const;
export type MasterDataOverride = (typeof MASTER_DATA_OVERRIDES)[number];

export const MASTER_DATA_DOMAINS = [
  'ORG_PERSON',
  'STORE_DEALER',
  'PRODUCT_DICT',
  'GUIDE_STORE',
] as const;
export type MasterDataDomain = (typeof MASTER_DATA_DOMAINS)[number];

/** 各域对应的分域覆盖配置 key（总开关固定 MASTER_DATA_SOURCE） */
export const MASTER_DATA_SETTING_KEYS = {
  source: 'MASTER_DATA_SOURCE',
  ORG_PERSON: 'MASTER_DATA_MODE_ORG_PERSON',
  STORE_DEALER: 'MASTER_DATA_MODE_STORE_DEALER',
  PRODUCT_DICT: 'MASTER_DATA_MODE_PRODUCT_DICT',
  GUIDE_STORE: 'MASTER_DATA_MODE_GUIDE_STORE',
} as const satisfies Record<'source' | MasterDataDomain, string>;

export const MASTER_DATA_DOMAIN_LABELS: Record<MasterDataDomain, string> = {
  ORG_PERSON: '员工 / 美容师 / 人员映射',
  STORE_DEALER: '经销商 / 门店',
  PRODUCT_DICT: '商品字典 / 商城商品联动',
  GUIDE_STORE: '美导门店',
};

export const MASTER_DATA_READONLY_ERROR_CODE = 'MASTER_DATA_READONLY';
export const MASTER_DATA_READONLY_MESSAGE =
  '该数据由上游 Mono 主数据同步维护，后台只读；请到 Mono 修改，或将主数据托管模式切回 LOCAL';

/**
 * 解析某域生效模式：显式覆盖 LOCAL/MONO 优先；INHERIT/未配置继承总开关；总开关默认 LOCAL。
 */
export function resolveMasterDataMode(
  source?: string | null,
  override?: string | null,
): MasterDataMode {
  const normalizedOverride = (override ?? '').trim().toUpperCase();
  if (normalizedOverride === 'LOCAL' || normalizedOverride === 'MONO') {
    return normalizedOverride;
  }
  return (source ?? '').trim().toUpperCase() === 'MONO' ? 'MONO' : 'LOCAL';
}

export interface MasterDataModeView {
  source: MasterDataMode;
  domains: Record<MasterDataDomain, MasterDataMode>;
}

/** 汇总所有域生效模式（get 读 SettingsService 最新值；前端只读展示与后端 guard 同口径） */
export function resolveMasterDataModes(
  read: (key: string) => string | undefined,
): MasterDataModeView {
  const source = resolveMasterDataMode(read(MASTER_DATA_SETTING_KEYS.source));
  const domains = Object.fromEntries(
    MASTER_DATA_DOMAINS.map((domain) => [
      domain,
      resolveMasterDataMode(
        read(MASTER_DATA_SETTING_KEYS.source),
        read(MASTER_DATA_SETTING_KEYS[domain]),
      ),
    ]),
  ) as Record<MasterDataDomain, MasterDataMode>;
  return { source, domains };
}

import type { CSSProperties } from 'react';
import { Alert } from 'antd';
import { Link } from 'react-router-dom';
import { MASTER_DATA_DOMAIN_LABELS, type MasterDataDomain } from '@meiliclub/shared';
import { useMasterDataModes } from '../hooks/useMasterDataModes';

export interface MasterDataModeBannerProps {
  /** 当前页面对应的主数据域 */
  domain: MasterDataDomain;
  style?: CSSProperties;
}

/**
 * 主数据托管模式提示条：该域为 MONO 时提示「由 Mono 同步，本页只读」并链接到同步状态页；
 * LOCAL 时不渲染（默认零干扰）。
 */
export function MasterDataModeBanner({ domain, style }: MasterDataModeBannerProps) {
  const { modes } = useMasterDataModes();
  if (modes.domains[domain] !== 'MONO') return null;
  return (
    <Alert
      type="warning"
      showIcon
      style={{ marginBottom: 12, ...style }}
      message="主数据托管模式：由 Mono 同步，本页只读"
      description={
        <span>
          「{MASTER_DATA_DOMAIN_LABELS[domain]}」受上游 Mono 主数据托管：新增/删除/主数据字段请到
          Mono 修改；本地补充字段（如简介、排序、承接上限、门店活码/备注等）仍可在本页维护。
          <Link to="/settings/itemcode" style={{ marginLeft: 8 }}>
            查看同步状态
          </Link>
        </span>
      }
    />
  );
}

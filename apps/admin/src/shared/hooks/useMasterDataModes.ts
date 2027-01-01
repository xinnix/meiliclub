import { useQuery } from '@tanstack/react-query';
import type { MasterDataModeView } from '@meiliclub/shared';
import { trpcClient } from '../dataProvider/dataProvider';
import type { LooseValue } from '../../types/api';

/** 加载/未授权时的兜底视图：全部 LOCAL（默认值，保证老环境零影响） */
export const DEFAULT_MASTER_DATA_MODES: MasterDataModeView = {
  source: 'LOCAL',
  domains: {
    ORG_PERSON: 'LOCAL',
    STORE_DEALER: 'LOCAL',
    PRODUCT_DICT: 'LOCAL',
    GUIDE_STORE: 'LOCAL',
  },
};

/** 读取主数据托管模式（masterdata.mode；后端即时生效，前端 30s 缓存避免频繁请求） */
export function useMasterDataModes() {
  const query = useQuery<MasterDataModeView>({
    queryKey: ['masterdata.mode'],
    queryFn: () =>
      (trpcClient as LooseValue).masterdata.mode.query() as Promise<MasterDataModeView>,
    staleTime: 30_000,
    retry: false,
  });
  return {
    modes: query.data ?? DEFAULT_MASTER_DATA_MODES,
    isLoading: query.isLoading,
    refetch: query.refetch,
  };
}

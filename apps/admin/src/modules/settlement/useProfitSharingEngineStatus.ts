import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ProfitSharingEngineStatus } from '@meiliclub/shared';
import { getTrpcClient } from '../../shared/trpc/trpcClient';
import type { LooseValue } from '../../types/api';

/** 引擎状态查询（三页共用；react-query 按同一 queryKey 去重） */
export function useProfitSharingEngineStatus() {
  const trpc = useMemo(() => getTrpcClient() as LooseValue, []);
  return useQuery({
    queryKey: ['settlement', 'profit-sharing', 'engine-status'],
    queryFn: () =>
      trpc.settlement.getProfitSharingEngineStatus.query() as Promise<ProfitSharingEngineStatus>,
  });
}

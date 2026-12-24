import { useCallback, useMemo, useState } from 'react';
import { Button, Card, Progress, Space, Tag, Typography } from 'antd';
import { RocketOutlined } from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { canAccessSetup, type SetupStatusResult } from '@meiliclub/shared';
import { useAuth } from '../../../shared/auth';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import type { LooseValue } from '../../../types/api';
import { ADMIN_BRAND_COLORS } from '../../../shared/theme/adminTheme';

export const SETUP_BANNER_DISMISS_KEY = 'meiliclub.setup-progress-banner.dismissed';

/**
 * 工作台顶部初始化进度横幅：
 * - 核心阶段未全部就绪时显示「已完成 x/6 阶段，下一步：xxx」
 * - 可本地收起（localStorage），全部核心阶段完成/手动完成初始化后自动隐藏
 * - 无初始化引导权限的账号静默不显示（不发请求、不刷 403）
 */
export const SetupProgressBanner = () => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const trpc = useMemo(() => getTrpcClient() as LooseValue, []);
  const [dismissed, setDismissed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(SETUP_BANNER_DISMISS_KEY) === '1';
    } catch {
      return false;
    }
  });

  const allowed = canAccessSetup(user);
  const query = useQuery({
    queryKey: ['system', 'setupStatus', 'banner'],
    queryFn: async () => (await trpc.system.setupStatus.query()) as SetupStatusResult,
    enabled: allowed && !dismissed,
    retry: false,
    refetchInterval: 60_000,
    staleTime: 30_000,
  });

  const dismiss = useCallback(() => {
    try {
      localStorage.setItem(SETUP_BANNER_DISMISS_KEY, '1');
    } catch {
      // localStorage 不可用（隐私模式等）时仅本次会话隐藏
    }
    setDismissed(true);
  }, []);

  if (!allowed || dismissed) return null;
  const data = query.data;
  if (!data || data.coreCompleted || data.completedAt) return null;

  const percent =
    data.coreStageTotal > 0 ? Math.round((data.coreStageCompleted / data.coreStageTotal) * 100) : 0;

  return (
    <Card
      size="small"
      style={{
        marginBottom: 16,
        borderColor: ADMIN_BRAND_COLORS.primary,
        background: ADMIN_BRAND_COLORS.primaryBg,
      }}
      styles={{ body: { padding: '12px 16px' } }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          flexWrap: 'wrap',
        }}
      >
        <Space size={10} wrap>
          <RocketOutlined style={{ color: ADMIN_BRAND_COLORS.primary, fontSize: 18 }} />
          <Typography.Text strong>系统初始化引导</Typography.Text>
          <Tag color="purple" style={{ marginInlineEnd: 0 }}>
            已完成 {data.coreStageCompleted}/{data.coreStageTotal} 阶段
          </Tag>
          <Typography.Text style={{ fontSize: 13 }}>
            {data.nextStep
              ? `下一步：${data.nextStep.stageTitle} · ${data.nextStep.title}`
              : '核心阶段已全部就绪，可前往初始化引导页确认完成'}
          </Typography.Text>
        </Space>
        <Space size={8}>
          <Button type="primary" size="small" onClick={() => navigate('/setup')}>
            去处理
          </Button>
          <Button type="text" size="small" onClick={dismiss}>
            收起
          </Button>
        </Space>
      </div>
      <Progress
        percent={percent}
        showInfo={false}
        size="small"
        strokeColor={ADMIN_BRAND_COLORS.primary}
        style={{ marginTop: 8, marginBottom: 0 }}
      />
    </Card>
  );
};

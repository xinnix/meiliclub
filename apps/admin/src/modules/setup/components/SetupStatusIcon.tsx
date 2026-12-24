import {
  CheckCircleFilled,
  ClockCircleOutlined,
  CloseCircleFilled,
  ExclamationCircleFilled,
  FormOutlined,
  LockOutlined,
  MinusCircleOutlined,
  SyncOutlined,
} from '@ant-design/icons';
import { Tag } from 'antd';
import type { SetupStageStatus, SetupStepStatus } from '@meiliclub/shared';
import { STAGE_STATUS_META, STEP_STATUS_META } from '../constants';

type AnyStatus = SetupStepStatus | SetupStageStatus;

const ICONS: Record<AnyStatus, { node: React.ReactNode; color: string }> = {
  ready: { node: <CheckCircleFilled />, color: '#52c41a' },
  complete: { node: <CheckCircleFilled />, color: '#52c41a' },
  pending: { node: <ClockCircleOutlined />, color: '#bfbfbf' },
  in_progress: { node: <SyncOutlined spin />, color: '#6E4BC4' },
  blocked: { node: <CloseCircleFilled />, color: '#ff4d4f' },
  probe_failed: { node: <ExclamationCircleFilled />, color: '#fa8c16' },
  manual_pending: { node: <FormOutlined />, color: '#1677ff' },
  skipped: { node: <MinusCircleOutlined />, color: '#bfbfbf' },
  locked: { node: <LockOutlined />, color: '#bfbfbf' },
};

export const SetupStatusIcon = ({ status, size = 16 }: { status: AnyStatus; size?: number }) => {
  const icon = ICONS[status] ?? ICONS.pending;
  return (
    <span style={{ color: icon.color, fontSize: size, lineHeight: 1, display: 'inline-flex' }}>
      {icon.node}
    </span>
  );
};

export const SetupStepStatusTag = ({ status }: { status: SetupStepStatus }) => {
  const meta = STEP_STATUS_META[status];
  return (
    <Tag color={meta.color} style={{ marginInlineEnd: 0 }}>
      {meta.label}
    </Tag>
  );
};

export const SetupStageStatusTag = ({ status }: { status: SetupStageStatus }) => {
  const meta = STAGE_STATUS_META[status];
  return (
    <Tag color={meta.color} style={{ marginInlineEnd: 0 }}>
      {meta.label}
    </Tag>
  );
};

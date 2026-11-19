import { GroupCards } from '../components/GroupCards';
import { KfStrategyGroupCard } from './KfSettingsPage';

/** 业务参数：文案/开关/阈值类，随业务口径调整（运营期配置） */
export const BusinessSettingsPage = () => (
  <GroupCards kind="business" overrides={{ kf_strategy: () => <KfStrategyGroupCard /> }} />
);

import { GroupCards } from '../components/GroupCards';
import { KfAccessGroupCard } from './kf-group-cards';

/** 客服接待：微信客服的接入凭据（kf_access）与策略/话术/合规/媒体回执四组（2026-12-06 自微信生态拆出独立 Tab） */
export const KfSettingsPage = () => (
  <GroupCards tabKey="kf" overrides={{ kf_access: () => <KfAccessGroupCard /> }} />
);

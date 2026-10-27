import { AiTabNotice, GroupCards } from '../components/GroupCards';

/** AI 参数：LLM 兜底模型、向量检索、领域包提示词分层、经营洞察机器人 */
export const AiSettingsPage = () => <GroupCards tabKey="ai" notice={<AiTabNotice />} />;

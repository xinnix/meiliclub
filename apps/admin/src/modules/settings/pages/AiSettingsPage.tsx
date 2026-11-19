import { AiTabNotice, GroupCards } from '../components/GroupCards';

/** AI 参数：LLM 兜底模型、向量检索、知识文档导入、领域包、经营洞察机器人 */
export const AiSettingsPage = () => <GroupCards tabKey="ai" notices={<AiTabNotice />} />;

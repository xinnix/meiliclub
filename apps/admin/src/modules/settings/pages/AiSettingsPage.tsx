import { Card, Divider, Space, Typography } from 'antd';
import { isSuperAdminUser } from '@meiliclub/shared';
import { useAuth } from '../../../shared/auth';
import { EmbeddedContext } from '../../../shared/components';
import { LlmConfigListPage } from '../../llm-config/pages/LlmConfigListPage';
import { AiTabNotice, GroupCards } from '../components/GroupCards';

/**
 * AI 与模型接入（/settings/ai）：
 * - 上半区：内嵌原 LlmConfigListPage（LLM 凭据与模型列表，按 llmconfig:read 权限展示）；
 * - 下半区：AI 参数配置组（默认模型选择、向量检索、知识导入、领域包、经营洞察机器人）。
 */
export const AiSettingsPage = () => {
  const { user } = useAuth();
  const canLlmConfig =
    isSuperAdminUser(user) || (user?.permissions ?? []).includes('llmconfig:read');

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      {canLlmConfig && (
        <Card
          size="small"
          title="模型接入列表（LLM 凭据）"
          extra={
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              维护 API 地址 / 密钥 / 模型，供下方默认接入与 Agent 场景选用
            </Typography.Text>
          }
        >
          <EmbeddedContext.Provider value={true}>
            <LlmConfigListPage />
          </EmbeddedContext.Provider>
        </Card>
      )}
      {canLlmConfig && (
        <Divider orientation="left" orientationMargin={0} style={{ margin: '4px 0' }}>
          <Typography.Text strong>AI 参数与默认模型选择</Typography.Text>
        </Divider>
      )}
      <GroupCards tabKey="ai" notices={<AiTabNotice />} />
    </Space>
  );
};

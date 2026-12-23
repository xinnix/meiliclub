import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  Avatar,
  Card,
  Descriptions,
  Drawer,
  Empty,
  List,
  Progress,
  Space,
  Spin,
  Tag,
  Typography,
} from 'antd';
import { LockOutlined, UserOutlined } from '@ant-design/icons';
import { Link } from 'react-router-dom';
import dayjs from 'dayjs';
import { SKIN_QUESTIONNAIRE, type SkinMetricView, type SkinRecommend } from '@meiliclub/shared';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import { ADMIN_BRAND_COLORS } from '../../../shared/theme/adminTheme';

export interface SkinReportDetailData {
  id: string;
  userId: string;
  contactId: string | null;
  customerId: string;
  user: {
    id: string;
    nickname: string | null;
    avatar: string | null;
    phone: string | null;
  };
  source: string;
  skinType: string;
  concerns: string[];
  summary: string;
  advice: string[];
  answers: Record<string, string> | null;
  overallScore: number | null;
  metricViews: SkinMetricView[];
  recommend: SkinRecommend;
  hasPhoto: boolean;
  consentAt: string | null;
  hasClaimedCouponAfter: boolean;
  hasOrderedAfter: boolean;
  reportedAt: string;
  createdAt: string;
}

const QUESTION_LABELS: Record<string, string> = Object.fromEntries(
  SKIN_QUESTIONNAIRE.map((q) => [q.key, q.question]),
);

function scoreColor(score: number | null): string {
  if (score == null) return '#8c8c8c';
  if (score >= 80) return '#52c41a';
  if (score >= 60) return ADMIN_BRAND_COLORS.primary;
  return '#fa8c16';
}

export interface SkinReportDetailDrawerProps {
  reportId: string | null;
  onClose: () => void;
}

/**
 * 单条测肤报告详情右侧抽屉：
 * 复用在「测肤洞察（/skin-reports）」与「客户 360 详情页 → 测肤记录 Tab」两处。
 * 隐私红线：绝不展示人脸原图，仅标注是否经用户授权上传评估照片。
 */
export function SkinReportDetailDrawer({ reportId, onClose }: SkinReportDetailDrawerProps) {
  const detailQuery = useQuery<SkinReportDetailData>({
    queryKey: ['skin-report-detail', reportId],
    enabled: Boolean(reportId),
    queryFn: () => getTrpcClient().skin.report.getOne.query({ id: reportId! }),
  });

  const detail = detailQuery.data;
  const serviceItems = detail?.recommend?.items.filter((i) => i.kind === 'service') ?? [];
  const goodsItems = detail?.recommend?.items.filter((i) => i.kind === 'goods') ?? [];

  return (
    <Drawer
      title="测肤报告详情"
      placement="right"
      width={720}
      open={Boolean(reportId)}
      onClose={onClose}
      destroyOnClose
    >
      {detailQuery.isLoading ? (
        <div style={{ textAlign: 'center', padding: '48px 0' }}>
          <Spin tip="加载测肤报告..." />
        </div>
      ) : detailQuery.isError ? (
        <Alert
          type="error"
          showIcon
          message="加载测肤报告失败"
          description={
            detailQuery.error instanceof Error ? detailQuery.error.message : '请稍后重试'
          }
        />
      ) : !detail ? (
        <Empty description="暂无报告数据" />
      ) : (
        <Space direction="vertical" size={16} style={{ width: '100%' }}>
          {/* 基础信息与客户 360 入口 */}
          <Card size="small">
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: 12,
                marginBottom: 12,
              }}
            >
              <Space>
                <Avatar src={detail.user.avatar || undefined} icon={<UserOutlined />} />
                <div>
                  <div style={{ fontWeight: 600 }}>
                    <Link to={`/customers/${detail.customerId}`} onClick={onClose}>
                      {detail.user.nickname || '未命名顾客'}
                    </Link>
                  </div>
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    {detail.user.phone || '未留手机号'}
                  </Typography.Text>
                </div>
              </Space>
              <Space wrap>
                <Tag color={detail.source === 'DEVICE' ? 'purple' : 'blue'}>
                  {detail.source === 'DEVICE' ? '仪器报告导入' : '顾客自助测肤'}
                </Tag>
                <Tag color="geekblue">{detail.skinType}</Tag>
                {detail.hasClaimedCouponAfter && <Tag color="green">测肤后已领券</Tag>}
                {detail.hasOrderedAfter && <Tag color="gold">测肤后已下单</Tag>}
              </Space>
            </div>

            <Descriptions size="small" column={2} bordered>
              <Descriptions.Item label="测肤时间">
                {dayjs(detail.reportedAt).format('YYYY-MM-DD HH:mm:ss')}
              </Descriptions.Item>
              <Descriptions.Item label="综合展示分">
                {detail.overallScore != null ? (
                  <Typography.Text strong style={{ color: scoreColor(detail.overallScore) }}>
                    {detail.overallScore} / 100
                  </Typography.Text>
                ) : (
                  '—'
                )}
              </Descriptions.Item>
              <Descriptions.Item label="主要肌肤困扰" span={2}>
                {detail.concerns.length > 0 ? (
                  <Space size={4} wrap>
                    {detail.concerns.map((c) => (
                      <Tag key={c} color="volcano">
                        {c}
                      </Tag>
                    ))}
                  </Space>
                ) : (
                  '无明显困扰'
                )}
              </Descriptions.Item>
              <Descriptions.Item label="照片授权与隐私" span={2}>
                <Space size={6}>
                  <LockOutlined style={{ color: '#8c8c8c' }} />
                  <span>
                    {detail.hasPhoto ? '含评估照片（已按隐私合规隐藏原图）' : '无照片或已到期清理'}
                  </span>
                  {detail.consentAt && (
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      · 授权于 {dayjs(detail.consentAt).format('YYYY-MM-DD HH:mm')}
                    </Typography.Text>
                  )}
                </Space>
              </Descriptions.Item>
            </Descriptions>
          </Card>

          {/* 一句话评估与护理建议 */}
          <Card size="small" title="评估结论与护理建议">
            <Typography.Paragraph style={{ marginBottom: 12 }}>
              {detail.summary}
            </Typography.Paragraph>
            {detail.advice.length > 0 && (
              <List
                size="small"
                bordered
                dataSource={detail.advice}
                renderItem={(item, idx) => (
                  <List.Item>
                    <Typography.Text strong style={{ marginRight: 8 }}>
                      {idx + 1}.
                    </Typography.Text>
                    {item}
                  </List.Item>
                )}
              />
            )}
          </Card>

          {/* 六项肌肤指标评分 */}
          <Card
            size="small"
            title="六项肤质维度评分"
            extra={
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                基于 1-5 档位派生展示分（油分为中性刻度）
              </Typography.Text>
            }
          >
            {detail.metricViews.length === 0 ? (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="无维度评分数据" />
            ) : (
              <Space direction="vertical" size={10} style={{ width: '100%' }}>
                {detail.metricViews.map((m) => (
                  <div
                    key={m.key}
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '92px 68px 1fr 64px',
                      alignItems: 'center',
                      gap: 8,
                    }}
                  >
                    <Typography.Text strong>{m.name}</Typography.Text>
                    <Tag style={{ margin: 0, textAlign: 'center' }}>{m.levelLabel}</Tag>
                    <Progress
                      percent={m.score}
                      showInfo={false}
                      size="small"
                      strokeColor={
                        m.direction === 'neutral'
                          ? '#722ed1'
                          : m.score >= 80
                            ? '#52c41a'
                            : m.score >= 60
                              ? ADMIN_BRAND_COLORS.primary
                              : '#fa8c16'
                      }
                    />
                    <Typography.Text type="secondary" style={{ textAlign: 'right', fontSize: 12 }}>
                      {m.score} 分（{m.level} 档）
                    </Typography.Text>
                  </div>
                ))}
              </Space>
            )}
          </Card>

          {/* 冻结的推荐方案快照 */}
          <Card
            size="small"
            title={`推荐方案快照（共 ${detail.recommend?.items.length ?? 0} 项）`}
            extra={
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                报告生成时冻结，后续改价不回写
              </Typography.Text>
            }
          >
            {serviceItems.length === 0 && goodsItems.length === 0 ? (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="该报告暂无推荐项目或商品" />
            ) : (
              <Space direction="vertical" size={12} style={{ width: '100%' }}>
                {serviceItems.length > 0 && (
                  <div>
                    <Typography.Text strong style={{ display: 'block', marginBottom: 6 }}>
                      到店护肤服务（{serviceItems.length}）
                    </Typography.Text>
                    <List
                      size="small"
                      bordered
                      dataSource={serviceItems}
                      renderItem={(item) => (
                        <List.Item
                          extra={
                            <Typography.Text strong style={{ color: ADMIN_BRAND_COLORS.primary }}>
                              ¥{item.price}
                            </Typography.Text>
                          }
                        >
                          <List.Item.Meta
                            title={
                              <Space size={6}>
                                <Tag color="purple">到店服务</Tag>
                                <span>{item.name}</span>
                              </Space>
                            }
                            description={item.reason}
                          />
                        </List.Item>
                      )}
                    />
                  </div>
                )}

                {goodsItems.length > 0 && (
                  <div>
                    <Typography.Text strong style={{ display: 'block', marginBottom: 6 }}>
                      居家护肤商品（{goodsItems.length}）
                    </Typography.Text>
                    <List
                      size="small"
                      bordered
                      dataSource={goodsItems}
                      renderItem={(item) => (
                        <List.Item
                          extra={
                            <Typography.Text strong style={{ color: ADMIN_BRAND_COLORS.primary }}>
                              ¥{item.price}
                            </Typography.Text>
                          }
                        >
                          <List.Item.Meta
                            title={
                              <Space size={6}>
                                <Tag color="blue">居家商品</Tag>
                                <span>{item.name}</span>
                              </Space>
                            }
                            description={item.reason}
                          />
                        </List.Item>
                      )}
                    />
                  </div>
                )}
              </Space>
            )}
          </Card>

          {/* 问卷快照 */}
          {detail.answers && Object.keys(detail.answers).length > 0 && (
            <Card size="small" title="测肤问卷快照">
              <Descriptions size="small" column={2} bordered>
                {Object.entries(detail.answers).map(([key, val]) => (
                  <Descriptions.Item key={key} label={QUESTION_LABELS[key] ?? key}>
                    {val}
                  </Descriptions.Item>
                ))}
              </Descriptions>
            </Card>
          )}
        </Space>
      )}
    </Drawer>
  );
}

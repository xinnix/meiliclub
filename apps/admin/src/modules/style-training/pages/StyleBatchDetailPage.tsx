import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Descriptions,
  Divider,
  Form,
  Input,
  Popconfirm,
  Select,
  Space,
  Spin,
  Table,
  Tag,
  message,
} from 'antd';
import { ArrowLeftOutlined, DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';
import { useNavigate, useParams } from 'react-router-dom';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import type { LooseValue } from '../../../types/api';
import {
  STYLE_BATCH_STATUS_META,
  STYLE_FORMALITY_OPTIONS,
  STYLE_SCENE_TAG_LABEL,
  STYLE_SCENE_TAG_OPTIONS,
  STYLE_SOURCE_TYPE_LABEL,
  type StyleBatchRecord,
  type StyleExampleItem,
} from '../constants';

const POLL_MS = 5000;

export function StyleBatchDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const trpcClient = getTrpcClient() as LooseValue;
  const [form] = Form.useForm();

  const [batch, setBatch] = useState<StyleBatchRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [examples, setExamples] = useState<StyleExampleItem[]>([]);

  const reload = useCallback(async () => {
    if (!id) return;
    try {
      const r: StyleBatchRecord = await trpcClient.styleTraining.getOne.query({ id });
      setBatch(r);
      setExamples(r.examples ?? []);
      // 仅在未编辑过时回填（首次加载）
      if (!form.isFieldsTouched()) {
        form.setFieldsValue({
          overview: r.styleProfileDraft?.overview,
          formality: r.styleProfileDraft?.formality ?? 'FRIENDLY',
          traits: (r.styleProfileDraft?.traits ?? []).map((t) => ({ text: t })),
          vocabulary: (r.styleProfileDraft?.vocabulary ?? []).map((text) => ({ text })),
          taboos: (r.styleProfileDraft?.taboos ?? []).map((t) => ({ text: t })),
        });
      }
    } catch (e) {
      message.error(`加载失败：${e?.message ?? e}`);
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  useEffect(() => {
    void reload();
  }, [reload]);

  // 提炼中 5s 轮询（卸载清 timer）
  const status = batch?.status;
  useEffect(() => {
    if (status !== 'ANALYZING') return;
    const timer = setInterval(() => void reload(), POLL_MS);
    return () => clearInterval(timer);
  }, [status, reload]);

  const editable = status === 'PENDING_REVIEW';

  const run = async (fn: () => Promise<unknown>, okMsg: string) => {
    setSaving(true);
    try {
      await fn();
      message.success(okMsg);
      await reload();
    } catch (e) {
      message.error(`操作失败：${e?.message ?? e}`);
    } finally {
      setSaving(false);
    }
  };

  const saveDraft = async () => {
    const values = await form.validateFields();
    const clean = (arr?: { text?: string }[]) =>
      (arr ?? []).map((x) => (x.text ?? '').trim()).filter(Boolean);
    await run(
      () =>
        trpcClient.styleTraining.updateDraft.mutate({
          id,
          styleProfile: {
            overview: (values.overview ?? '').trim(),
            traits: clean(values.traits),
            vocabulary: clean(values.vocabulary),
            taboos: clean(values.taboos),
            formality: values.formality,
          },
          examples,
        }),
      '草稿已保存',
    );
  };

  const exampleColumns: ColumnsType<StyleExampleItem> = [
    {
      title: '场景',
      dataIndex: 'sceneTag',
      width: 110,
      render: (val: string, record) =>
        editable ? (
          <Select
            size="small"
            options={STYLE_SCENE_TAG_OPTIONS}
            value={val}
            style={{ width: 90 }}
            onChange={(v) =>
              setExamples((prev) => prev.map((e) => (e === record ? { ...e, sceneTag: v } : e)))
            }
          />
        ) : (
          (STYLE_SCENE_TAG_LABEL[val] ?? val)
        ),
    },
    {
      title: '客户消息',
      dataIndex: 'customerMsg',
      ellipsis: true,
      render: (v: string) => v.replace(/\n/g, ' '),
    },
    {
      title: '客服回复',
      dataIndex: 'servicerReply',
      ellipsis: true,
      render: (v: string) => v.replace(/\n/g, ' '),
    },
    ...(editable
      ? [
          {
            title: '',
            key: 'op',
            width: 50,
            render: (_: unknown, record: StyleExampleItem) => (
              <Button
                type="text"
                size="small"
                danger
                icon={<DeleteOutlined />}
                onClick={() => setExamples((prev) => prev.filter((e) => e !== record))}
              />
            ),
          } as ColumnsType<StyleExampleItem>[number],
        ]
      : []),
  ];

  if (loading) return <Spin style={{ display: 'block', margin: '80px auto' }} />;
  if (!batch) return <Alert type="error" message="批次不存在" />;

  const statusMeta = STYLE_BATCH_STATUS_META[status ?? ''];

  return (
    <Card
      title={
        <Space>
          <Button type="text" icon={<ArrowLeftOutlined />} onClick={() => navigate('/kf/style')} />
          语气批次详情
          <Tag color={statusMeta?.color}>{statusMeta?.label ?? status}</Tag>
        </Space>
      }
      extra={
        <Space>
          {status === 'DRAFT' && (
            <Button
              type="primary"
              loading={saving}
              onClick={() =>
                run(() => trpcClient.styleTraining.analyze.mutate({ id }), '已开始提炼')
              }
            >
              开始提炼
            </Button>
          )}
          {status === 'FAILED' && (
            <Button
              type="primary"
              loading={saving}
              onClick={() =>
                run(() => trpcClient.styleTraining.analyze.mutate({ id }), '已重新开始提炼')
              }
            >
              重新提炼
            </Button>
          )}
          {editable && (
            <>
              <Button loading={saving} onClick={saveDraft}>
                保存草稿
              </Button>
              <Popconfirm
                title="确认生效？"
                description="写入客服接待语气（旧生效批次自动回滚归档）"
                onConfirm={() =>
                  run(() => trpcClient.styleTraining.applyBatch.mutate({ id }), '已生效到客服接待')
                }
              >
                <Button type="primary" loading={saving}>
                  生效
                </Button>
              </Popconfirm>
            </>
          )}
          {status === 'APPLIED' && (
            <Popconfirm
              title="确认回滚？"
              description="清除客服接待的语气画像并归档本批次示例"
              onConfirm={() => run(() => trpcClient.styleTraining.retire.mutate({ id }), '已回滚')}
            >
              <Button danger loading={saving}>
                回滚
              </Button>
            </Popconfirm>
          )}
          {['DRAFT', 'FAILED', 'RETIRED'].includes(status ?? '') && (
            <Popconfirm
              title="确认删除该批次？"
              onConfirm={() =>
                run(async () => {
                  await trpcClient.styleTraining.deleteBatch.mutate({ id });
                  navigate('/kf/style');
                }, '已删除')
              }
            >
              <Button danger loading={saving}>
                删除
              </Button>
            </Popconfirm>
          )}
        </Space>
      }
    >
      <Descriptions size="small" column={3}>
        <Descriptions.Item label="来源">
          {STYLE_SOURCE_TYPE_LABEL[batch.sourceType] ?? batch.sourceType}
          {batch.fileName ? ` · ${batch.fileName}` : ''}
        </Descriptions.Item>
        <Descriptions.Item label="对话对数">{batch.stats?.pairCount ?? '—'}</Descriptions.Item>
        <Descriptions.Item label="消息轮次">{batch.stats?.turnCount ?? '—'}</Descriptions.Item>
        <Descriptions.Item label="创建人">{batch.createdBy?.username ?? '—'}</Descriptions.Item>
        <Descriptions.Item label="生效人">{batch.appliedBy?.username ?? '—'}</Descriptions.Item>
        <Descriptions.Item label="生效时间">
          {batch.appliedAt ? new Date(batch.appliedAt).toLocaleString() : '—'}
        </Descriptions.Item>
      </Descriptions>

      {status === 'ANALYZING' && (
        <Alert
          style={{ marginTop: 16 }}
          type="info"
          showIcon
          message="AI 提炼中，页面每 5 秒自动刷新…"
        />
      )}
      {status === 'FAILED' && batch.analysisError && (
        <Alert
          style={{ marginTop: 16 }}
          type="error"
          showIcon
          message={`提炼失败：${batch.analysisError}`}
        />
      )}

      <Divider orientation="left">
        语气画像（{editable ? '可编辑，保存后待生效' : '提炼结果'}）
      </Divider>
      <Form form={form} layout="vertical" disabled={!editable} style={{ maxWidth: 760 }}>
        <Form.Item
          label="整体风格（一段话）"
          name="overview"
          rules={[{ required: true, message: '整体风格描述不能为空' }]}
        >
          <Input.TextArea rows={4} maxLength={500} showCount />
        </Form.Item>
        <Form.Item label="整体正式度" name="formality" style={{ maxWidth: 240 }}>
          <Select options={STYLE_FORMALITY_OPTIONS} />
        </Form.Item>
        <Form.Item label="语气特征（短句，3-8 条）" name="traits">
          <Form.List name="traits">
            {(fields, { add, remove }) => (
              <>
                {fields.map((field) => (
                  <Space key={field.key} style={{ display: 'flex', marginBottom: 4 }} align="start">
                    <Form.Item name={[field.name, 'text']} noStyle>
                      <Input
                        style={{ width: 520 }}
                        maxLength={80}
                        placeholder="如：习惯用「姐妹」称呼客户"
                      />
                    </Form.Item>
                    <Button
                      type="text"
                      danger
                      icon={<DeleteOutlined />}
                      onClick={() => remove(field.name)}
                    />
                  </Space>
                ))}
                <Button size="small" icon={<PlusOutlined />} onClick={() => add()}>
                  添加特征
                </Button>
              </>
            )}
          </Form.List>
        </Form.Item>
        <Form.Item label="高频用语（口头禅，最多 15 个）" name="vocabulary">
          <Form.List name="vocabulary">
            {(fields, { add, remove }) => (
              <>
                {fields.map((field) => (
                  <Space key={field.key} style={{ display: 'flex', marginBottom: 4 }} align="start">
                    <Form.Item name={[field.name, 'text']} noStyle>
                      <Input
                        style={{ width: 520 }}
                        maxLength={30}
                        placeholder="如：宝子、姐妹们、冲鸭"
                      />
                    </Form.Item>
                    <Button
                      type="text"
                      danger
                      icon={<DeleteOutlined />}
                      onClick={() => remove(field.name)}
                    />
                  </Space>
                ))}
                <Button size="small" icon={<PlusOutlined />} onClick={() => add()}>
                  添加用语
                </Button>
              </>
            )}
          </Form.List>
        </Form.Item>
        <Form.Item label="语气禁忌（最多 5 条）" name="taboos">
          <Form.List name="taboos">
            {(fields, { add, remove }) => (
              <>
                {fields.map((field) => (
                  <Space key={field.key} style={{ display: 'flex', marginBottom: 4 }} align="start">
                    <Form.Item name={[field.name, 'text']} noStyle>
                      <Input
                        style={{ width: 520 }}
                        maxLength={80}
                        placeholder="如：不用命令句、不催单"
                      />
                    </Form.Item>
                    <Button
                      type="text"
                      danger
                      icon={<DeleteOutlined />}
                      onClick={() => remove(field.name)}
                    />
                  </Space>
                ))}
                <Button size="small" icon={<PlusOutlined />} onClick={() => add()}>
                  添加禁忌
                </Button>
              </>
            )}
          </Form.List>
        </Form.Item>
      </Form>

      <Divider orientation="left">示例话术（接待时按客户消息检索注入，最多 20 条）</Divider>
      <Button
        size="small"
        icon={<PlusOutlined />}
        disabled={!editable}
        style={{ marginBottom: 8 }}
        onClick={() =>
          setExamples((prev) => [
            ...prev,
            { sceneTag: 'OTHER', customerMsg: '', servicerReply: '' },
          ])
        }
      >
        添加示例
      </Button>
      <Table
        rowKey={(_, i) => String(i)}
        size="small"
        columns={exampleColumns}
        dataSource={examples}
        pagination={false}
        locale={{ emptyText: '暂无示例话术' }}
      />
      {editable && examples.some((e) => !e.customerMsg.trim() || !e.servicerReply.trim()) && (
        <Alert
          style={{ marginTop: 8 }}
          type="warning"
          showIcon
          message="存在客户消息或客服回复为空的示例，保存时会自动丢弃"
        />
      )}
    </Card>
  );
}

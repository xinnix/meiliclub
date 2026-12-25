import { useEffect, useState } from 'react';
import {
  App as AntApp,
  DatePicker,
  Drawer,
  Form,
  Input,
  Select,
  Space,
  Typography,
  Upload,
  Button,
  Image,
} from 'antd';
import { UploadOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import type { CampaignContent, CampaignMsgType } from '@meiliclub/shared';
import { OSSUploader } from '../../../shared/utils/oss-upload';
import { useTrpcMutation, useTrpcQuery } from '../../../shared/hooks/useTrpcQuery';
import type { LooseValue } from '../../../types/api';

/** msgType 选项与内容字段条件显隐的 SSOT（与 shared CampaignContentSchema 对齐） */
const MSG_TYPE_OPTIONS: Array<{ value: CampaignMsgType; label: string }> = [
  { value: 'TEXT', label: '文本' },
  { value: 'IMAGE', label: '图片' },
  { value: 'LINK', label: '链接' },
  { value: 'MINIPROGRAM', label: '小程序卡片' },
];

interface CampaignFormValues {
  name: string;
  segmentId: string;
  msgType: CampaignMsgType;
  text?: string;
  imageAssetUrl?: string;
  linkTitle?: string;
  linkUrl?: string;
  linkDesc?: string;
  linkPic?: string;
  mpTitle?: string;
  mpPage?: string;
  mpAppid?: string;
  mpPic?: string;
  scheduledAt?: LooseValue;
}

/** 编辑回填目标（草稿/失败/取消可全改；已排期仅元信息） */
export interface CampaignEditTarget {
  id: string;
  name: string;
  status: string;
  msgType: CampaignMsgType;
  content: CampaignContent;
  scheduledAt: string | null;
  segmentId: string;
}

/** values → shared CampaignContent（只取当前 msgType 所需字段，清理空值） */
function buildContent(values: CampaignFormValues): CampaignContent | null {
  const clean = (s?: string) => (s && s.trim() ? s.trim() : undefined);
  switch (values.msgType) {
    case 'TEXT': {
      const text = clean(values.text);
      return text ? { msgType: 'TEXT', text } : null;
    }
    case 'IMAGE': {
      const imageAssetUrl = clean(values.imageAssetUrl);
      return imageAssetUrl ? { msgType: 'IMAGE', imageAssetUrl } : null;
    }
    case 'LINK': {
      const title = clean(values.linkTitle);
      const url = clean(values.linkUrl);
      if (!title || !url) return null;
      return {
        msgType: 'LINK',
        title,
        url,
        desc: clean(values.linkDesc),
        picAssetUrl: clean(values.linkPic),
      };
    }
    case 'MINIPROGRAM': {
      const title = clean(values.mpTitle);
      const page = clean(values.mpPage);
      const appid = clean(values.mpAppid);
      const picAssetUrl = clean(values.mpPic);
      if (!title || !page || !appid || !picAssetUrl) return null;
      return { msgType: 'MINIPROGRAM', title, page, appid, picAssetUrl };
    }
    default:
      return null;
  }
}

/** 群发创建/编辑抽屉（PRD F11）：分群 + 内容 + 可选排期时间（留空=草稿） */
export const CampaignFormDrawer = ({
  open,
  editTarget,
  initialSegmentId,
  onClose,
  onSaved,
}: {
  open: boolean;
  editTarget: CampaignEditTarget | null;
  /** 新建时预选分群（分群列表「建群发」深链传入） */
  initialSegmentId?: string | null;
  onClose: () => void;
  onSaved: () => void;
}) => {
  const [form] = Form.useForm<CampaignFormValues>();
  const { message: messageApi } = AntApp.useApp();
  const msgType = Form.useWatch('msgType', form);
  const [uploading, setUploading] = useState(false);

  // 分群选项（只取未删除分群；数量少不分页）
  const { data: segmentsData } = useTrpcQuery<LooseValue>(
    'segment.getMany',
    { limit: 100, orderBy: { updatedAt: 'desc' } },
    { enabled: open },
  );

  useEffect(() => {
    if (!open) return;
    if (editTarget) {
      const c = editTarget.content;
      form.setFieldsValue({
        name: editTarget.name,
        segmentId: editTarget.segmentId,
        msgType: editTarget.msgType,
        text: c.msgType === 'TEXT' ? c.text : undefined,
        imageAssetUrl: c.msgType === 'IMAGE' ? c.imageAssetUrl : undefined,
        linkTitle: c.msgType === 'LINK' ? c.title : undefined,
        linkUrl: c.msgType === 'LINK' ? c.url : undefined,
        linkDesc: c.msgType === 'LINK' ? c.desc : undefined,
        linkPic: c.msgType === 'LINK' ? c.picAssetUrl : undefined,
        mpTitle: c.msgType === 'MINIPROGRAM' ? c.title : undefined,
        mpPage: c.msgType === 'MINIPROGRAM' ? c.page : undefined,
        mpAppid: c.msgType === 'MINIPROGRAM' ? c.appid : undefined,
        mpPic: c.msgType === 'MINIPROGRAM' ? c.picAssetUrl : undefined,
        scheduledAt: editTarget.scheduledAt ? dayjs(editTarget.scheduledAt) : undefined,
      });
    } else {
      form.resetFields();
      form.setFieldsValue({ msgType: 'TEXT', segmentId: initialSegmentId ?? undefined });
    }
  }, [open, editTarget, initialSegmentId, form]);

  const saveMutation = useTrpcMutation(editTarget ? 'campaign.update' : 'campaign.create', {
    onSuccess: () => {
      messageApi.success(editTarget ? '已保存' : '群发已创建');
      onSaved();
      onClose();
    },
    onError: (err) => messageApi.error(err?.message || '保存失败'),
  });

  const uploadImage = async (file: File, field: keyof CampaignFormValues) => {
    setUploading(true);
    try {
      const res = await OSSUploader.upload(file, 'merchant_gallery');
      form.setFieldsValue({ [field]: res.url } as LooseValue);
    } catch {
      messageApi.error('上传失败');
    } finally {
      setUploading(false);
    }
  };

  const submit = async () => {
    const values = await form.validateFields();
    const content = buildContent(values);
    if (!content) {
      messageApi.error('请完整填写群发内容');
      return;
    }
    const scheduledAt = values.scheduledAt
      ? (values.scheduledAt as LooseValue).toISOString()
      : null;
    if (editTarget) {
      saveMutation.mutate({
        id: editTarget.id,
        ...(editTarget.status !== 'SCHEDULED' ? { content } : {}),
        name: values.name,
        scheduledAt,
      });
    } else {
      saveMutation.mutate({
        name: values.name,
        segmentId: values.segmentId,
        content,
        ...(scheduledAt ? { scheduledAt } : {}),
      });
    }
  };

  const contentLocked = editTarget?.status === 'SCHEDULED';

  return (
    <Drawer
      title={editTarget ? '编辑群发' : '新建群发'}
      width={560}
      open={open}
      onClose={onClose}
      destroyOnHidden
      extra={
        <Space>
          <button onClick={onClose}>取消</button>
          <Button type="primary" loading={saveMutation.isPending} onClick={submit}>
            保存
          </Button>
        </Space>
      }
    >
      <Form form={form} layout="vertical">
        {' '}
        <Form.Item
          name="name"
          label="群发名称"
          rules={[{ required: true, message: '请输入名称' }, { max: 50 }]}
        >
          <Input placeholder="如：美白套装老客回访" />
        </Form.Item>
        <Form.Item
          name="segmentId"
          label="目标分群"
          rules={[{ required: true, message: '请选择分群' }]}
        >
          <Select
            placeholder="选择客户分群"
            options={(segmentsData?.items ?? []).map((s) => ({
              value: s.id,
              label: `${s.name}${s.lastMemberCount != null ? `（${s.lastMemberCount} 人）` : ''}`,
            }))}
            disabled={!!editTarget}
          />
        </Form.Item>
        <Form.Item name="msgType" label="内容类型" rules={[{ required: true }]}>
          <Select options={MSG_TYPE_OPTIONS} disabled={contentLocked} />
        </Form.Item>
        {/* 内容字段：按 msgType 条件渲染；提交时 buildContent 只取当前类型字段 */}
        {msgType === 'TEXT' && !contentLocked && (
          <Form.Item
            name="text"
            label="文本内容"
            rules={[
              { required: true, message: '请输入内容' },
              { max: 4000, message: '官方上限 4000 字节' },
            ]}
          >
            <Input.TextArea rows={5} showCount maxLength={4000} />
          </Form.Item>
        )}
        {msgType === 'IMAGE' && !contentLocked && (
          <Form.Item
            name="imageAssetUrl"
            label="图片"
            rules={[{ required: true, message: '请上传图片' }]}
          >
            <Space>
              <Upload
                accept="image/*"
                showUploadList={false}
                beforeUpload={(file) => {
                  uploadImage(file, 'imageAssetUrl');
                  return false;
                }}
              >
                <Button icon={<UploadOutlined />} loading={uploading}>
                  上传图片
                </Button>
              </Upload>
              {form.getFieldValue('imageAssetUrl') ? (
                <Image src={form.getFieldValue('imageAssetUrl')} width={80} />
              ) : null}
            </Space>
          </Form.Item>
        )}
        {msgType === 'LINK' && !contentLocked && (
          <>
            <Form.Item name="linkTitle" label="链接标题" rules={[{ required: true }, { max: 100 }]}>
              <Input />
            </Form.Item>
            <Form.Item name="linkUrl" label="链接地址" rules={[{ required: true }, { max: 500 }]}>
              <Input placeholder="https://" />
            </Form.Item>
            <Form.Item name="linkDesc" label="描述（可选）" rules={[{ max: 200 }]}>
              <Input.TextArea rows={2} />
            </Form.Item>
            <Form.Item name="linkPic" label="封面图（可选）">
              <Space>
                <Upload
                  accept="image/*"
                  showUploadList={false}
                  beforeUpload={(file) => {
                    uploadImage(file, 'linkPic');
                    return false;
                  }}
                >
                  <Button icon={<UploadOutlined />} loading={uploading}>
                    上传封面
                  </Button>
                </Upload>
              </Space>
            </Form.Item>
          </>
        )}
        {msgType === 'MINIPROGRAM' && !contentLocked && (
          <>
            <Form.Item name="mpTitle" label="卡片标题" rules={[{ required: true }, { max: 100 }]}>
              <Input />
            </Form.Item>
            <Form.Item
              name="mpPage"
              label="小程序页面路径"
              rules={[{ required: true }, { max: 500 }]}
            >
              <Input placeholder="pages/index/index" />
            </Form.Item>
            <Form.Item name="mpAppid" label="小程序 AppID" rules={[{ required: true }]}>
              <Input />
            </Form.Item>
            <Form.Item
              name="mpPic"
              label="封面图"
              rules={[{ required: true, message: '小程序卡片封面必填' }]}
            >
              <Space>
                <Upload
                  accept="image/*"
                  showUploadList={false}
                  beforeUpload={(file) => {
                    uploadImage(file, 'mpPic');
                    return false;
                  }}
                >
                  <Button icon={<UploadOutlined />} loading={uploading}>
                    上传封面
                  </Button>
                </Upload>
              </Space>
            </Form.Item>
          </>
        )}
        {contentLocked && (
          <Typography.Text type="warning">
            已排期的群发不可修改内容，如需调整请先取消排期。
          </Typography.Text>
        )}
        <Form.Item name="scheduledAt" label="排期时间（留空 = 保存为草稿）">
          <DatePicker showTime style={{ width: '100%' }} />
        </Form.Item>
        <Typography.Text type="secondary">
          到点后系统自动创建企微群发任务；任务创建 ≠
          消息发送，每位成员需在其企微客户端确认后才会真正发送。
        </Typography.Text>
      </Form>
    </Drawer>
  );
};

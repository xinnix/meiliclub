import { useState } from 'react';
import { Button, Form, Input, Image, message, Space, Typography, Upload } from 'antd';
import { UploadOutlined } from '@ant-design/icons';
import type { FormInstance } from 'antd/es/form';
import { StandardForm } from '../../../shared/components/StandardForm';
import type { FieldDefinition } from '../../../shared/components/StandardForm/types';
import type { FormProps } from '../../../shared/components/StandardListPage/types';
import { OSSUploader } from '../../../shared/utils/oss-upload';

const statusOptions = [
  { value: 'ACTIVE', label: '启用' },
  { value: 'ARCHIVED', label: '停用' },
];

const ACCEPT =
  'image/jpeg,image/png,image/gif,image/webp,video/mp4,video/mpeg,video/quicktime,.pdf,.doc,.docx';

const fields: FieldDefinition[] = [
  {
    key: 'assetUrl',
    label: '文件',
    type: 'custom',
    render: (_field, form) => (
      <Form.Item
        label="文件"
        required
        tooltip="图片 ≤5MB；视频 ≤10MB（对齐企微朋友圈视频上限）；文档 ≤10MB"
      >
        <AssetUpload form={form} />
      </Form.Item>
    ),
  },
  {
    key: 'caption',
    label: '说明（可选）',
    type: 'input',
    rules: [{ max: 500, message: '说明最多500个字符' }],
    tooltip: '素材内容的文字说明；知识条目引用该素材时，检索命中会在注入段展示此说明',
  },
  {
    key: 'status',
    label: '状态',
    type: 'select',
    options: statusOptions,
    initialValue: 'ACTIVE',
    tooltip: '仅「启用」的素材出现在选用列表',
  },
];

export function ContentAssetForm({ form, isEdit }: FormProps) {
  return <StandardForm form={form} isEdit={isEdit} fields={fields} />;
}

/**
 * 素材上传：一个控件同时回填 assetUrl / mimeType / size / type 四个字段。
 * type 由服务端按 MIME 判定，不让运营手选（避免与文件实际类型不符）。
 */
function AssetUpload({ form }: { form: FormInstance }) {
  const [uploading, setUploading] = useState(false);
  const assetUrl = Form.useWatch('assetUrl', form);
  const type = Form.useWatch('type', form);

  const handleFile = async (file: File) => {
    setUploading(true);
    try {
      const res = await OSSUploader.uploadAsset(file);
      form.setFieldsValue({
        assetUrl: res.url,
        mimeType: res.mimeType,
        size: res.fileSize,
        type: res.type,
      });
      message.success('上传成功');
    } catch (e) {
      message.error(e instanceof Error ? e.message : '上传失败');
    } finally {
      setUploading(false);
    }
  };

  return (
    <Space direction="vertical" size={8} style={{ width: '100%' }}>
      <Upload
        accept={ACCEPT}
        showUploadList={false}
        beforeUpload={(file) => {
          void handleFile(file as unknown as File);
          return false; // 阻止 antd 自动上传，交给 OSSUploader
        }}
      >
        <Button icon={<UploadOutlined />} loading={uploading}>
          {assetUrl ? '重新上传' : '选择文件'}
        </Button>
      </Upload>

      {assetUrl && <AssetPreview url={assetUrl} type={type} />}

      {/* 隐藏字段：随表单提交回传（type/size/mimeType 由上传响应决定，不暴露给运营） */}
      <Form.Item name="assetUrl" hidden rules={[{ required: true, message: '请先上传文件' }]}>
        <Input />
      </Form.Item>
      <Form.Item name="mimeType" hidden>
        <Input />
      </Form.Item>
      <Form.Item name="size" hidden>
        <Input />
      </Form.Item>
      <Form.Item name="type" hidden>
        <Input />
      </Form.Item>
    </Space>
  );
}

function AssetPreview({ url, type }: { url: string; type?: string }) {
  if (type === 'VIDEO') {
    return <video src={url} controls style={{ maxWidth: 320, maxHeight: 200, borderRadius: 4 }} />;
  }
  if (type === 'DOC') {
    return (
      <Typography.Link href={url} target="_blank" rel="noreferrer">
        查看文档
      </Typography.Link>
    );
  }
  return <Image src={url} width={160} style={{ borderRadius: 4 }} />;
}

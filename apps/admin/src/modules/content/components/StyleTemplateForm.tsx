import { useMemo, useState } from 'react';
import { Form, Image, Input, Select, Upload, Button, message, Space } from 'antd';
import { UploadOutlined } from '@ant-design/icons';
import type { FormInstance } from 'antd/es/form';
import type { XhsCardPage } from '@meiliclub/shared';
import { XHS_VISUAL_THEMES } from '@meiliclub/shared';
import { StandardForm } from '../../../shared/components/StandardForm';
import type { FieldDefinition } from '../../../shared/components/StandardForm/types';
import type { FormProps } from '../../../shared/components/StandardListPage/types';
import { OSSUploader } from '../../../shared/utils/oss-upload';
import { fillCardsHtml } from '../utils/xhsCardsTemplate';

const statusOptions = [
  { value: 'ACTIVE', label: '启用' },
  { value: 'ARCHIVED', label: '停用' },
];

const lengthPolicyOptions = [
  { value: 'concise', label: '精炼（更短）' },
  { value: 'standard', label: '标准' },
  { value: 'rich', label: '饱满（用满密度红线）' },
];

const emojiDensityOptions = [
  { value: 'none', label: '不使用' },
  { value: 'low', label: '低（导航级，默认）' },
  { value: 'medium', label: '中（每节 1-2 个）' },
];

/** 六原型各一页的紧凑样例（仅供表单内实时预览主题观感，非生成产物） */
const SAMPLE_PAGES: XhsCardPage[] = [
  {
    prototype: 'cover',
    fields: {
      eyebrow: '风格预览样例',
      title: '主题色与[[版式]]示意',
      sceneLabel: '真实一幕',
      scene: '这里是场景卡示意文案，\n用于预览当前主题的卡片观感。',
      punch: '强调色高亮与断言样式',
      punchDim: '灰色补充行示意',
      swipe: '左滑查看全部原型',
    },
  },
  {
    prototype: 'vs',
    fields: {
      no: '01',
      title: '左右对比页[[版式]]',
      lead: '对比页引导句示意。',
      okTag: '常规做法',
      okItems: ['条目一', '条目二'],
      okCap: '左侧点题',
      noTag: '本主题做法',
      noItems: ['条目一', '条目二|注脚示意'],
      noCap: '右侧点题',
      assert: '断言条样式示意',
    },
  },
  {
    prototype: 'chat',
    fields: {
      no: '02',
      title: '聊天气泡页[[版式]]',
      lead: '气泡页引导句。',
      messages: [
        { side: 'agent', name: '顾问', time: '10:02', text: '商家气泡样式示意😊' },
        { side: 'customer', name: '客户', time: '10:04', text: '客户气泡样式示意' },
      ],
      aside: '注解样式示意',
      assert: '断言条样式示意',
    },
  },
  {
    prototype: 'list',
    fields: {
      no: '03',
      title: '编号清单页[[版式]]',
      lead: '清单页引导句。',
      items: [
        { title: '清单条目一', desc: '解释文字示意' },
        { title: '清单条目二', quote: '「引用原话示意」', desc: '解释文字示意' },
        { title: '清单条目三', desc: '解释文字示意' },
      ],
    },
  },
  {
    prototype: 'clash',
    fields: {
      no: '04',
      title: '数字对撞页[[版式]]',
      lead: '对撞页引导句。',
      leftNum: '300+',
      leftUnit: '条记忆',
      leftNote: '左侧小注示意\n两行以内',
      rightNum: '7±2',
      rightUnit: '件',
      rightNote: '右侧小注示意\n两行以内',
      seqLine: '过渡句示意',
      assert: '断言条样式示意',
    },
  },
  {
    prototype: 'lab',
    fields: {
      no: '05',
      title: '行动卡页[[版式]]',
      k: '5 分钟小实验',
      heading: '指令标题示意：',
      questions: ['问题一示意', '问题二示意', '问题三示意'],
      ask: '反问句样式示意',
      res: '结果预告样式示意',
      slogan: '品牌条 slogan 示意',
      sloganSub: '品牌条副行示意',
      interact: '互动引导问句？',
    },
  },
];

export function StyleTemplateForm({ form, isEdit }: FormProps) {
  const fields: FieldDefinition[] = [
    { key: 'name', label: '模板名', type: 'input', required: true, maxLength: 50 },
    {
      key: 'description',
      label: '描述（可选）',
      type: 'textarea',
      maxLength: 200,
      placeholder: '一句话说明这个模板适合什么场景',
    },
    {
      key: 'visualTheme',
      label: '视觉主题',
      type: 'select',
      required: true,
      options: Object.entries(XHS_VISUAL_THEMES).map(([value, meta]) => ({
        value,
        label: meta.label,
      })),
      initialValue: 'CLASSIC_BLUE',
      tooltip: '卡片配色/字体/装饰的整套 CSS（代码内置主题）；新建主题需研发发版',
    },
    {
      key: 'livePreview',
      label: '实时预览',
      type: 'custom',
      render: () => <ThemePreviewBlock form={form} />,
    },
    {
      key: 'tone',
      label: '语气',
      type: 'custom',
      render: () => (
        <Form.Item
          name={['textConfig', 'tone']}
          label="语气"
          required
          rules={[
            { required: true, message: '请填写语气描述' },
            { max: 300, message: '最多300个字符' },
          ]}
          tooltip="怎么说话：口语程度、句式习惯、专业度。例：像资深行业顾问向老板讲透一件事，短句与因果链"
        >
          <Input.TextArea rows={3} maxLength={300} showCount />
        </Form.Item>
      ),
    },
    {
      key: 'audience',
      label: '受众（可选）',
      type: 'custom',
      render: () => (
        <Form.Item
          name={['textConfig', 'audience']}
          label="受众（可选）"
          rules={[{ max: 200, message: '最多200个字符' }]}
          tooltip="说给谁听；不填则按任务brief的受众默认"
        >
          <Input maxLength={200} placeholder="例：注重生活品质的 C 端消费者" />
        </Form.Item>
      ),
    },
    {
      key: 'lengthPolicy',
      label: '篇幅',
      type: 'custom',
      render: () => (
        <Form.Item name={['textConfig', 'lengthPolicy']} label="篇幅" initialValue="standard">
          <Select options={lengthPolicyOptions} />
        </Form.Item>
      ),
    },
    {
      key: 'emojiDensity',
      label: 'emoji 密度',
      type: 'custom',
      render: () => (
        <Form.Item name={['textConfig', 'emojiDensity']} label="emoji 密度" initialValue="low">
          <Select options={emojiDensityOptions} />
        </Form.Item>
      ),
    },
    {
      key: 'structurePreference',
      label: '结构偏好（可选）',
      type: 'custom',
      render: () => (
        <Form.Item
          name={['textConfig', 'structurePreference']}
          label="结构偏好（可选）"
          rules={[{ max: 500, message: '最多500个字符' }]}
          tooltip="卡片论证链与正文组织。例：结论前置→三条硬证据→局限说明→适用人群圈定"
        >
          <Input.TextArea rows={2} maxLength={500} />
        </Form.Item>
      ),
    },
    {
      key: 'bannedElements',
      label: '禁用元素（可选）',
      type: 'custom',
      render: () => (
        <Form.Item
          name={['textConfig', 'bannedElements']}
          label="禁用元素（可选）"
          tooltip="产出中出现即违背模板风格的元素；最多 10 条"
        >
          <Select
            mode="tags"
            tokenSeparators={[',']}
            open={false}
            placeholder="输入后回车添加，例：网络流行梗"
          />
        </Form.Item>
      ),
    },
    {
      key: 'previewAssetUrl',
      label: '预览图（可选）',
      type: 'custom',
      render: () => <PreviewUpload form={form} />,
    },
    {
      key: 'status',
      label: '状态',
      type: 'select',
      options: statusOptions,
      initialValue: 'ACTIVE',
      tooltip: '仅「启用」的模板出现在任务表单选择器；停用不影响已生成任务（读生成时快照）',
    },
  ];

  return <StandardForm form={form} isEdit={isEdit} fields={fields} />;
}

/** 实时主题预览：六原型样例按当前所选视觉主题渲染（缩放 0.25，看首屏观感） */
function ThemePreviewBlock({ form }: { form: FormInstance }) {
  const themeId = Form.useWatch('visualTheme', form);
  const html = useMemo(
    () => fillCardsHtml(SAMPLE_PAGES, { themeId: themeId ?? undefined }),
    [themeId],
  );
  return (
    <Form.Item label="实时预览" tooltip="六原型样例在当前主题下的观感（非本模板文案）">
      <div
        style={{
          width: 290,
          height: 400,
          overflow: 'hidden',
          border: '1px solid #eee',
          borderRadius: 8,
          background: '#E9E9EC',
        }}
      >
        <iframe
          srcDoc={html}
          title="主题预览"
          style={{
            width: 1080,
            height: 1560,
            border: 'none',
            transform: 'scale(0.25)',
            transformOrigin: 'top left',
            pointerEvents: 'none',
          }}
        />
      </div>
    </Form.Item>
  );
}

/** 预览图上传：回填 previewAssetUrl 相对路径（任务表单选择器与列表缩略图展示用） */
function PreviewUpload({ form }: { form: FormInstance }) {
  const [uploading, setUploading] = useState(false);
  const previewUrl = Form.useWatch('previewAssetUrl', form);

  const handleFile = async (file: File) => {
    setUploading(true);
    try {
      const res = await OSSUploader.uploadAsset(file);
      form.setFieldsValue({ previewAssetUrl: res.url });
      message.success('上传成功');
    } catch (e) {
      message.error(e instanceof Error ? e.message : '上传失败');
    } finally {
      setUploading(false);
    }
  };

  return (
    <Form.Item label="预览图（可选）" tooltip="展示在任务表单选择器卡片上；不上传则显示主题色块">
      <Space direction="vertical" size={8}>
        <Upload
          accept="image/jpeg,image/png,image/webp"
          showUploadList={false}
          beforeUpload={(file) => {
            void handleFile(file as unknown as File);
            return false;
          }}
        >
          <Button icon={<UploadOutlined />} loading={uploading}>
            {previewUrl ? '重新上传' : '选择图片'}
          </Button>
        </Upload>
        {previewUrl && <Image src={previewUrl} width={160} style={{ borderRadius: 4 }} />}
      </Space>
      <Form.Item name="previewAssetUrl" hidden>
        <Input />
      </Form.Item>
    </Form.Item>
  );
}

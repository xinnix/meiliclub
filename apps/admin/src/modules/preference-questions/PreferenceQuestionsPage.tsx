import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, App as AntApp, Button, Space, Spin } from 'antd';
import { UndoOutlined } from '@ant-design/icons';
import { DEFAULT_PREFERENCE_QUESTIONS, PreferenceQuestionsDocSchema } from '@meiliclub/shared';
import type { PreferenceQuestionDef, PreferenceQuestionsDoc } from '@meiliclub/shared';
import { getTrpcClient } from '../../shared/trpc/trpcClient';
import { PreferenceQuestionCard } from './PreferenceQuestionCard';
import { isMultiPreferenceKey, PREFERENCE_KEY_META } from './keyMeta';

/** 出厂题集/已存配置 → 编辑态深拷贝（多选补 options/maxSelect、单选补 tiers，受控控件始终有稳定值） */
function toEditableQuestions(source: PreferenceQuestionDef[]): PreferenceQuestionDef[] {
  return source.map((q) => {
    const base: PreferenceQuestionDef = {
      ...q,
      options: q.options ? [...q.options] : undefined,
      tiers: q.tiers ? q.tiers.map((t) => ({ ...t })) : undefined,
    };
    if (isMultiPreferenceKey(base.key)) {
      return { ...base, options: base.options ?? [], maxSelect: base.maxSelect ?? 10 };
    }
    return { ...base, tiers: base.tiers ?? [] };
  });
}

/** shared 契约校验失败时，把首个 issue 翻译成「第 N 题（徽标/标题）：原因」 */
function describeIssue(
  questions: PreferenceQuestionDef[],
  issue: { message: string; path: PropertyKey[] },
): string {
  const idx = issue.path[0];
  if (typeof idx === 'number' && questions[idx]) {
    const q = questions[idx];
    const name = q.title || PREFERENCE_KEY_META[q.key].badge;
    return `第 ${idx + 1} 题「${name}」：${issue.message}`;
  }
  return issue.message;
}

/**
 * 小程序偏好题目配置页（单例配置，非 CRUD 列表页）：
 * 受控 state 编辑器直接持有 PreferenceQuestionDef[]，保存走 shared zod 契约校验，
 * 后端落 SystemSetting（key=MINIAPP_PREFERENCE_QUESTIONS），小程序端实时生效。
 */
export const PreferenceQuestionsPage = () => {
  // message/confirm 走 App context 实例：React 19 下 antd v5 静态方法（遗留 ReactDOM.render）静默失效
  const { message: messageApi, modal } = AntApp.useApp();
  const [questions, setQuestions] = useState<PreferenceQuestionDef[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const trpc = getTrpcClient();
      const res: { doc: PreferenceQuestionsDoc | null } =
        await trpc.preferenceQuestions.get.query();
      const doc = res?.doc;
      const stored =
        doc && Array.isArray(doc.questions) && doc.questions.length > 0
          ? doc.questions
          : DEFAULT_PREFERENCE_QUESTIONS.questions;
      setQuestions(toEditableQuestions(stored));
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  /** 保存前校验直接复用 shared 契约（与后端 save 输入同一 zod，前后端永不漂移） */
  const validation = useMemo(
    () => PreferenceQuestionsDocSchema.safeParse({ questions: questions ?? [] }),
    [questions],
  );
  const issueText =
    validation.success || !questions
      ? null
      : describeIssue(questions, validation.error.issues[0] ?? { message: '配置不合法', path: [] });

  const patchQuestion = (index: number, patch: Partial<PreferenceQuestionDef>) => {
    setQuestions((prev) => prev?.map((q, i) => (i === index ? { ...q, ...patch } : q)) ?? null);
  };

  const moveQuestion = (index: number, dir: -1 | 1) => {
    setQuestions((prev) => {
      if (!prev) return prev;
      const j = index + dir;
      if (j < 0 || j >= prev.length) return prev;
      const next = [...prev];
      [next[index], next[j]] = [next[j], next[index]];
      return next;
    });
  };

  const save = async () => {
    if (!questions || !validation.success || saving) return;
    setSaving(true);
    try {
      const trpc = getTrpcClient();
      await trpc.preferenceQuestions.save.mutate({ questions });
      messageApi.success('已保存，小程序端实时生效');
    } catch (e) {
      messageApi.error(`保存失败：${e?.message ?? e}`);
    } finally {
      setSaving(false);
    }
  };

  const confirmReset = () => {
    modal.confirm({
      title: '恢复出厂默认题集？',
      content:
        '将用美妆行业出厂题集覆盖当前编辑内容（不会立即保存，仍需点击「保存配置」才会写库）。',
      okText: '恢复默认',
      cancelText: '取消',
      onOk: () => setQuestions(toEditableQuestions(DEFAULT_PREFERENCE_QUESTIONS.questions)),
    });
  };

  if (loading) {
    return (
      <div style={{ textAlign: 'center', padding: 80 }}>
        <Spin size="large" />
      </div>
    );
  }

  if (loadError || !questions) {
    return (
      <Alert
        type="error"
        showIcon
        message="加载偏好题目配置失败"
        description={loadError ?? '未知错误'}
        action={
          <Button size="small" danger onClick={() => void load()}>
            重试
          </Button>
        }
      />
    );
  }

  return (
    <div style={{ maxWidth: 860, margin: '0 auto' }}>
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
        message="偏好引导题目配置"
        description="配置小程序「偏好引导」问答题目；留空/未配置时使用出厂默认（美妆行业）。启用/禁用与选项修改实时生效于小程序引导页、服务档案页与 AI 记忆注入。卡片顺序即小程序展示顺序，可上移/下移调整。"
      />
      <Space direction="vertical" size={12} style={{ width: '100%' }}>
        {questions.map((q, i) => (
          <PreferenceQuestionCard
            key={q.key}
            question={q}
            index={i}
            total={questions.length}
            onPatch={(patch) => patchQuestion(i, patch)}
            onMove={(dir) => moveQuestion(i, dir)}
          />
        ))}
      </Space>
      <div style={{ marginTop: 16 }}>
        <Space>
          <Button type="primary" loading={saving} disabled={!validation.success} onClick={save}>
            保存配置
          </Button>
          <Button icon={<UndoOutlined />} onClick={confirmReset}>
            恢复默认
          </Button>
        </Space>
        {issueText && (
          <Alert type="warning" showIcon style={{ marginTop: 12 }} message={issueText} />
        )}
      </div>
    </div>
  );
};

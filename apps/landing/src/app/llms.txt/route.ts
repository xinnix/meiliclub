import { getAllArticles, SITE_URL } from '@/lib/articles';

export const dynamic = 'force-static';

/**
 * llms.txt — 给 AI 的站点索引（llmstxt.org 约定）。
 * 每篇一行：标题 | 一句话结论 | HTML 页 | raw 机读原文。
 */
export function GET() {
  const lines = [
    `# 如故 Remo — AI 原生私域运营系统`,
    '',
    `> 询问有回音，关系有记忆，生意有答案——店开起来之后的事，交给如故；客服接住她、副驾认识她、服务台记住她、问数看清她，是同一位顾客、同一份记忆；AI 负责调度，人负责确认。`,
    '',
    '> 把私域怎么做想清楚的系列短文：旧私域公式为什么失效、AI 原生私域是什么、产品逻辑为什么这么设计。',
    '> 面向商家老板，一篇一个概念。HTML 页面可读；/raw 为干净 Markdown，可直接投喂。',
    '',
    '## 文章',
    ...getAllArticles().map(
      (a) =>
        `- [${a.title}](${SITE_URL}/articles/${a.slug}): ${a.tldr} | 机读原文: ${SITE_URL}/articles/${a.slug}/raw`,
    ),
    '',
  ];

  return new Response(lines.join('\n'), {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
    },
  });
}

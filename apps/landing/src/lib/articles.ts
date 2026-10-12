import fs from 'node:fs';
import path from 'node:path';
import matter from 'gray-matter';

const ARTICLES_DIR = path.join(process.cwd(), 'content', 'articles');

/** 站点绝对地址：canonical / sitemap / llms.txt 依赖它 */
export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || 'https://remo.classmaster.cn').replace(
  /\/$/,
  '',
);

/** 正文内不出现 URL，外链（其他文章、体验入口）统一放这里，由页面注入 */
export interface ArticleLink {
  href: string;
  label: string;
}

export interface ArticleFaq {
  q: string;
  a: string;
}

export interface ArticleMeta {
  /** 文件名即 slug，不做二次定义 */
  slug: string;
  title: string;
  /** 公众号标题可更钩子；缺省回落到 title */
  wechatTitle: string;
  description: string;
  date: string;
  series: string;
  /** 全局顺序，用于系列排序与篇内排序 */
  order: number;
  keywords: string[];
  tldr: string;
  links: ArticleLink[];
  faq: ArticleFaq[];
}

export interface Article extends ArticleMeta {
  body: string;
}

function parseArticle(fileName: string): Article {
  const slug = fileName.replace(/\.md$/, '');
  const raw = fs.readFileSync(path.join(ARTICLES_DIR, fileName), 'utf8');
  const { data, content } = matter(raw);

  return {
    slug,
    title: String(data.title ?? slug),
    wechatTitle: String(data.wechatTitle ?? data.title ?? slug),
    description: String(data.description ?? ''),
    date: normalizeDate(data.date),
    series: String(data.series ?? '未分类'),
    order: Number(data.order ?? 999),
    keywords: Array.isArray(data.keywords) ? data.keywords.map(String) : [],
    tldr: String(data.tldr ?? ''),
    links: Array.isArray(data.links) ? data.links : [],
    faq: Array.isArray(data.faq) ? data.faq : [],
    body: content.trim(),
  };
}

/**
 * 日期归一化：frontmatter 的 `date: 2026-10-11` 会被 YAML 解析成 JS Date，
 * String 化之后变成 “Sun Oct 11 2026 00:00:00 GMT+0000” 的丑样子。
 * 统一归一为 YYYY-MM-DD（取 UTC，避免服务器时区偏移改日期）。
 */
function normalizeDate(value: unknown): string {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const y = value.getUTCFullYear();
    const m = String(value.getUTCMonth() + 1).padStart(2, '0');
    const d = String(value.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  if (typeof value === 'string' && value.trim()) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value.trim());
    if (m) return `${m[1]}-${m[2]}-${m[3]}`;
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) return normalizeDate(parsed);
    return value;
  }
  return '';
}

/** 全部文章，按 order 升序 */
export function getAllArticles(): Article[] {
  if (!fs.existsSync(ARTICLES_DIR)) return [];
  return fs
    .readdirSync(ARTICLES_DIR)
    .filter((f) => f.endsWith('.md'))
    .map(parseArticle)
    .sort((a, b) => a.order - b.order);
}

export function getArticle(slug: string): Article | undefined {
  return getAllArticles().find((a) => a.slug === slug);
}

export interface ArticleSeries {
  name: string;
  articles: Article[];
}

/** 按系列分组，系列顺序 = 该系列内最早一篇文章的 order */
export function getArticleSeries(): ArticleSeries[] {
  const groups = new Map<string, Article[]>();
  for (const article of getAllArticles()) {
    const list = groups.get(article.series) ?? [];
    list.push(article);
    groups.set(article.series, list);
  }
  return Array.from(groups.entries())
    .map(([name, articles]) => ({ name, articles }))
    .sort((a, b) => (a.articles[0]?.order ?? 999) - (b.articles[0]?.order ?? 999));
}

/** 供页面与 llms.txt 共用的「机读正文」：H1 + 摘要 + 正文，无 frontmatter 噪音 */
export function toMarkdown(article: Article): string {
  const blocks = [`# ${article.title}`];
  if (article.tldr) blocks.push(`> ${article.tldr}`);
  if (article.faq.length) {
    blocks.push(['## 常见问题', ...article.faq.flatMap((f) => [`### ${f.q}`, f.a])].join('\n\n'));
  }
  blocks.push(article.body);
  return `${blocks.join('\n\n')}\n`;
}

/** 2026-10-11 → 2026 年 10 月 11 日；解析失败则原样返回 */
export function formatDate(date: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return date;
  return `${m[1]} 年 ${Number(m[2])} 月 ${Number(m[3])} 日`;
}

export function getArticleSeriesStats(): { count: number; seriesCount: number } {
  const series = getArticleSeries();
  return {
    count: series.reduce((n, s) => n + s.articles.length, 0),
    seriesCount: series.length,
  };
}

/** 列表用紧凑格式：2026-10-11 → 2026.10.11 */
export function formatDateShort(date: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return date;
  return `${m[1]}.${m[2]}.${m[3]}`;
}

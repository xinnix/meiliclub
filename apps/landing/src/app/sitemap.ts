import type { MetadataRoute } from 'next';
import { getAllArticles, SITE_URL } from '@/lib/articles';

/** 站点地图：核心页 + 文章页（含 raw 机读版，方便检索层直接抓取原文） */
export default function sitemap(): MetadataRoute.Sitemap {
  const core: MetadataRoute.Sitemap = ['', '/benefits', '/solutions', '/articles'].map((p) => ({
    url: `${SITE_URL}${p}`,
    lastModified: new Date(),
    changeFrequency: 'weekly',
    priority: p === '' ? 1 : 0.8,
  }));

  const articles: MetadataRoute.Sitemap = getAllArticles().flatMap((a) => [
    {
      url: `${SITE_URL}/articles/${a.slug}`,
      lastModified: new Date(a.date),
      changeFrequency: 'monthly',
      priority: 0.7,
    },
    {
      url: `${SITE_URL}/articles/${a.slug}/raw`,
      lastModified: new Date(a.date),
      changeFrequency: 'monthly',
      priority: 0.5,
    },
  ]);

  return [...core, ...articles];
}

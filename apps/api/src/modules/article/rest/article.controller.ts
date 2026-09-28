import { Controller, Get, Param, Query, Res } from '@nestjs/common';
import { Response } from 'express';
import { ArticleService } from '../services/article.service';

/** 小程序公开只读端点（无 guard：资讯对未登录用户可见） */
@Controller('articles')
export class ArticleController {
  constructor(private readonly articleService: ArticleService) {}

  @Get()
  async list(@Query('limit') limit?: string, @Res() res?: Response) {
    const parsed = Number(limit);
    const take = Number.isFinite(parsed) && parsed > 0 ? Math.min(Math.floor(parsed), 50) : 20;
    const articles = await this.articleService.listPublished(take);
    return res!.json({ data: articles });
  }

  @Get(':id')
  async detail(@Param('id') id: string, @Res() res?: Response) {
    const article = await this.articleService.getPublishedById(id);
    if (!article) return res!.status(404).json({ error: 'Article not found' });
    return res!.json({ data: article });
  }
}

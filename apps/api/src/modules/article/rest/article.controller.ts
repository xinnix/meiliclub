import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { ArticleCommentListQuerySchema, CreateArticleCommentSchema } from '@meiliclub/shared';
import { JwtAuthGuard } from '../../../core/guards/jwt.guard';
import { CurrentUser } from '../../auth/decorators/decorators';
import { ArticleService } from '../services/article.service';
import { ArticleCommentsService } from '../services/article-comments.service';

/** zod 校验失败 → 400（同 staff-info/points 范式；入参拒绝未声明字段） */
function parseOrBadRequest<T>(schema: z.ZodType<T>, data: unknown): T {
  const result = schema.safeParse(data);
  if (!result.success) {
    const issue = result.error.issues[0];
    const path = issue?.path.join('.');
    throw new BadRequestException(
      path ? `${path}: ${issue.message}` : (issue?.message ?? '参数错误'),
    );
  }
  return result.data;
}

/**
 * 小程序公开只读端点（无 guard：资讯对未登录用户可见）。
 * M5-N2 互动：GET /:id/comments 公开只读；POST 评论/点赞挂顾客会话（JwtAuthGuard 方法级，
 * 未登录 401），违禁词命中 422、先发后审。静态段 comments 必须声明在 :id 之前。
 */
@Controller('articles')
export class ArticleController {
  constructor(
    private readonly articleService: ArticleService,
    private readonly commentsService: ArticleCommentsService,
  ) {}

  @Get()
  async list(@Query('limit') limit?: string) {
    const parsed = Number(limit);
    const take = Number.isFinite(parsed) && parsed > 0 ? Math.min(Math.floor(parsed), 50) : 20;
    const articles = await this.articleService.listPublished(take);
    return { data: articles };
  }

  /** 公开评论列表（先于 :id 声明） */
  @Get(':id')
  async detail(@Param('id') id: string) {
    const article = await this.articleService.getPublishedById(id);
    if (!article) throw new NotFoundException('Article not found');
    return { data: article };
  }

  @Get(':id/comments')
  async comments(@Param('id') id: string, @Query() query: unknown) {
    return this.commentsService.listComments(
      id,
      parseOrBadRequest(ArticleCommentListQuerySchema, query),
    );
  }

  @Post(':id/comments')
  @UseGuards(JwtAuthGuard)
  async addComment(
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const { content } = parseOrBadRequest(CreateArticleCommentSchema, body);
    return this.commentsService.addComment(userId, id, content);
  }

  @Post('comments/:id/like')
  @UseGuards(JwtAuthGuard)
  async toggleLike(@CurrentUser('id') userId: string, @Param('id') id: string) {
    return this.commentsService.toggleCommentLike(userId, id);
  }
}

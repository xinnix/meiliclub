import { Module } from '@nestjs/common';
import { ConversationModule } from '../conversation/conversation.module';
import { ArticleService } from './services/article.service';
import { ArticleCommentsService } from './services/article-comments.service';
import { ArticleController } from './rest/article.controller';

/**
 * ConversationModule 只为 KfComplianceService（评论违禁词复用同词表，staff/content 先例）。
 */
@Module({
  imports: [ConversationModule],
  controllers: [ArticleController],
  providers: [ArticleService, ArticleCommentsService],
  exports: [ArticleService],
})
export class ArticleModule {}

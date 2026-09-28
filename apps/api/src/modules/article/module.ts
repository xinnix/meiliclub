import { Module } from '@nestjs/common';
import { ArticleService } from './services/article.service';
import { ArticleController } from './rest/article.controller';

@Module({
  controllers: [ArticleController],
  providers: [ArticleService],
  exports: [ArticleService],
})
export class ArticleModule {}

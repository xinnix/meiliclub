import { Injectable, NestInterceptor, ExecutionContext, CallHandler } from '@nestjs/common';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';
import { assembleFileUrlsDeep, resolveServerUrl } from '../../shared/utils/file-url';
import { SettingsService } from '../../modules/settings/settings.service';

export interface Response<T> {
  success: boolean;
  statusCode: number;
  message: string;
  data: T;
  timestamp: string;
  // 分页相关字段
  total?: number;
  page?: number;
  pageSize?: number;
  totalPages?: number;
}

@Injectable()
export class TransformInterceptor<T> implements NestInterceptor<T, Response<T>> {
  constructor(private readonly settings: SettingsService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<Response<T>> {
    const ctx = context.switchToHttp();
    const response = ctx.getResponse();

    return next.handle().pipe(
      map((data) => {
        // 图片 URL 出口拼装：DB 相对路径 → 完整 URL（幂等，绝对 URL 原样放行）
        assembleFileUrlsDeep(data, resolveServerUrl(this.settings));

        // 如果返回数据包含 data 字段，提取所有字段
        if (data?.data !== undefined) {
          return {
            success: true,
            statusCode: response.statusCode,
            message: data?.message || 'Success',
            data: data.data,
            timestamp: new Date().toISOString(),
            // 保留分页字段
            total: data.total,
            page: data.page,
            pageSize: data.pageSize,
            totalPages: data.totalPages,
          };
        }

        // 否则，直接包装数据
        return {
          success: true,
          statusCode: response.statusCode,
          message: 'Success',
          data: data,
          timestamp: new Date().toISOString(),
        };
      }),
    );
  }
}

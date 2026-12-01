import { ArgumentsHost, Catch, ExceptionFilter } from '@nestjs/common';
import { ItemcodeError } from '../services/itemcode-client.service';

/**
 * 小程序扫码旅程的中台业务错误映射：mono 的 404/409/403 等业务状态原样透传给小程序
 * （如「码不存在」→ 404），避免被全局兜底 filter 统一转成 500。
 * status 为空（传输失败/本方配置缺失）→ 502 上游不可用。
 */
@Catch(ItemcodeError)
export class ItemcodeHttpExceptionFilter implements ExceptionFilter {
  catch(exception: ItemcodeError, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse();
    const status = exception.status ?? 502;
    res.status(status).json({
      statusCode: status,
      errorCode: exception.code,
      message: exception.message,
    });
  }
}

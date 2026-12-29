import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { ArgumentsHost, BadRequestException, Logger, UnauthorizedException } from '@nestjs/common';
import { AllExceptionsFilter } from './http-exception.filter';
import { BusinessException, ForbiddenBusinessException, ValidationException } from '../exceptions';

function createHost(
  overrides: { headers?: Record<string, string>; method?: string; url?: string } = {},
) {
  const json = vi.fn();
  const status = vi.fn().mockReturnValue({ json });
  const request = {
    headers: overrides.headers ?? { 'x-request-id': 'req-123' },
    method: overrides.method ?? 'GET',
    url: overrides.url ?? '/api/staff/health',
  };
  const host = {
    switchToHttp: () => ({
      getResponse: () => ({ status }),
      getRequest: () => request,
    }),
  } as unknown as ArgumentsHost;
  return { host, status, json };
}

function bodyOf(json: ReturnType<typeof vi.fn>) {
  expect(json).toHaveBeenCalledTimes(1);
  return json.mock.calls[0][0];
}

describe('AllExceptionsFilter', () => {
  let filter: AllExceptionsFilter;
  let errorSpy: ReturnType<typeof vi.spyOn>;
  let warnSpy: ReturnType<typeof vi.spyOn>;
  const originalNodeEnv = process.env.NODE_ENV;

  beforeEach(() => {
    filter = new AllExceptionsFilter();
    process.env.NODE_ENV = 'test';
    errorSpy = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    warnSpy = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv;
    vi.restoreAllMocks();
  });

  it('403 ForbiddenBusinessException：只记 WARN 单行（不带堆栈），响应体保持不变', () => {
    const { host, status, json } = createHost();
    const ex = new ForbiddenBusinessException(
      '当前账号未关联门店档案，无法查看门店健康度',
      'STAFF_HEALTH_NO_STORE_BINDING',
    );

    filter.catch(ex, host);

    expect(errorSpy).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledTimes(1);
    const warnArgs = warnSpy.mock.calls[0];
    expect(warnArgs).toHaveLength(1);
    expect(warnArgs[0]).toBe(
      '[req-123] GET /api/staff/health 403 (STAFF_HEALTH_NO_STORE_BINDING) - 当前账号未关联门店档案，无法查看门店健康度',
    );
    expect(warnArgs[0]).not.toContain('\n    at ');

    expect(status).toHaveBeenCalledWith(403);
    const body = bodyOf(json);
    expect(body).toMatchObject({
      statusCode: 403,
      requestId: 'req-123',
      errorCode: 'STAFF_HEALTH_NO_STORE_BINDING',
      path: '/api/staff/health',
      method: 'GET',
      message: '当前账号未关联门店档案，无法查看门店健康度',
    });
    expect(typeof body.timestamp).toBe('string');
    expect(body.stack).toContain('ForbiddenBusinessException');
  });

  it('BusinessException 400 与 ValidationException 422：记 WARN 不记 ERROR，响应体不变', () => {
    const bizHost = createHost({ headers: {} });
    const biz = new BusinessException({ message: '参数错误', errorCode: 'ERR_BAD_INPUT' });
    filter.catch(biz, bizHost.host);

    expect(errorSpy).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0][0]).toContain('400 (ERR_BAD_INPUT) - 参数错误');
    expect(warnSpy.mock.calls[0][0]).toMatch(/^\[[0-9a-f-]+\] GET \/api\/staff\/health 400/);
    expect(bizHost.status).toHaveBeenCalledWith(400);
    const bizBody = bodyOf(bizHost.json);
    expect(bizBody).toMatchObject({
      statusCode: 400,
      errorCode: 'ERR_BAD_INPUT',
      message: '参数错误',
      path: '/api/staff/health',
    });
    expect(typeof bizBody.requestId).toBe('string');

    warnSpy.mockClear();
    const valHost = createHost();
    const val = new ValidationException('字段校验失败', { field: 'days' });
    filter.catch(val, valHost.host);
    expect(errorSpy).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0][0]).toBe(
      '[req-123] GET /api/staff/health 422 (ERR_VALIDATION) - 字段校验失败',
    );
    expect(valHost.status).toHaveBeenCalledWith(422);
    expect(bodyOf(valHost.json)).toMatchObject({
      statusCode: 422,
      errorCode: 'ERR_VALIDATION',
      message: '字段校验失败',
    });
  });

  it('401 UnauthorizedException 与 400 BadRequestException：记 WARN 不记 ERROR，响应一致', () => {
    const unauthHost = createHost({ method: 'POST', url: '/api/staff/auth/login' });
    filter.catch(new UnauthorizedException('未登录'), unauthHost.host);
    expect(errorSpy).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0][0]).toContain('401');
    expect(unauthHost.status).toHaveBeenCalledWith(401);
    expect(bodyOf(unauthHost.json)).toMatchObject({
      statusCode: 401,
      errorCode: null,
      method: 'POST',
      path: '/api/staff/auth/login',
      message: '未登录',
    });

    warnSpy.mockClear();
    const badReqHost = createHost();
    filter.catch(new BadRequestException('days 须为数字'), badReqHost.host);
    expect(errorSpy).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0][0]).toContain('400 - days 须为数字');
    expect(badReqHost.status).toHaveBeenCalledWith(400);
  });

  it('500 未预期异常：仍记 ERROR 且带堆栈，响应体不变', () => {
    const { host, status, json } = createHost();
    const ex = new Error('db connection lost');

    filter.catch(ex, host);

    expect(warnSpy).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalledTimes(1);
    const [line, stack] = errorSpy.mock.calls[0];
    expect(line).toBe('[req-123] GET /api/staff/health 500');
    expect(stack).toBe(ex.stack);
    expect(stack).toContain('db connection lost');

    expect(status).toHaveBeenCalledWith(500);
    const body = bodyOf(json);
    expect(body).toMatchObject({
      statusCode: 500,
      requestId: 'req-123',
      errorCode: null,
      path: '/api/staff/health',
      method: 'GET',
      message: 'Internal server error',
    });
    expect(body.stack).toBe(ex.stack);
    expect(typeof body.timestamp).toBe('string');
  });

  it('5xx BusinessException（503）：仍记 ERROR 带堆栈，响应体不变', () => {
    const { host, status, json } = createHost();
    const ex = new BusinessException({
      message: '美导巡店数据暂不可用，请稍后再试',
      errorCode: 'STAFF_GUIDE_OVERVIEW_UPSTREAM_UNAVAILABLE',
      statusCode: 503,
    });

    filter.catch(ex, host);

    expect(warnSpy).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(errorSpy.mock.calls[0][0]).toBe(
      '[req-123] GET /api/staff/health 503 (STAFF_GUIDE_OVERVIEW_UPSTREAM_UNAVAILABLE)',
    );
    expect(errorSpy.mock.calls[0][1]).toContain('BusinessException');
    expect(status).toHaveBeenCalledWith(503);
    expect(bodyOf(json)).toMatchObject({
      statusCode: 503,
      errorCode: 'STAFF_GUIDE_OVERVIEW_UPSTREAM_UNAVAILABLE',
      message: '美导巡店数据暂不可用，请稍后再试',
    });
  });

  it('production 响应脱敏行为不变：403 保留业务消息，500 隐藏内部细节且无堆栈', () => {
    process.env.NODE_ENV = 'production';

    const forbiddenHost = createHost();
    filter.catch(
      new ForbiddenBusinessException('无权查看', 'STAFF_GUIDE_OVERVIEW_FORBIDDEN'),
      forbiddenHost.host,
    );
    expect(errorSpy).not.toHaveBeenCalled();
    expect(bodyOf(forbiddenHost.json)).toMatchObject({
      statusCode: 403,
      requestId: 'req-123',
      errorCode: 'STAFF_GUIDE_OVERVIEW_FORBIDDEN',
      path: '/api/staff/health',
      message: '无权查看',
    });

    const internalHost = createHost();
    filter.catch(new Error('secret internal detail'), internalHost.host);
    expect(errorSpy).toHaveBeenCalledTimes(1);
    const internalBody = bodyOf(internalHost.json);
    expect(internalBody).toMatchObject({
      statusCode: 500,
      requestId: 'req-123',
      errorCode: null,
      path: '/api/staff/health',
      message: 'Internal server error',
    });
    expect(internalBody).not.toHaveProperty('stack');
    expect(internalBody).not.toHaveProperty('method');
  });
});

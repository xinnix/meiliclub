import { forceReauth } from '../auth';

const API_BASE = '/api';

/** dev 预览 token（#/dev）：http 层拦截走本地 mock，仅开发构建可达 */
export const DEV_TOKEN = '__dev_preview__';
/** dev 预览用「当前会话客户」id（useWxAgent mock 返回） */
export const DEV_EXTERNAL_USERID = 'dev-external-userid';

/** dev 预览：按 path 查本地 mock 路由表，未覆盖的接口显式报错 */
async function devRespond<T>(path: string, body?: unknown): Promise<T> {
  const { devMock } = await import('../dev/mock');
  await new Promise((r) => setTimeout(r, 120)); // 模拟网络延迟
  const data = devMock(path, body);
  if (data === undefined) throw new Error(`[dev] 未 mock 的接口：${path}`);
  return data as T;
}

async function parseError(res: Response): Promise<never> {
  const text = await res.text();
  let message = text || `HTTP ${res.status}`;
  try {
    const json = JSON.parse(text);
    message = json?.message || json?.error || message;
  } catch {
    /* 非 JSON 错误体 */
  }
  throw new Error(message);
}

/**
 * 后端 TransformInterceptor 把响应包成 {success, statusCode, data, timestamp}，
 * 这里统一解包 data；非包装响应原样返回
 */
async function unpack<T>(res: Response): Promise<T> {
  const json = await res.json();
  if (json && typeof json === 'object' && 'data' in json) {
    return (json as { data: T }).data;
  }
  return json as T;
}

/** 登录过期（2h Member JWT 到期）：整页无感续登，调用方只会收到一次中断 */
function handle401(): never {
  forceReauth();
  throw new Error('登录已过期，正在重新登录…');
}

export async function apiGet<T>(path: string, token: string): Promise<T> {
  if (token === DEV_TOKEN && import.meta.env.DEV) return devRespond<T>(path);
  const res = await fetch(`${API_BASE}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 401) handle401();
  if (!res.ok) await parseError(res);
  return unpack<T>(res);
}

export async function apiPost<T>(path: string, token: string, body?: unknown): Promise<T> {
  if (token === DEV_TOKEN && import.meta.env.DEV) return devRespond<T>(path, body);
  const res = await fetch(`${API_BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401) handle401();
  if (!res.ok) await parseError(res);
  return unpack<T>(res);
}

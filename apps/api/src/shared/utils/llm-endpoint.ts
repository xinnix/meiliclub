/**
 * LLM 接入端点展示工具：把「指向哪里」暴露给运维面（下拉选项 / 系统体检），
 * 防止环境错配——如 dev 专用的本机 Ollama 接入（localhost）被选为生产默认。
 */

/** apiUrl → host（非法 URL 原样截断回显，不抛错） */
export function llmEndpointHost(apiUrl: string): string {
  try {
    return new URL(apiUrl).host;
  } catch {
    return apiUrl.slice(0, 30);
  }
}

/** 本机回环地址（localhost/127.0.0.1/::1）：仅 API 与模型服务同机部署时可达 */
export function isLocalLlmEndpoint(apiUrl: string): boolean {
  try {
    return /^(localhost|127\.0\.0\.1|\[::1\]|::1)(:|$)/.test(new URL(apiUrl).hostname);
  } catch {
    return false;
  }
}

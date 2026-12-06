import { describe, expect, it } from 'vitest';
import { isLocalLlmEndpoint, llmEndpointHost } from './llm-endpoint';

describe('llmEndpointHost', () => {
  it('提取 host（含端口）', () => {
    expect(llmEndpointHost('http://localhost:11434/v1')).toBe('localhost:11434');
    expect(llmEndpointHost('https://api.deepseek.com')).toBe('api.deepseek.com');
  });

  it('非法 URL 原样截断回显不抛错', () => {
    expect(llmEndpointHost('not-a-url')).toBe('not-a-url');
    expect(llmEndpointHost('')).toBe('');
  });
});

describe('isLocalLlmEndpoint', () => {
  it('识别本机回环地址', () => {
    expect(isLocalLlmEndpoint('http://localhost:11434/v1')).toBe(true);
    expect(isLocalLlmEndpoint('http://127.0.0.1:11434/v1')).toBe(true);
    expect(isLocalLlmEndpoint('http://[::1]:11434/v1')).toBe(true);
  });

  it('公网/内网/非法地址均非本机', () => {
    expect(isLocalLlmEndpoint('https://api.deepseek.com/v1')).toBe(false);
    expect(isLocalLlmEndpoint('http://192.168.1.9:11434/v1')).toBe(false);
    expect(isLocalLlmEndpoint('garbage')).toBe(false);
  });
});

/**
 * LLM JSON 输出兜底提取（chatJson 出口单源）。
 * json_object 模式对兼容端点只是尽力保证：模型偶发在 JSON 前后夹带说明文字/代码栅栏，
 * 直接 JSON.parse 会抛「Unexpected non-whitespace character after JSON」
 * （2026-10-15 kf_handoff position 554、2026-10-21 content_copy position 562 两次实测）。
 */

/**
 * 提取首个括号平衡的 JSON 值字面量（{} 或 []），感知字符串与转义。
 * 未找到起始括号、或括号未闭合（截断）时返回 null——不返回半截片段，
 * 让调用方拿到原文，JSON.parse 保留「Unexpected end」类原始错误信号。
 */
export function extractLeadingJsonValue(text: string): string | null {
  const start = text.search(/[{[]/);
  if (start < 0) return null;
  const open = text[start];
  const close = open === '{' ? '}' : ']';
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === open) depth++;
    else if (ch === close) {
      depth--;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

/**
 * chatJson 出参尽力清洗：纯 JSON 原样返回（零行为变化）；失败则剥 ``` 围栏、
 * 截取首个平衡 JSON 值再试；仍失败返回原文，让调用方 JSON.parse 抛出原始错误
 * （空白 content、maxTokens 截断等异常形态行为与现状一致，不吞信号）。
 */
export function extractJsonPayload(raw: string): string {
  const text = raw.trim();
  if (!text) return raw;
  try {
    JSON.parse(text);
    return text;
  } catch {
    // 依次尝试围栏剥离与括号平衡提取
  }
  const fence = text.match(/^```(?:json)?\s*\n?([\s\S]*?)\n?\s*```$/);
  if (fence) {
    const inner = fence[1].trim();
    try {
      JSON.parse(inner);
      return inner;
    } catch {
      // 围栏内也非纯 JSON，继续走提取
    }
  }
  const extracted = extractLeadingJsonValue(text);
  if (extracted) {
    try {
      JSON.parse(extracted);
      return extracted;
    } catch {
      // 提取片段仍不可 parse（如截断）：返回原文
    }
  }
  return raw;
}

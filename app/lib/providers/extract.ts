/**
 * 从响应体里取正文文本。
 *
 * 中转站和推理模型经常不按 OpenAI 的标准形状返回，这里把常见的几种都认了：
 *   · content 是字符串（标准）
 *   · content 是数组（[{type:'text', text}]，新版 OpenAI 与部分中转站）
 *   · reasoning_content / reasoning 里放思考过程，content 为空（DeepSeek-R1 这类）
 *   · choices[0].text（老的 completions 形状）
 */

import type { Protocol } from './types';

export interface ExtractedText {
  /** 正文 */
  text: string;
  /** 思考过程（如果有） */
  reasoning: string;
  /** 结束原因，如 stop / length / content_filter */
  finishReason?: string;
  /** 响应里实际出现了哪些字段 —— 排查用，不含内容 */
  shape: string[];
}

export function extractText(protocol: Protocol, body: unknown): ExtractedText {
  if (protocol === 'anthropic') return fromAnthropic(body);
  return fromOpenAI(body);
}

function fromAnthropic(body: unknown): ExtractedText {
  const b = body as {
    content?: Array<{ type?: string; text?: string; thinking?: string }>;
    stop_reason?: string;
  };
  const blocks = b?.content ?? [];

  const text = blocks
    .filter((c) => c?.type === 'text')
    .map((c) => c.text ?? '')
    .join('');

  const reasoning = blocks
    .filter((c) => c?.type === 'thinking')
    .map((c) => c.thinking ?? '')
    .join('');

  const shape: string[] = [];
  if (b && 'content' in b) shape.push('content');
  if (blocks.some((c) => c?.type === 'thinking')) shape.push('thinking');
  if (b?.stop_reason) shape.push(`stop:${b.stop_reason}`);

  return { text, reasoning, finishReason: b?.stop_reason, shape };
}

function fromOpenAI(body: unknown): ExtractedText {
  const b = body as {
    choices?: Array<{
      message?: {
        content?: unknown;
        reasoning_content?: unknown;
        reasoning?: unknown;
      };
      text?: unknown;
      finish_reason?: string;
    }>;
    reasoning_content?: unknown;
  };

  const choice = b?.choices?.[0];
  const message = choice?.message;

  const shape: string[] = [];
  if (b?.choices) shape.push('choices');
  if (message && 'content' in message) shape.push('message.content');
  if (message?.reasoning_content) shape.push('reasoning_content');
  if (message?.reasoning) shape.push('reasoning');
  if (choice?.text) shape.push('choice.text');
  if (choice?.finish_reason) shape.push(`finish:${choice.finish_reason}`);

  return {
    text: asText(message?.content) || asText(choice?.text),
    reasoning:
      asText(message?.reasoning_content) ||
      asText(message?.reasoning) ||
      asText(b?.reasoning_content),
    finishReason: choice?.finish_reason,
    shape,
  };
}

/** content 既可能是字符串，也可能是 [{type:'text', text}] 数组 */
function asText(v: unknown): string {
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) {
    return v
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part && typeof part === 'object') {
          const p = part as { text?: unknown; content?: unknown };
          if (typeof p.text === 'string') return p.text;
          if (typeof p.content === 'string') return p.content;
        }
        return '';
      })
      .join('');
  }
  return '';
}
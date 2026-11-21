/**
 * 离线语音转写 —— Transformers.js + Whisper。
 *
 * 为什么不用浏览器自带的 SpeechRecognition：它跑在厂商的在线服务上
 * （Chrome 走 Google、Edge 走微软），国内基本连不上，表现就是「说了没字」。
 *
 * 这里把模型下载到本地缓存，之后**完全离线**：录音、推理都在设备上完成，
 * 音频不出设备。代价是首次要下载约 75 MB，手机上一段话转录要 1–3 秒。
 *
 * 模型走 hf-mirror.com —— huggingface.co 在国内打不开。
 */

import type { AutomaticSpeechRecognitionPipeline } from '@huggingface/transformers';

const MODEL = 'onnx-community/whisper-base';
const REMOTE_HOST = 'https://hf-mirror.com';

export interface LoadProgress {
  /** download=正在取模型；ready=可用 */
  phase: 'download' | 'ready';
  /** 0–100 */
  percent: number;
}

let pipelinePromise: Promise<AutomaticSpeechRecognitionPipeline> | null = null;
let ready = false;

/** 模型是否已经可用（不会触发下载） */
export function isModelReady(): boolean {
  return ready;
}

/**
 * 加载模型。第一次会从镜像下载并缓存，之后直接读缓存。
 * 多个调用共享同一次加载，不会重复拉。
 */
export async function loadAsr(
  onProgress?: (p: LoadProgress) => void,
): Promise<AutomaticSpeechRecognitionPipeline> {
  if (pipelinePromise) return pipelinePromise;

  pipelinePromise = (async () => {
    const { pipeline, env } = await import('@huggingface/transformers');

    // 国内直连 huggingface.co 会超时，统一走镜像
    env.remoteHost = REMOTE_HOST;
    // 浏览器里跑 WASM，不碰 Node 的本地文件系统
    env.allowLocalModels = false;

    const asr = await pipeline('automatic-speech-recognition', MODEL, {
      dtype: 'q8',
      device: 'wasm',
      progress_callback: (p: { status?: string; progress?: number }) => {
        if (p.status === 'progress' && typeof p.progress === 'number') {
          onProgress?.({ phase: 'download', percent: Math.round(p.progress) });
        }
      },
    });

    ready = true;
    onProgress?.({ phase: 'ready', percent: 100 });
    return asr;
  })().catch((err) => {
    // 失败后允许重试
    pipelinePromise = null;
    throw err;
  });

  return pipelinePromise;
}

/** 把 16kHz 单声道音频转成文字 */
export async function transcribe(
  audio: Float32Array,
  onProgress?: (p: LoadProgress) => void,
): Promise<string> {
  const asr = await loadAsr(onProgress);
  const out = (await asr(audio, {
    language: 'chinese',
    task: 'transcribe',
    // Whisper 一次吃 30 秒；更长的录音分段
    chunk_length_s: 30,
  })) as { text?: string } | Array<{ text?: string }>;

  const text = Array.isArray(out) ? out.map((o) => o.text ?? '').join('') : (out.text ?? '');
  return text.trim();
}

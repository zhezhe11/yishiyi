/**
 * 语音输入 —— 浏览器自带的 SpeechRecognition。
 *
 * 不引第三方、不上传音频到我们的服务器：识别在浏览器/系统侧完成，
 * 我们只拿回文字。代价是各浏览器支持不一（Chrome / Edge 好，Firefox 没有，
 * Safari 部分支持），所以这里把「不支持」做成一个明确的返回值，而不是抛错。
 */

/** 只用到的那几个字段 —— 不依赖 DOM lib 里是否声明了 SpeechRecognition */
interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((event: SpeechResultEvent) => void) | null;
  onerror: ((event: SpeechErrorEvent) => void) | null;
  onend: (() => void) | null;
}

interface SpeechResultEvent {
  resultIndex: number;
  results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> & {
    length: number;
  };
}

interface SpeechErrorEvent {
  error: string;
}

type Ctor = new () => SpeechRecognitionLike;

/** 取浏览器实现；没有就返回 null */
export function speechCtor(scope: unknown = globalThis): Ctor | null {
  const g = scope as Record<string, unknown>;
  const c = (g.SpeechRecognition ?? g.webkitSpeechRecognition) as Ctor | undefined;
  return typeof c === 'function' ? c : null;
}

export function isSpeechSupported(scope: unknown = globalThis): boolean {
  return speechCtor(scope) !== null;
}

/** 把 W3C 的错误码翻成人话 */
export function speechErrorMessage(code: string): string {
  switch (code) {
    case 'not-allowed':
    case 'service-not-allowed':
      return '麦克风权限被拒了 —— 在浏览器地址栏的站点设置里允许麦克风';
    case 'no-speech':
      return '没听到声音，再说一次试试';
    case 'audio-capture':
      return '找不到麦克风 —— 检查设备是否连上';
    case 'network':
      return '语音识别服务连不上 —— 这个功能需要联网';
    case 'language-not-supported':
      return '浏览器不支持中文识别';
    case 'aborted':
      return '语音输入已停止';
    default:
      return `语音识别出错（${code}）`;
  }
}

export interface Recognizer {
  stop(): void;
}

export interface StartOptions {
  /** 说话前输入框里已有的文字，识别结果接在后面 */
  base: string;
  lang?: string;
  /** 每次都收到「完整的最新文本」，调用方直接塞进输入框 */
  onText: (text: string) => void;
  onError: (message: string) => void;
  onEnd: () => void;
}

/**
 * 开始识别。返回 null 表示浏览器不支持。
 *
 * 累积方式：`isFinal` 的片段并进 finalText，未定稿的片段只作为尾巴显示 ——
 * 这样中间结果不会把前面已定的字重复或吞掉。
 */
export function startRecognition(opts: StartOptions): Recognizer | null {
  const Ctor = speechCtor();
  if (!Ctor) return null;

  const rec = new Ctor();
  rec.lang = opts.lang ?? 'zh-CN';
  rec.continuous = true;
  rec.interimResults = true;

  const base = opts.base;
  let stopped = false;
  let gotResult = false;
  let failed = false;

  rec.onresult = (event) => {
    gotResult = true;
    // 每次都从 0 重建，不按 resultIndex 增量累加 ——
    // 浏览器可能把已定稿的结果重发一遍，增量累加会把前面的字重复。
    let finalText = '';
    let interim = '';
    for (let i = 0; i < event.results.length; i += 1) {
      const r = event.results[i];
      const piece = r[0]?.transcript ?? '';
      if (r.isFinal) finalText += piece;
      else interim += piece;
    }
    opts.onText(base + finalText + interim);
  };

  rec.onerror = (event) => {
    // aborted 是用户自己停的，不算错误
    if (event.error !== 'aborted') {
      failed = true;
      opts.onError(speechErrorMessage(event.error));
    }
  };

  rec.onend = () => {
    if (stopped) return;
    stopped = true;
    // 一句都没识别出来、也没报错就结束了 —— 多半是浏览器没有可用的语音服务。
    // 不说清楚的话，用户只会看到「说了但没字」。
    if (!gotResult && !failed) {
      opts.onError(
        '没有收到识别结果。浏览器的语音识别要靠厂商的在线服务，Chrome / Edge 连不上时就会这样 —— 可以先打字，或换个网络再试。',
      );
    }
    opts.onEnd();
  };

  try {
    rec.start();
  } catch {
    // 重复 start 会抛 InvalidStateError
    opts.onError('语音输入没能启动，稍等一下再试');
    return null;
  }

  return {
    stop: () => {
      try {
        rec.stop();
      } catch {
        /* 已经停了 */
      }
    },
  };
}

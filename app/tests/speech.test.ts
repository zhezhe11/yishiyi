/**
 * 语音输入封装。
 *
 * 浏览器 API 本身没法在 Node 里跑，但**累积逻辑**可以 ——
 * 「中间结果不能把已定的字重复或吞掉」是这里最容易写错的地方。
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  isSpeechSupported,
  speechCtor,
  speechErrorMessage,
  startRecognition,
} from '@/lib/local/speech';

/* ── 假识别器 ─────────────────────────────────────────────────── */

interface FakeResult {
  isFinal: boolean;
  0: { transcript: string };
}

class FakeRecognition {
  lang = '';
  continuous = false;
  interimResults = false;
  onresult: ((e: { resultIndex: number; results: FakeResult[] }) => void) | null = null;
  onerror: ((e: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;

  static last: FakeRecognition | null = null;
  static throwOnStart = false;

  start(): void {
    if (FakeRecognition.throwOnStart) throw new Error('InvalidStateError');
    FakeRecognition.last = this;
  }

  stop(): void {
    this.onend?.();
  }

  abort(): void {
    this.onend?.();
  }
}

const G = globalThis as Record<string, unknown>;

beforeEach(() => {
  G.SpeechRecognition = FakeRecognition;
  FakeRecognition.last = null;
  FakeRecognition.throwOnStart = false;
});

afterEach(() => {
  delete G.SpeechRecognition;
  delete G.webkitSpeechRecognition;
});

/* ── 支持性判断 ───────────────────────────────────────────────── */

describe('浏览器支持', () => {
  it('没有实现就是 null', () => {
    expect(speechCtor({})).toBeNull();
    expect(isSpeechSupported({})).toBe(false);
  });

  it('认 webkit 前缀', () => {
    expect(speechCtor({ webkitSpeechRecognition: FakeRecognition })).toBe(FakeRecognition);
  });

  it('不是函数的不认', () => {
    expect(speechCtor({ SpeechRecognition: {} })).toBeNull();
  });
});

/* ── 错误码 ───────────────────────────────────────────────────── */

describe('错误码翻译', () => {
  it('权限被拒说清楚去哪改', () => {
    expect(speechErrorMessage('not-allowed')).toContain('麦克风权限');
  });

  it('没听到声音', () => {
    expect(speechErrorMessage('no-speech')).toContain('没听到声音');
  });

  it('未知错误码也带上原文', () => {
    expect(speechErrorMessage('weird')).toContain('weird');
  });
});

/* ── 累积逻辑 ─────────────────────────────────────────────────── */

function start(base = '') {
  const texts: string[] = [];
  const errors: string[] = [];
  let ended = 0;
  const rec = startRecognition({
    base,
    onText: (t) => texts.push(t),
    onError: (m) => errors.push(m),
    onEnd: () => {
      ended += 1;
    },
  });
  return { rec, texts, errors, endedCount: () => ended };
}

const say = (results: FakeResult[], resultIndex = 0) => {
  FakeRecognition.last?.onresult?.({ resultIndex, results });
};

const final = (transcript: string): FakeResult => ({ isFinal: true, 0: { transcript } });
const interim = (transcript: string): FakeResult => ({ isFinal: false, 0: { transcript } });

describe('识别结果的累积', () => {
  it('中间结果先显示，定稿后不重复', () => {
    const { texts } = start();

    say([interim('今天练')]);
    say([interim('今天练了肩')]);
    say([final('今天练了肩')]);

    expect(texts).toEqual(['今天练', '今天练了肩', '今天练了肩']);
  });

  it('重发已定稿的结果不会重复 —— 浏览器会这么干', () => {
    const { texts } = start();

    say([final('今天练了肩')]);
    // 第二次事件把第一条又带了一遍（resultIndex 仍是 0）
    say([final('今天练了肩'), interim('读了原则')]);
    say([final('今天练了肩'), final('读了原则')]);

    expect(texts[texts.length - 1]).toBe('今天练了肩读了原则');
  });

  it('接到已有文字后面', () => {
    const { texts } = start('补充：');
    say([final('今天没睡好')]);
    expect(texts[0]).toBe('补充：今天没睡好');
  });

  it('中文标点原样保留', () => {
    const { texts } = start();
    say([final('今天练了肩，读了《原则》。')]);
    expect(texts[0]).toBe('今天练了肩，读了《原则》。');
  });
});

describe('停止与错误', () => {
  it('stop() 会触发 onEnd', () => {
    const { rec, endedCount } = start();
    rec?.stop();
    expect(endedCount()).toBe(1);
  });

  it('用户自己停（aborted）不算错误', () => {
    const { errors } = start();
    FakeRecognition.last?.onerror?.({ error: 'aborted' });
    expect(errors).toHaveLength(0);
  });

  it('权限错误会翻译后报出来', () => {
    const { errors } = start();
    FakeRecognition.last?.onerror?.({ error: 'not-allowed' });
    expect(errors[0]).toContain('麦克风权限');
  });

  it('启动失败不抛错，返回 null', () => {
    FakeRecognition.throwOnStart = true;
    const { rec, errors } = start();
    expect(rec).toBeNull();
    expect(errors[0]).toContain('没能启动');
  });

  it('浏览器不支持时返回 null', () => {
    delete G.SpeechRecognition;
    const { rec, errors } = start();
    expect(rec).toBeNull();
    expect(errors).toHaveLength(0);
  });
});

describe('识别结束但一句都没出来', () => {
  function start() {
    const errors: string[] = [];
    let ended = false;
    startRecognition({
      base: '',
      onText: () => undefined,
      onError: (m) => errors.push(m),
      onEnd: () => {
        ended = true;
      },
    });
    return { rec: FakeRecognition.last!, errors, ended: () => ended };
  }

  it('没结果也没报错时给出可诊断的提示', () => {
    const { rec, errors, ended } = start();
    rec.onend?.();
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('没有收到识别结果');
    expect(ended()).toBe(true);
  });

  it('识别到内容就不再补这条提示', () => {
    const { rec, errors } = start();
    rec.onresult?.({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: '你好' } }] });
    rec.onend?.();
    expect(errors).toHaveLength(0);
  });

  it('已经报过错，就不再叠加「没结果」', () => {
    const { rec, errors } = start();
    rec.onerror?.({ error: 'network' });
    rec.onend?.();
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('需要联网');
  });
});

/**
 * 「记录还是提问」的粗判。
 *
 * 这里锁住的不是准确性（本来就只是粗判），而是几个真实的日语句式：
 * 用户说一句话时，系统不能把「我去过哪些城市」当成一件事去记。
 */

import { describe, expect, it } from 'vitest';

import { looksLikeQuestion, resolveIntent } from '@/lib/local/intent';

describe('判断是不是提问', () => {
  it('带问号的算提问', () => {
    expect(looksLikeQuestion('这个月我练了几次？')).toBe(true);
    expect(looksLikeQuestion('how many cities?')).toBe(true);
  });

  it('疑问词算提问', () => {
    expect(looksLikeQuestion('我去过哪些城市')).toBe(true);
    expect(looksLikeQuestion('为什么最近睡得少')).toBe(true);
    expect(looksLikeQuestion('睡眠和训练有关系吗')).toBe(true);
  });

  it('陈述一件事不算提问', () => {
    expect(looksLikeQuestion('今天练了肩，读了《原则》')).toBe(false);
    expect(looksLikeQuestion('早上体重 70.4kg，跑了 5 公里用了 32 分钟')).toBe(false);
    expect(looksLikeQuestion('搬到了杭州，开始独立接项目')).toBe(false);
    expect(looksLikeQuestion('读完《人类简史》，打了 5 星')).toBe(false);
  });

  it('「几」要跟着量词才算提问 —— 免得把「九点」这类算进去', () => {
    expect(looksLikeQuestion('练了几次')).toBe(true);
    // 「几个」算提问；但「九个」不是
    expect(looksLikeQuestion('做了九组')).toBe(false);
  });
});

describe('结合手动模式', () => {
  it('自动模式走判断', () => {
    expect(resolveIntent('我去过哪些城市？', 'auto')).toBe('chat');
    expect(resolveIntent('今天练了肩', 'auto')).toBe('record');
  });

  it('手动模式覆盖判断', () => {
    expect(resolveIntent('我去过哪些城市？', 'record')).toBe('record');
    expect(resolveIntent('今天练了肩', 'chat')).toBe('chat');
  });

  it('问日报时读归档，不当成查记录也不联网', () => {
    expect(resolveIntent('根据日报里的内容哪些对我有影响', 'auto')).toBe('digest');
    expect(resolveIntent('今天的简报说了什么？', 'auto')).toBe('digest');
  });
});

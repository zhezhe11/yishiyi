/**
 * 平台原生检索。
 *
 * 锁住：B站响应解析（含高亮标签、播放量）、风控码、失败不抛、
 * 热度格式化，以及「哪些问题才去查平台」的粗判。
 */

import { afterEach, describe, expect, it } from 'vitest';

import { parseBilibili } from '@/lib/sources/bilibili';
import { searchPlatform, isPlatformId } from '@/lib/sources';
import { formatCount, heatText } from '@/lib/sources/format';
import { toSearchHits, wantsBilibili } from '@/lib/agent/platforms';
import { platformSearch } from '@/lib/sources/client';

const realFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = realFetch;
});

/** B站真实响应里挑出来的形状 */
const BILI_OK = {
  code: 0,
  data: {
    result: [
      {
        title: '【硬核】<em class="keyword">Rust</em> 异步到底怎么跑起来的',
        bvid: 'BV1xx411c7mD',
        arcurl: 'http://www.bilibili.com/video/BV1xx411c7mD',
        play: 452310,
        pubdate: 1795000000,
        description: '从 Future 讲到调度器',
        author: '某 UP 主',
      },
      {
        title: '第二条没有 bvid',
        arcurl: 'http://www.bilibili.com/video/av123',
        play: 890,
        pubdate: 1795000000,
      },
    ],
  },
};

describe('B站解析', () => {
  it('标题去掉高亮标签', () => {
    const hits = parseBilibili(BILI_OK);
    expect(hits[0].title).toBe('【硬核】Rust 异步到底怎么跑起来的');
  });

  it('优先用 bvid 拼链接，没有就用 arcurl 并改成 https', () => {
    const hits = parseBilibili(BILI_OK);
    expect(hits[0].url).toBe('https://www.bilibili.com/video/BV1xx411c7mD');
    expect(hits[1].url).toBe('https://www.bilibili.com/video/av123');
  });

  it('带上播放量与发布时间', () => {
    const hits = parseBilibili(BILI_OK);
    expect(hits[0].heat).toEqual({ label: '播放', value: 452310 });
    expect(hits[0].publishedAt).toBe(1795000000 * 1000);
  });

  it('播放量为 0 时不造一个假热度', () => {
    const hits = parseBilibili({ code: 0, data: { result: [{ title: 'x', bvid: 'BV1' , play: 0 }] } });
    expect(hits[0].heat).toBeNull();
  });

  it('风控码 -412 明确报出来', () => {
    expect(() => parseBilibili({ code: -412, message: '请求被拦截' })).toThrow(/风控/);
  });

  it('其它非零 code 带上原文', () => {
    expect(() => parseBilibili({ code: -400, message: '参数错误' })).toThrow(/参数错误/);
  });

  it('空结果与坏形状都返回空数组', () => {
    expect(parseBilibili({ code: 0, data: {} })).toEqual([]);
    expect(parseBilibili(null)).toEqual([]);
    expect(parseBilibili({ code: 0, data: { result: 'nope' } })).toEqual([]);
  });
});

describe('热度格式', () => {
  it('千、万、亿', () => {
    expect(formatCount(890)).toBe('890');
    expect(formatCount(45231)).toBe('4.5万');
    expect(formatCount(1200)).toBe('1.2k');
    expect(formatCount(230_000_000)).toBe('2.3亿');
  });

  it('零与非法值', () => {
    expect(formatCount(0)).toBe('0');
    expect(formatCount(Number.NaN)).toBe('0');
  });

  it('带单位的文案', () => {
    expect(heatText({ label: '播放', value: 45231 })).toBe('播放 4.5万');
    expect(heatText(null)).toBe('');
  });
});

describe('搜索入口', () => {
  it('认识的平台只有服务端那三个', () => {
    expect(isPlatformId('bilibili')).toBe(true);
    expect(isPlatformId('github')).toBe(false); // GitHub 走浏览器直连
  });

  it('未知平台直接返回错误，不抛', async () => {
    const r = await searchPlatform({ platform: 'douyin', query: 'x' });
    expect(r.hits).toEqual([]);
    expect(r.error).toContain('不认识的平台');
  });

  it('空查询词', async () => {
    const r = await searchPlatform({ platform: 'bilibili', query: '   ' });
    expect(r.error).toContain('查询词');
  });

  it('上游抛错变成 error 字段，不冒泡', async () => {
    globalThis.fetch = (async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch;

    const r = await searchPlatform({ platform: 'bilibili', query: 'rust' });
    expect(r.hits).toEqual([]);
    expect(r.error).toContain('连不上');
  });

  it('正常返回带热度', async () => {
    globalThis.fetch = (async () => ({
      ok: true,
      status: 200,
      json: async () => BILI_OK,
    })) as unknown as typeof fetch;

    const r = await searchPlatform({ platform: 'bilibili', query: 'rust', limit: 5 });
    expect(r.error).toBeNull();
    expect(r.hits).toHaveLength(2);
    expect(r.hits[0].heat?.value).toBe(452310);
  });
});

describe('平台结果并入通用搜索', () => {
  it('热度写进摘要前缀，字段保留', () => {
    const [hit] = toSearchHits([
      {
        title: 't',
        url: 'https://x',
        snippet: '讲异步',
        publishedAt: null,
        heat: { label: '播放', value: 45231 },
      },
    ]);
    expect(hit.snippet).toBe('[播放 4.5万] 讲异步');
    expect(hit.heat).toEqual({ label: '播放', value: 45231 });
  });

  it('没有热度就不加前缀', () => {
    const [hit] = toSearchHits([
      { title: 't', url: 'https://x', snippet: '  ', publishedAt: null, heat: null },
    ]);
    expect(hit.snippet).toBe('');
  });
});

describe('什么时候去查 B站', () => {
  it('热点模式总查', () => {
    expect(wantsBilibili('今天有什么大事', 'hot')).toBe(true);
  });

  it('提到视频类的才查', () => {
    expect(wantsBilibili('推荐几个 B站 上的 Rust 教程', 'search')).toBe(true);
    expect(wantsBilibili('最近有什么视频值得看', 'search')).toBe(true);
  });

  it('普通提问不查', () => {
    expect(wantsBilibili('我的睡眠和训练量有关系吗', 'search')).toBe(false);
  });
});

describe('浏览器侧入口', () => {
  it('没有服务端时返回空数组，不抛', async () => {
    const hits = await platformSearch({ platform: 'bilibili', query: 'x' });
    expect(hits).toEqual([]);
  });
});

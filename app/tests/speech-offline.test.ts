import { describe, expect, it } from 'vitest';

import { isSilent } from '@/lib/speech/offline';

function tone(amplitude: number, seconds = 0.5) {
  const n = Math.round(16_000 * seconds);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = amplitude * Math.sin((2 * Math.PI * 220 * i) / 16_000);
  return out;
}

describe('isSilent', () => {
  it('全零判定为静音', () => {
    expect(isSilent(new Float32Array(16_000))).toBe(true);
  });

  it('极低的底噪也算静音', () => {
    const noise = new Float32Array(16_000).map(() => (Math.random() - 0.5) * 0.001);
    expect(isSilent(noise)).toBe(true);
  });

  it('正常的说话音量不算静音', () => {
    expect(isSilent(tone(0.05))).toBe(false);
  });

  it('很小的声音也不算静音', () => {
    expect(isSilent(tone(0.01))).toBe(false);
  });

  it('空数组不崩', () => {
    expect(isSilent(new Float32Array(0))).toBe(true);
  });
});

/**
 * 录音 —— 拿到一段 16kHz 单声道音频，交给离线转写。
 *
 * 用 MediaRecorder 采集，再用 AudioContext 解码成 Float32。
 * 采样率在创建 AudioContext 时就定成 16000，decodeAudioData 会顺手重采样 ——
 * 自己写重采样容易出错，而且没必要。
 */

export interface Recorder {
  /** 停止并返回 16kHz 单声道 PCM */
  stop(): Promise<Float32Array>;
  /** 放弃这段录音 */
  cancel(): void;
}

export async function startRecording(): Promise<Recorder> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });

  const chunks: Blob[] = [];
  const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
    ? 'audio/webm;codecs=opus'
    : undefined;
  const mr = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);

  mr.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  };
  mr.start();

  const cleanup = () => {
    for (const t of stream.getTracks()) t.stop();
  };

  return {
    stop() {
      return new Promise<Float32Array>((resolve, reject) => {
        mr.onstop = async () => {
          cleanup();
          try {
            const blob = new Blob(chunks, { type: mr.mimeType || 'audio/webm' });
            const buf = await blob.arrayBuffer();
            const ctx = new AudioContext({ sampleRate: 16_000 });
            const decoded = await ctx.decodeAudioData(buf);
            const pcm = decoded.getChannelData(0).slice();
            await ctx.close();
            resolve(pcm);
          } catch (err) {
            reject(err);
          }
        };
        mr.stop();
      });
    },
    cancel() {
      try {
        mr.stop();
      } catch {
        /* 已经停了 */
      }
      cleanup();
    },
  };
}

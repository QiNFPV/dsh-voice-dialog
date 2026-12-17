// 把裸 PCM（16 位小端）包成最小 WAV，供浏览器 <audio> 直接播放。
// DSH 的 textToSpeech 服务返回的是 pcm-s16le 流（DeepSeek TTS：24 kHz 单声道），
// 需要补 44 字节 RIFF 头；这里不带任何 LIST/INFO 块，严格解析器也能吃。
export function pcm16ToWav(pcm, sampleRate = 24000, channels = 1) {
  const src = Buffer.isBuffer(pcm) ? pcm : Buffer.from(pcm || []);
  const sr = Number(sampleRate) > 0 ? Math.floor(Number(sampleRate)) : 24000;
  const ch = Number(channels) > 0 ? Math.floor(Number(channels)) : 1;
  const align = ch * 2;
  const even = src.length - (src.length % align);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0, 'ascii');
  h.writeUInt32LE(36 + even, 4);
  h.write('WAVE', 8, 'ascii');
  h.write('fmt ', 12, 'ascii');
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);          // PCM
  h.writeUInt16LE(ch, 22);
  h.writeUInt32LE(sr, 24);
  h.writeUInt32LE(sr * align, 28);
  h.writeUInt16LE(align, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36, 'ascii');
  h.writeUInt32LE(even, 40);
  return Buffer.concat([h, src.subarray(0, even)]);
}

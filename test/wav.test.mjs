// PCM -> WAV 包装：node test/wav.test.mjs
import { pcm16ToWav } from '../wav.mjs';

let failed = 0;
const check = (name, cond, extra = '') => {
  if (cond) console.log('PASS  ' + name);
  else { failed += 1; console.log('FAIL  ' + name + (extra ? '  ' + extra : '')); }
};

const pcm = Buffer.alloc(4800, 7);            // 0.1s @24k mono s16le
const w = pcm16ToWav(pcm, 24000, 1);

check('44 字节头 + 数据', w.length === 44 + 4800, `len=${w.length}`);
check('RIFF/WAVE 魔数', w.toString('ascii', 0, 4) === 'RIFF' && w.toString('ascii', 8, 12) === 'WAVE');
check('data 块大小', w.readUInt32LE(40) === 4800, `data=${w.readUInt32LE(40)}`);
check('fmt PCM 单声道 16bit', w.readUInt16LE(20) === 1 && w.readUInt16LE(22) === 1 && w.readUInt16LE(34) === 16);
check('采样率 24000', w.readUInt32LE(24) === 24000, `sr=${w.readUInt32LE(24)}`);
check('byteRate = sr*2', w.readUInt32LE(28) === 48000, `br=${w.readUInt32LE(28)}`);
check('奇数长度截到偶对齐', pcm16ToWav(Buffer.alloc(101, 1), 16000).readUInt32LE(40) === 100);
check('空输入也能生成头', pcm16ToWav(Buffer.alloc(0)).length === 44);
check('支持 Uint8Array 输入', pcm16ToWav(new Uint8Array([1, 2, 3, 4]), 16000).length === 48);
check('非法采样率回退 24000', pcm16ToWav(Buffer.alloc(4), 0).readUInt32LE(24) === 24000);
check('立体声对齐 4 字节', pcm16ToWav(Buffer.alloc(10), 16000, 2).readUInt32LE(40) === 8);
check('默认 24k', pcm16ToWav(Buffer.alloc(4)).readUInt32LE(24) === 24000);

console.log(`\n${failed ? 'FAIL' : 'PASS'}：${failed} 个问题`);
process.exit(failed ? 1 : 0);

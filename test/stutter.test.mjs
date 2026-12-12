// 口吃折叠：node test/stutter.test.mjs
import { collapseStutter } from '../stutter.mjs';

const cases = [
  ['我们来来来来测试一下语语语音功能。', '我们来测试一下语音功能。'],
  ['测试测试测试一下', '测试一下'],
  ['谢谢', '谢谢'],
  ['看看这个', '看看这个'],
  ['慢慢说', '慢慢说'],
  ['哈哈哈哈', '哈哈'],
  ['嘿嘿嘿', '嘿嘿嘿'],
  ['嗯嗯嗯', '嗯'],
  ['明天22222点见', '明天22222点见'],
  ['hello hahaha', 'hello hahaha'],
  ['', ''],
  [null, ''],
  ['可以可以可以', '可以'],
  ['一一一', '一'],
];

let failed = 0;
for (const [input, want] of cases) {
  const got = collapseStutter(input);
  const ok = got === want;
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${JSON.stringify(input)} -> ${JSON.stringify(got)}${ok ? '' : '  (want ' + JSON.stringify(want) + ')'}`);
}
console.log(`\n${failed ? 'FAIL' : 'PASS'}：${cases.length - failed}/${cases.length}`);
process.exit(failed ? 1 : 0);

// 识别候选语言排序：node test/lang-policy.test.mjs
import { orderCandidates } from '../lang.mjs';

const cases = [
  ['固定中文优先，且只保留 4 个', { pin: 'zh', uiLang: 'en', enabled: ['zh', 'en', 'ja', 'ko', 'es', 'fr'] }, ['zh', 'en', 'ja', 'ko']],
  ['未固定时 UI 语言排第一', { pin: 'auto', uiLang: 'fr', enabled: ['zh', 'en', 'ja'] }, ['fr', 'zh', 'en', 'ja']],
  ['去重且忽略 auto', { pin: 'auto', uiLang: 'zh', enabled: ['zh', 'auto', 'en', 'zh'] }, ['zh', 'en']],
  ['固定语言不在勾选里也要带上', { pin: 'de', uiLang: '', enabled: ['zh', 'en'] }, ['de', 'zh', 'en']],
  ['空输入返回空数组', {}, []],
  ['大小写归一', { pin: 'ZH', uiLang: 'EN', enabled: ['Ja'] }, ['zh', 'en', 'ja']],
  ['空字符串与非法值被忽略', { pin: '  ', uiLang: null, enabled: ['', 'en'] }, ['en']],
  ['候选上限 4', { pin: 'auto', uiLang: 'zh', enabled: ['en', 'ja', 'ko', 'es', 'fr'] }, ['zh', 'en', 'ja', 'ko']],
];

let failed = 0;
for (const [name, input, want] of cases) {
  const got = orderCandidates(input);
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `\n      got ${JSON.stringify(got)} want ${JSON.stringify(want)}`}`);
}
console.log(`\n${failed ? 'FAIL' : 'PASS'}：${cases.length - failed}/${cases.length}`);
process.exit(failed ? 1 : 0);

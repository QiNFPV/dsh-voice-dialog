// 界面文案完整性：中英词典键集、占位符一致、t() 用到的键都有定义
// node test/i18n.test.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const src = fs.readFileSync(path.join(here, '..', 'client.js'), 'utf8');

const zhStart = src.indexOf('      zh: {');
const enStart = src.indexOf('      en: {');
const end = src.indexOf('\n    };', enStart);
if (zhStart < 0 || enStart < 0 || end < 0) {
  console.log('FAIL  找不到 MESSAGES 词典');
  process.exit(1);
}
const zhBlock = src.slice(zhStart, enStart);
const enBlock = src.slice(enStart, end);
const keys = (b) => [...b.matchAll(/^\s{8}([a-zA-Z0-9_]+):/gm)].map((m) => m[1]);
const zh = keys(zhBlock);
const en = keys(enBlock);

let failed = 0;
const fail = (m) => { failed += 1; console.log('FAIL  ' + m); };
const pass = (m) => console.log('PASS  ' + m);

const dup = (arr) => arr.filter((k, i) => arr.indexOf(k) !== i);
if (dup(zh).length) fail('zh 重复键: ' + dup(zh).join(',')); else pass(`zh 无重复键 (${zh.length})`);
if (dup(en).length) fail('en 重复键: ' + dup(en).join(',')); else pass(`en 无重复键 (${en.length})`);

const missEn = zh.filter((k) => !en.includes(k));
const missZh = en.filter((k) => !zh.includes(k));
if (missEn.length) fail('缺英文: ' + missEn.join(',')); else pass('中英键集一致');
if (missZh.length) fail('缺中文: ' + missZh.join(','));

const varsOf = (block) => {
  const out = {};
  for (const line of block.split('\n')) {
    const m = line.match(/^\s{8}([a-zA-Z0-9_]+):\s*'(.*)',?\s*$/);
    if (m) out[m[1]] = [...m[2].matchAll(/\$\{(\w+)\}/g)].map((x) => x[1]).sort().join(',');
  }
  return out;
};
const vz = varsOf(zhBlock);
const ve = varsOf(enBlock);
const bad = Object.keys(vz).filter((k) => (vz[k] || '') !== (ve[k] || ''));
if (bad.length) fail('占位符不一致: ' + bad.join(',')); else pass('占位符一致');

const used = [...new Set([...src.matchAll(/\bt\('([a-zA-Z0-9_]+)'/g)].map((m) => m[1]))];
const undef = used.filter((k) => !zh.includes(k));
if (undef.length) fail('未定义的键: ' + undef.join(',')); else pass(`t() 用到的 ${used.length} 个键都有定义`);

console.log(`\n${failed ? 'FAIL' : 'PASS'}：${failed} 个问题`);
process.exit(failed ? 1 : 0);

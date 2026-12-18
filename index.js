// Host half
//  - POST /voice-tutor/stt      浏览器录音 → ffmpeg → 16k 单声道 WAV → 本地 SenseVoice 转写
//  - POST /voice-tutor/arm      语音模式开关，记录当前要朗读的会话
//  - GET  /voice-tutor/audio    前端轮询取待播音频（拿到即清空）
import { promises as fs } from 'node:fs';
import { existsSync, statSync, renameSync } from 'node:fs';
import { synthesize as ttsLocal, catalog as ttsCatalog, available as ttsAvailable, sanitize as ttsSanitize } from './tts.mjs';
import { collapseStutter } from './stutter.mjs';
import { pcm16ToWav } from './wav.mjs';
import {
  checkWhisperUpdates, applyFasterWhisperUpdate, applyModelUpdate,
  resolveModelRepo, hfCacheDir,
} from './whisper-update.mjs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';

const HOME = os.homedir();
// 允许 DSH_HOME 覆盖；默认 ~/.dsh（Windows / macOS / Linux 都用 os.homedir() 展开）
const DSH_DIR = process.env.DSH_HOME || path.join(HOME, '.dsh');

// ffmpeg 只作为兼容兜底：新版客户端直接送 16k WAV，不需要它。
function resolveFfmpeg() {
  if (process.env.VOICE_TUTOR_FFMPEG) return process.env.VOICE_TUTOR_FFMPEG;
  const isWin = process.platform === 'win32';
  // 只挑当前平台有意义的候选：Windows 用 exe，其它平台找 PATH / Homebrew 上的 ffmpeg
  const cands = isWin
    ? [
      path.join(HOME, 'tools', 'ffmpeg', 'bin', 'ffmpeg.exe'),
      'ffmpeg.exe', 'ffmpeg',
    ]
    : [
      '/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg', '/usr/bin/ffmpeg',
      'ffmpeg',
    ];
  for (const c of cands) {
    try {
      if (c.includes('/') || c.includes('\\')) {
        if (existsSync(c)) return c;
      } else return c;   // 交给 PATH
    } catch { /* ignore */ }
  }
  return '';
}
const FFMPEG = resolveFfmpeg();
const TTS_BRIDGE = process.env.VOICE_TUTOR_TTS || 'http://127.0.0.1:8788/v1/audio/speech';
const ASR_URL = process.env.VOICE_TUTOR_ASR || 'http://127.0.0.1:8789/v1/audio/transcriptions';
const ASR_HEALTH = ASR_URL.replace(/\/v1\/audio\/transcriptions$/, '/health');
const ASR_PORT = (() => {
  try {
    const u = new URL(ASR_URL);
    return Number(u.port) || (u.protocol === 'https:' ? 443 : 80);
  } catch { return 8789; }
})();
const ASR_LOCAL = (() => {
  try {
    const u = new URL(ASR_URL);
    return u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '::1';
  } catch { return false; }
})();
// 本地 ASR 桥的 venv python 与 server.py；都可用环境变量覆盖
const VENV_PYTHON = process.env.VOICE_TUTOR_PY
  || path.join(HOME, 'tools', 'fw', '.venv', ...(process.platform === 'win32' ? ['Scripts', 'python.exe'] : ['bin', 'python']));
const ASR_SERVER = process.env.VOICE_TUTOR_ASR_SERVER || path.join(HOME, 'tools', 'asr-bridge', 'server.py');
const WHISPER_REPO = resolveModelRepo();
const HF_CACHE = hfCacheDir();

const LOG = process.env.VOICE_TUTOR_LOG || path.join(DSH_DIR, 'voice-tutor.log');
const INPUT_FILE = process.env.VOICE_TUTOR_INPUT || path.join(DSH_DIR, 'voice-tutor-last-input.json');
const CONFIG_FILE = process.env.VOICE_TUTOR_CONFIG || path.join(DSH_DIR, 'voice-tutor-config.json');

// 外接接口配置（OpenAI 兼容）。空 url 表示不用外接。
const defaultConfig = () => ({
  asr: { url: '', key: '', model: '' },      // POST {url}，multipart 字段 file + model
  tts: { url: '', key: '', model: '', voice: '' },  // POST {url}，JSON {model, input, voice}
  whisperUpdate: {                          // 本地 Whisper 自动更新检查（持久化）
    enabled: true,
    intervalHours: 24,
    lastCheckAt: '',
    lastResult: null,
  },
});
let config = defaultConfig();

// 回给前端时绝不带密钥原文：只告诉“是否已设置”
function publicConfig(c) {
  const cfg = c || defaultConfig();
  return {
    asr: { url: cfg.asr.url || '', model: cfg.asr.model || '', keySet: !!cfg.asr.key },
    tts: {
      url: cfg.tts.url || '', model: cfg.tts.model || '', voice: cfg.tts.voice || '',
      keySet: !!cfg.tts.key,
    },
    whisperUpdate: cfg.whisperUpdate,
  };
}

// 合并外接接口设置：新 key > clearKey > 保留；但 url 的 origin 变了就必须丢掉旧 key，
// 否则用户把地址从 A 服务改成 B 服务（或改成明文 http）时，A 的密钥会被发给 B。
const originOf = (u) => { try { return u ? new URL(String(u)).origin : ''; } catch { return ''; } };
const mergeEndpoint = (next, prev) => {
  if (!next) return { ...prev };
  const out = { ...prev };
  for (const k of ['url', 'model', 'voice']) {
    if (next[k] !== undefined) out[k] = String(next[k] || '').trim();
  }
  const newKey = typeof next.key === 'string' ? next.key.trim() : '';
  const urlChanged = originOf(out.url) !== originOf(prev.url);
  if (newKey) out.key = newKey;
  else if (next.clearKey || urlChanged) out.key = '';
  return out;
};
const isHttpUrl = (u) => !u || /^https?:\/\//i.test(String(u));

// 更新动作的二次确认：按需签发、多槽、90 秒、单次、绑定 target。
// 状态轮询（1.5s/4s/60s）只读状态，不签发 token，避免把刚取到的票顶掉。
const APPLY_TOKEN_TTL = 90000;
const APPLY_TOKEN_MAX = 8;
const applyTokens = new Map();   // token -> { exp, target }
const issueApplyToken = (target = '') => {
  const now = Date.now();
  for (const [k, v] of applyTokens) if (v.exp <= now) applyTokens.delete(k);
  while (applyTokens.size >= APPLY_TOKEN_MAX) applyTokens.delete(applyTokens.keys().next().value);
  const tk = randomUUID().replace(/-/g, '');
  applyTokens.set(tk, { exp: now + APPLY_TOKEN_TTL, target });
  return tk;
};
const takeApplyToken = (t, target = '') => {
  const rec = t ? applyTokens.get(t) : undefined;
  if (!rec) return false;
  applyTokens.delete(t);
  if (rec.exp <= Date.now()) return false;
  return !rec.target || rec.target === target;
};
const log = (...args) => {
  const line = new Date().toISOString() + ' ' + args.map(String).join(' ') + '\n';
  fs.appendFile(LOG, line).catch(() => {});
};

// 日志超过 2MB 就轮转一份，避免无限增长
try {
  if (existsSync(LOG) && statSync(LOG).size > 2 * 1024 * 1024) renameSync(LOG, LOG + '.1');
} catch { /* ignore */ }

async function loadConfig() {
  try {
    const raw = await fs.readFile(CONFIG_FILE, 'utf8');
    const j = JSON.parse(raw);
    config = { ...defaultConfig(), ...j };
    config.asr = { ...defaultConfig().asr, ...(j.asr || {}) };
    config.tts = { ...defaultConfig().tts, ...(j.tts || {}) };
    config.whisperUpdate = { ...defaultConfig().whisperUpdate, ...(j.whisperUpdate || {}) };
  } catch { /* 没配置文件就用默认 */ }
}
// 串行写配置，避免「检查结果」和「设置页保存」同时写导致互相覆盖。
// 先写临时文件再 rename：崩溃/断电不会留下半截 JSON；权限收到 0600。
let saveChain = Promise.resolve();
const saveConfig = () => {
  saveChain = saveChain.then(async () => {
    await fs.mkdir(path.dirname(CONFIG_FILE), { recursive: true }).catch(() => {});
    const tmp = `${CONFIG_FILE}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(config, null, 2), { mode: 0o600 });
    await fs.rename(tmp, CONFIG_FILE);
  }).catch((e) => log('config-save-fail', String(e && e.message || e)));
  return saveChain;
};

// 首次读取配置的 promise：路由在读写配置前等它，避免读到默认值再覆盖用户设置
let configReady = Promise.resolve();

// 外接 ASR：OpenAI 兼容 /v1/audio/transcriptions（multipart）
async function transcribeExternal(wav) {
  const { url, key, model } = config.asr;
  const fd = new FormData();
  fd.append('file', new Blob([wav], { type: 'audio/wav' }), 'audio.wav');
  if (model) fd.append('model', model);
  const headers = {};
  if (key) headers.Authorization = 'Bearer ' + key;
  const r = await fetch(url, { method: 'POST', headers, body: fd, signal: AbortSignal.timeout(60000) });
  if (!r.ok) throw new Error('外部识别 ' + r.status);
  const d = await r.json();
  return String(d.text || d.result || '').trim();
}

// 外接 TTS：OpenAI 兼容 /v1/audio/speech（JSON）
async function ttsExternal(text, voice, signal) {
  const { url, key, model } = config.tts;
  const headers = { 'Content-Type': 'application/json' };
  if (key) headers.Authorization = 'Bearer ' + key;
  const timeout = AbortSignal.timeout(60000);
  const r = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: model || 'tts-1',
      input: text,
      voice: (voice && voice !== 'auto' ? voice : config.tts.voice) || 'alloy',
    }),
    signal: signal && typeof AbortSignal.any === 'function' ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (!r.ok) throw new Error('外部合成 ' + r.status);
  return Buffer.from(await r.arrayBuffer());
}

let asrOkAt = 0;
let asrOk = false;
async function whisperAvailable() {
  if (Date.now() - asrOkAt < 30000) return asrOk;
  try {
    const r = await fetch(ASR_HEALTH, { signal: AbortSignal.timeout(1500) });
    asrOk = r.ok;
  } catch { asrOk = false; }
  asrOkAt = Date.now();
  return asrOk;
}

async function transcribeWhisper(wav, lang, candidates) {
  const r = await fetch(ASR_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      audio: wav.toString('base64'),
      language: lang && lang !== 'auto' ? lang : undefined,
      candidates: lang && lang !== 'auto' ? undefined : (candidates && candidates.length ? candidates.join(',') : undefined),
    }),
    signal: AbortSignal.timeout(180000),
  });
  if (!r.ok) throw new Error('whisper ' + r.status);
  return await r.json();
}

// ---- 识别结果纠错：只用 DSH 自带的模型，不依赖任何外部密钥 ----
const CORRECT_PROVIDER = process.env.VOICE_TUTOR_CORRECT_PROVIDER || 'deepseek-account';
const CORRECT_DSH_MODEL = process.env.VOICE_TUTOR_CORRECT_DSH_MODEL || 'deepseek-flash';

const CORRECT_SYS = '你是语音识别结果的后处理器。只修正识别错误（同音字、漏字、断词、明显的大小写/标点问题），'
  + '保持说话人的原话、原语气、原用词，不要润色、不要扩写、不要翻译、不要解释。'
  + '如果原文没有明显错误，原样返回。只输出修正后的文本本身，不要引号、不要前缀。';

const HALLUCINATIONS = new Set([
  'you', 'thank you', 'thanks', 'thank you.', 'bye', 'bye.', 'okay', 'ok',
  '字幕', '谢谢观看', '谢谢大家', '请不吝点赞', '订阅', '转发', '打赏支持明镜与点点栏目',
  '字幕由amara.org社区提供', 'ご視聴ありがとうございました', 'チャンネル登録',
]);

// 这些单字是正常回答，不能当幻觉丢掉（中文里“对 / 行 / 嗯”很常见；
// 繁体写法也一并放行，Whisper 的日语/中文解码偶尔会吐繁体）
const SINGLE_OK = new Set([
  '对', '對', '行', '是', '嗯', '哦', '好', '要', '能', '走', '停', '来', '來', '给', '給', '中',
]);

// Whisper 在静音/噪声上会凭空造词，这些整句丢掉
function looksHallucinated(text) {
  const t = String(text || '').trim().toLowerCase().replace(/[.,!?。，！？\s]/g, '');
  if (!t) return true;
  if (t.length <= 1) return !SINGLE_OK.has(t);
  return HALLUCINATIONS.has(t);
}

let llmService = null;   // 由 apply() 注入
let llmCooldownUntil = 0; // 纠错失败（未登录 / 429 / 超时）后冷却 60 秒，别每句都白等 15 秒

async function correctViaDsh(text) {
  if (!llmService || Date.now() < llmCooldownUntil) return '';
  let out = '';
  const stream = llmService.stream({
    provider: CORRECT_PROVIDER,
    model: CORRECT_DSH_MODEL,
    system: CORRECT_SYS,
    temperature: 0,
    maxTokens: 1500,
    messages: [{ role: 'user', content: [{ type: 'text', text }] }],
    signal: AbortSignal.timeout(15000),
  });
  let finishKind = '';
  for await (const ch of stream) {
    if (ch && ch.type === 'text-delta') out += ch.text;
    if (ch && ch.type === 'finish') {
      finishKind = (ch.reason && ch.reason.kind) || '';
      if (finishKind && finishKind !== 'stop') {
        log('correct-finish', finishKind, JSON.stringify(ch.reason).slice(0, 160));
        if (finishKind === 'error' || finishKind === 'aborted') llmCooldownUntil = Date.now() + 60000;
      }
      break;
    }
  }
  // 非正常结束（error / aborted / max-tokens …）时输出可能是半截，宁可不改，也别覆盖用户原句
  if (finishKind && finishKind !== 'stop') return '';
  if (!out) log('correct-empty');
  return out.trim();
}

async function correctText(text) {
  if (!text || text.length < 2) return text;
  // 数字、编号、金额这类内容纠错风险高（模型可能把数字改掉），整句跳过
  if (/\d[\d\s\-—–.]{5,}\d/.test(text)) return text;
  try {
    const fixed = await correctViaDsh(text);
    if (!fixed) return text;
    return fixed.replace(/^["'「『]|["'」』]$/g, '').split('\n')[0].trim() || text;
  } catch (e) {
    llmCooldownUntil = Date.now() + 60000;
    log('correct-fail', String(e && e.message || e));
    return text;
  }
}

// 只取裸 PCM，再手写最小 WAV 头：ffmpeg 默认会加 LIST/INFO 块，严格解析器会判非法。
function toPcm(inputPath, outputPath) {
  return new Promise((resolve, reject) => {
    const p = spawn(FFMPEG, [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-i', inputPath,
      '-vn', '-ac', '1', '-ar', '16000',
      '-f', 's16le', '-acodec', 'pcm_s16le',
      outputPath,
    ], { stdio: 'ignore', windowsHide: true });
    p.on('error', reject);
    p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error('ffmpeg exit ' + code))));
  });
}

function wrapWav(pcm) {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(16000, 24);
  header.writeUInt32LE(16000 * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

function readBody(req, limit = 32 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new Error('body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function json(res, code, obj) {
  const body = Buffer.from(JSON.stringify(obj));
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': body.length });
  res.end(body);
}

/** 只取可见的助手正文，绝不把 reasoning/thinking 念出来 */
function extractText(data) {
  const m = (data && (data.message || data)) || null;
  if (!m) return '';
  const c = m.content !== undefined ? m.content : m.text;
  if (typeof c === 'string') return c.replace(/\s+/g, ' ').trim();
  if (Array.isArray(c)) {
    return c
      .filter((b) => b && typeof b.text === 'string' && (b.type === 'text' || b.type === undefined))
      .map((b) => b.text)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
  }
  return '';
}

/** 判断一段文本的主语言，用于「跟随用户所说的话」选音色 */
function dominantLang(t) {
  const s = String(t || '');
  const ja = (s.match(/[\u3040-\u30ff]/g) || []).length;
  const zh = (s.match(/[\u4e00-\u9fff]/g) || []).length;
  const ko = (s.match(/[\uac00-\ud7af]/g) || []).length;
  const en = (s.match(/[A-Za-z]/g) || []).length;
  if (ja >= 2 && ja >= zh * 0.25) return 'ja';
  if (ko > zh && ko > 0) return 'ko';
  if (zh > 0 && zh >= en * 0.4) return 'zh';
  if (en > 0) return 'en';
  return 'auto';
}

export { orderCandidates } from './lang.mjs';
import { orderCandidates } from './lang.mjs';

// DSH 0.3+ 的路由准入由 webServer 的 auth:'required' 承担，不再硬依赖 connection；
// 老版本（没有路由级 auth）仍用 ctx.get('connection').requestRejection 兜底。
export const inject = ['webServer'];

export function apply(ctx) {
  const web = ctx.get('webServer');
  const speech = ctx.get('speechToText');
  const connection = ctx.get('connection');
  llmService = ctx.get('llm') || null;
  if (!web) { loadConfig().catch(() => {}); return; }

  log('apply', 'llm=', !!llmService, 'web=', !!web, 'speech=', !!speech);

  let armedSession = null;
  let armedAt = 0;
  let armedUntil = 0;       // 心跳过期时间：客户端每 5s 续一次，15s 没续就失效
  let armedLang = 'auto';   // auto | zh | en | ja
  let lastSttNorm = '';
  let lastSttAt = 0;
  let voicedAt = 0;         // 最近一次「语音输入」的时间；只有它之后的回复才朗读
  // 语音轮次：从一句语音输入开始，到该会话 turn/end（或用户改打字 / 退出语音）为止。
  // 工具调用 / 电脑操作（如 cua_flow）可能跑几分钟，这期间朗读资格不再被 60 秒掐断。
  let voiceTurn = null;      // { sid, at, active }
  let pendingVoice = null;   // { until, raw, fixed, manual }：最近一条待确认的语音草稿（判定下一条用户消息是否就是它）
  const VOICE_TURN_MAX_MS = 20 * 60 * 1000;
  const voiceTurnLive = (sid, now = Date.now()) => !!(voiceTurn && voiceTurn.active
    && String(voiceTurn.sid) === String(sid) && now - voiceTurn.at < VOICE_TURN_MAX_MS);
  // 归一化与「是否同一句」比较：取消自动发送后自己打的字不能被当成语音；手动草稿允许少量修改
  const normVoiceText = (s) => String(s || '').toLowerCase().replace(/[\s.,!?。，！？'’"'“”‘’、；;：:]/g, '');
  const bigrams = (s) => { const m = new Map(); for (let i = 0; i < s.length - 1; i++) { const g = s.slice(i, i + 2); m.set(g, (m.get(g) || 0) + 1); } return m; };
  const looksLikeDraft = (said, draft) => {
    if (!said || !draft) return false;
    if (said === draft) return true;
    if (said.length < 2 || draft.length < 2) return false;
    const a = bigrams(said); const b = bigrams(draft);
    let inter = 0, aTotal = 0, bTotal = 0;
    for (const v of a.values()) aTotal += v;
    for (const v of b.values()) bTotal += v;
    for (const [g, n] of b) { if (a.has(g)) inter += Math.min(n, a.get(g)); }
    const union = aTotal + bTotal - inter;
    return union > 0 && inter / union >= 0.6;   // 二元组 Jaccard ≥ 0.6 视为同一句（小幅改字仍算）
  };
  let lastSpoken = '';
  let lastSpokenAt = 0;    // skip-dup 只看 5 秒内：连续两轮相同的「好的。」不能被永久吞掉
  let synthGen = 0;        // 合成世代：新回复 / 退出语音 / 新合成开始后，旧的在途结果直接丢弃
  let synthAbort = null;   // 当前在途合成的 AbortController
  let synthBusy = 0;       // 正在合成的任务数（/arm 回报 waiting 时把「合成中/待取音频」也算作仍在进行）
  let pending = null;      // { id, buf }
  let seq = 0;
  const seenTypes = new Set();
  let seenSilent = false;

  // 宿主自带的朗读服务（DSH 0.3+ 的 textToSpeech；如 DeepSeek TTS，24 kHz PCM）。
  // 只有当前 provider 已就绪才用；文本会交给该 provider，按 DSH 的配置走（音色也在 DSH 朗读设置里选）。
  // 失败按 SpeechSynthesisError.code 分级熔断：登录/额度问题冷却 5 分钟，限流 60 秒，
  // 其余连续 3 次失败冷却 5 分钟——避免每条回复都白等一个已知不可用的付费 provider。
  let dshTtsUntil = 0;
  let dshTtsFails = 0;
  let dshTtsLastSel = '';   // 上一次看到的 selected|availability.phase：变了就视为 provider / 登录态变了
  const noteDshTtsError = (e) => {
    // DOMException（超时/中止）的 code 是数字（如 23），只认 SpeechSynthesisError 的字符串 code
    const code = typeof (e && e.code) === 'string' ? e.code : '';
    const now = Date.now();
    if (code === 'sign-in-required' || code === 'api-key-invalid' || code === 'quota-exceeded') {
      dshTtsUntil = now + 300000; dshTtsFails = 0;
    } else if (code === 'rate-limited') {
      dshTtsUntil = now + 60000; dshTtsFails = 0;
    } else if (code === 'text-rejected') {
      // 文本本身被拒：不熔断 provider，也不重试同一段
    } else {
      dshTtsFails += 1;
      if (dshTtsFails >= 3) { dshTtsUntil = now + 300000; dshTtsFails = 0; }
    }
    log('tts-dsh-fail', code || (e && e.name) || '', String(e && e.message || e).slice(0, 160),
      dshTtsUntil > now ? 'cool=' + Math.round((dshTtsUntil - now) / 1000) + 's' : '');
  };
  const ttsViaDsh = async (text, signal) => {
    const svc = ctx.get('textToSpeech');
    if (!svc || typeof svc.resolve !== 'function' || typeof svc.synthesize !== 'function') return null;
    // 付费 provider 只收清洗后的纯文本：去掉 markdown/代码块/URL，清洗后为空就不发请求
    const clean = ttsSanitize(text).trim();
    if (!clean) return null;
    text = clean;
    let channels = 1;
    const snap = typeof svc.snapshot === 'function' ? svc.snapshot() : null;
    if (snap) {
      const pv = (snap.providers || []).find((p) => p && p.id === snap.selected);
      if (!pv) return null;
      const phase = (pv.availability && pv.availability.phase) || '';
      const selKey = String(snap.selected || '') + '|' + phase;
      if (selKey !== dshTtsLastSel) {
        // provider 或可用性变了（登录好了 / 换了 provider）：清掉旧熔断，给新状态一次机会
        dshTtsLastSel = selKey; dshTtsUntil = 0; dshTtsFails = 0;
      }
      if (pv.availability && pv.availability.phase !== 'ready') return null;
      if (Number(pv.channels) > 0) channels = Math.floor(Number(pv.channels));
      // 超过 provider 的文本上限时 resolve 必然抛 text-rejected：直接跳过，别浪费一次调用
      if (Number(pv.maxCharacters) > 0 && text.length > Number(pv.maxCharacters)) {
        log('tts-dsh-skip-long', text.length, '>', pv.maxCharacters);
        return null;
      }
    }
    if (Date.now() < dshTtsUntil) return null;
    try {
      const spec = svc.resolve({ text });
      const chunks = [];
      let bytes = 0;
      const timeout = AbortSignal.timeout(25000);
      const sig = signal && typeof AbortSignal.any === 'function' ? AbortSignal.any([signal, timeout]) : timeout;
      for await (const c of svc.synthesize(spec, sig)) {
        const b = Buffer.from(c);
        bytes += b.length;
        if (bytes > 10 * 1024 * 1024) throw new Error('dsh-tts-too-large');
        chunks.push(b);
      }
      if (!bytes) throw new Error('dsh-tts-empty');
      const fmt = (spec.provider && spec.provider.info && spec.provider.info.audio) || {};
      if (fmt.encoding && fmt.encoding !== 'pcm-s16le') throw new Error('dsh-tts-format ' + fmt.encoding);
      const sr = Number(fmt.sampleRate) || 24000;
      dshTtsFails = 0;
      return { buf: pcm16ToWav(Buffer.concat(chunks), sr, channels), mime: 'audio/wav', engine: 'dsh-tts' };
    } catch (e) {
      if (signal && signal.aborted) throw new Error('aborted');
      noteDshTtsError(e);
      return null;
    }
  };

  // 返回 { buf, mime }：Edge / 桥是 MP3，DSH textToSpeech 是 WAV，MIME 必须如实透传
  const synth = async (text, lang, signal) => {
    const voice = lang && lang !== 'auto' ? lang : 'auto';
    const aborted = () => signal && signal.aborted;
    if (aborted()) throw new Error('aborted');   // 取消后别再往下试下一级
    // 1) 设置里填的外接 TTS
    if (config.tts.url) {
      try {
        const cleanExt = ttsSanitize(text).trim();   // 外接 TTS 同样只送清洗后的纯文本
        if (cleanExt) return { buf: await ttsExternal(cleanExt, voice, signal), mime: 'audio/mpeg', engine: 'external' };
      }
      catch (e) { if (aborted()) throw new Error('aborted'); log('tts-external-fail', String(e && e.message || e)); }
    }
    // 2) 内置 Edge TTS（无外部进程）
    try {
      if (await ttsAvailable()) {
        const r = await ttsLocal(text, voice);
        return { buf: r.buf, mime: 'audio/mpeg', engine: 'edge' };
      }
    } catch (e) {
      if (aborted()) throw new Error('aborted');
      log('tts-local-fail', String(e && e.message || e));
    }
    if (aborted()) throw new Error('aborted');
    // 3) 宿主自带的 textToSpeech（DSH 0.3+，如 DeepSeek TTS）：比本机桥可靠，先试它
    try {
      const out = await ttsViaDsh(text, signal);
      if (out) return out;
    } catch (e) {
      if (aborted()) throw new Error('aborted');
      log('tts-dsh-fail', String(e && e.message || e));
    }
    if (aborted()) throw new Error('aborted');
    // 4) 本机 TTS 桥（8788，通常没起；给个短超时，别卡住浏览器兜底）
    try {
      const res = await fetch(TTS_BRIDGE, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ input: text, voice }),
        signal: signal && typeof AbortSignal.any === 'function'
          ? AbortSignal.any([signal, AbortSignal.timeout(15000)])
          : AbortSignal.timeout(15000),
      });
      if (!res.ok) throw new Error('TTS ' + res.status);
      return { buf: Buffer.from(await res.arrayBuffer()), mime: 'audio/mpeg', engine: 'bridge' };
    } catch (e) {
      if (aborted()) throw new Error('aborted');
      log('tts-bridge-fail', String(e && e.message || e));
    }
    throw new Error('no tts available');
  };

  // ---- 本地 Whisper 更新检查（faster-whisper 包 + 模型 revision）----
  let wuTimer = null;
  let wuChecking = false;
  let wuJob = null;

  const wuCfg = () => ((config.whisperUpdate && typeof config.whisperUpdate === 'object')
    ? config.whisperUpdate : defaultConfig().whisperUpdate);

  const whisperStatus = () => {
    const c = wuCfg();
    return {
      enabled: c.enabled !== false,
      intervalHours: Number(c.intervalHours) || 24,
      lastCheckAt: c.lastCheckAt || '',
      result: c.lastResult || null,
      checking: wuChecking,
      job: wuJob,
      local: ASR_LOCAL,
      repo: WHISPER_REPO,
      python: VENV_PYTHON,
      cacheDir: HF_CACHE,
      model: path.join(HF_CACHE, 'models--' + WHISPER_REPO.replace(/\//g, '--')),
    };
  };

  const persistWhisper = async (patch) => {
    config.whisperUpdate = { ...defaultConfig().whisperUpdate, ...wuCfg(), ...(patch || {}) };
    try { await saveConfig(); } catch (e) { log('wu-save-fail', String(e && e.message || e)); }
  };

  const runWhisperCheck = async (trigger) => {
    if (wuChecking) return null;
    wuChecking = true;
    const t0 = Date.now();
    try {
      const result = await checkWhisperUpdates({
        venvPython: VENV_PYTHON,
        repo: WHISPER_REPO,
        cacheDir: HF_CACHE,
        timeoutMs: 8000,
      });
      result.trigger = trigger;
      await persistWhisper({ lastCheckAt: result.checkedAt, lastResult: result });
      log('wu-check', trigger,
        'fw=', String(result.fastwhisper.installed || '?'), '->', String(result.fastwhisper.latest || '?'),
        'model=', String(result.model.localRevision || '').slice(0, 8), '->', String(result.model.remoteRevision || '').slice(0, 8),
        'update=', result.hasUpdate, 'ms=', Date.now() - t0);
      return result;
    } catch (e) {
      log('wu-check-fail', trigger, String(e && e.message || e));
      return null;
    } finally {
      wuChecking = false;
    }
  };

  const wuIntervalMs = () => Math.max(1, Number(wuCfg().intervalHours) || 24) * 3600 * 1000;

  const scheduleWhisperWatch = (delayMs) => {
    if (wuTimer) clearTimeout(wuTimer);
    wuTimer = null;
    if (wuCfg().enabled === false) return;
    wuTimer = setTimeout(async () => {
      wuTimer = null;
      if (wuCfg().enabled !== false) await runWhisperCheck('auto');
      scheduleWhisperWatch(wuIntervalMs());
    }, Math.max(1000, Number(delayMs) || 1000));
  };

  const startWhisperApply = (target) => {
    if (!ASR_LOCAL) throw new Error('当前识别地址不是本机 ASR 桥，无法自动更新');
    if (wuJob && !wuJob.done) throw new Error('已有更新任务进行中，请稍候');
    const job = {
      target, done: false, ok: false, phase: '准备中…', percent: null,
      startedAt: new Date().toISOString(), finishedAt: '', error: '',
    };
    wuJob = job;
    const onProgress = (phase, percent) => {
      if (phase) job.phase = String(phase);
      if (percent !== null && percent !== undefined && Number.isFinite(Number(percent))) {
        job.percent = Math.max(0, Math.min(100, Math.round(Number(percent))));
      }
      log('wu-apply', target, job.phase, job.percent == null ? '' : job.percent + '%');
    };
    (async () => {
      try {
        if (target === 'fastwhisper') {
          const prev = (wuCfg().lastResult && wuCfg().lastResult.fastwhisper
            && wuCfg().lastResult.fastwhisper.installed) || '';
          const out = await applyFasterWhisperUpdate({
            venvPython: VENV_PYTHON, serverPy: ASR_SERVER, port: ASR_PORT,
            asrHealth: ASR_HEALTH, transcribeUrl: ASR_URL,
            previousVersion: prev, onProgress,
          });
          job.phase = 'faster-whisper 已更新到 ' + (out.version || '新版本') + '，本地识别桥已重启';
        } else if (target === 'model') {
          const r = wuCfg().lastResult || {};
          const md = r.model || {};
          let remote = md.remoteRevision || '';
          let size = Number(md.sizeBytes) || 0;
          let repo = md.repo || WHISPER_REPO;
          if (!remote) {
            onProgress('先检查一次远程版本…');
            const fresh = await runWhisperCheck('apply');
            remote = (fresh && fresh.model.remoteRevision) || '';
            size = Number(fresh && fresh.model.sizeBytes) || 0;
            repo = (fresh && fresh.model.repo) || repo;
          }
          if (!remote) throw new Error('拿不到远程模型版本，请先点「立即检查」');
          const out = await applyModelUpdate({
            venvPython: VENV_PYTHON, repo, revision: remote, cacheDir: HF_CACHE,
            sizeBytes: size, serverPy: ASR_SERVER, port: ASR_PORT,
            asrHealth: ASR_HEALTH, transcribeUrl: ASR_URL,
            previousRevision: md.localRevision || '', onProgress,
          });
          job.phase = '模型已更新到 ' + String(out.revision || '').slice(0, 8) + '，本地识别桥已重启';
        } else {
          throw new Error('未知的更新目标');
        }
        job.ok = true;
      } catch (e) {
        job.error = String(e && e.message || e);
        job.phase = '更新失败';
        log('wu-apply-fail', target, job.error);
      } finally {
        job.done = true;
        job.finishedAt = new Date().toISOString();
        runWhisperCheck('after-apply').catch(() => {});
      }
    })();
    return job;
  };

  // 我这条回复说完 → 合成音频排队
  ctx.on('session/event', (session, event) => {
    try {
      const sid = session && (session.id || session.sessionId);
      const type = event && event.type;
      if (process.env.VOICE_TUTOR_DEBUG === '1' && type && !seenTypes.has(type)) {
        seenTypes.add(type);
        log('event-type-seen', type, 'sid=', sid, 'armed=', armedSession);
      }
      if (!armedSession) return;
      if (Date.now() > armedUntil) { armedSession = null; voiceTurn = null; pendingVoice = null; log('arm-expired'); return; }
      if (String(sid) !== String(armedSession)) {
        log('skip-wrong-session', 'event-sid=', sid, 'armed=', armedSession, 'type=', type);
        return;
      }
      // 语音轮次跟踪：step/*、tool/call、tool/result 等任何事件都续期，直到 turn/end（或超 20 分钟上限）
      const nowTs = Date.now();
      const turnHere = voiceTurnLive(sid, nowTs);
      if (turnHere) voiceTurn.at = nowTs;
      else if (voiceTurn && String(voiceTurn.sid) === String(sid)) voiceTurn = null;
      if (type === 'turn/end') {
        if (turnHere) { voiceTurn = null; voicedAt = 0; log('voice-turn-end'); }
        return;
      }
      if (type === 'user/message') {
        const said = extractText(event.data).slice(0, 300);
        const saidNorm = normVoiceText(said);
        // 语音来源必须同时满足「在确认窗口内」且「正文对得上那条语音草稿」（原始或纠错后的文本，允许少量修改）。
        // 只按时间判会把「取消自动发送后自己打的字」误当语音；也不会因用户手动确认花了超过 2 分钟而误读键盘消息。
        const pv = pendingVoice;
        pendingVoice = null;
        let byPending = false;
        if (pv && nowTs < pv.until && saidNorm) {
          byPending = looksLikeDraft(saidNorm, pv.raw) || looksLikeDraft(saidNorm, pv.fixed);
        }
        // 没有待确认草稿时保留旧行为（STT 后 5 秒内算语音）
        const byRecent = !pv && !!(lastSttAt && nowTs - lastSttAt < 5000);
        const kind = (byPending || byRecent) ? 'voice' : 'text';
        if (kind === 'text') { voicedAt = 0; voiceTurn = null; }   // 打字消息：不许朗读回复
        else voiceTurn = { sid: String(sid), at: nowTs, active: true };
        fs.writeFile(INPUT_FILE, JSON.stringify({
          kind, at: new Date().toISOString(), text: said,
        }, null, 2)).catch(() => {});
        log('input-kind', kind, 'src=', byPending ? 'voice-draft' : (byRecent ? 'recent-stt' : 'typed'), said.slice(0, 24));
        return;
      }
      if (type !== 'assistant/message') return;
      // 只有「语音输入之后」的回复才朗读：键盘打字时不发声；语音轮次进行中不受 60 秒限制
      const turnStill = voiceTurnLive(sid);
      if (!voicedAt || (Date.now() - voicedAt > 60000 && !turnStill)) {
        if (!seenSilent) { seenSilent = true; log('skip-not-voice'); }
        return;
      }      // 只念新发生的回复：会话重放历史事件时，旧消息一律跳过
      const rawT = event.data && (event.data.time ?? event.data.at ?? event.data.timestamp);
      let ms = NaN;
      if (typeof rawT === 'number') ms = rawT < 1e12 ? rawT * 1000 : rawT;
      else if (typeof rawT === 'string') ms = Date.parse(rawT);
      if (Number.isFinite(ms) && armedAt && ms < armedAt - 2000) {
        log('skip-old', 'eventT=', ms, 'armedAt=', armedAt);
        return;
      }
      // 截断后若落在代理对中间，去掉孤立的高代理项（否则 TTS 会 400 text-rejected）
      const text = extractText(event.data).slice(0, 600).replace(/[\uD800-\uDBFF]$/, '');
      if (text && text === lastSpoken && Date.now() - lastSpokenAt < 5000) { log('skip-dup'); return; }
      lastSpoken = text;
      lastSpokenAt = Date.now();
      log('assistant-event', 'len=', text.length, 'head=', text.slice(0, 40));
      if (!text || text.length < 2) {
        try {
          const m = (event.data && (event.data.message || event.data)) || {};
          const blocks = Array.isArray(m.content) ? m.content.map((b) => b && b.type).join(',') : typeof m.content;
          log('skip-empty', 'blocks=', blocks);
        } catch { log('skip-empty'); }
        return;
      }
      setImmediate(async () => {
        // 新合成开始就作废上一单：旧结果（含错误）回来后世代号对不上，直接丢弃
        const myGen = ++synthGen;
        try { if (synthAbort) synthAbort.abort(); } catch { /* ignore */ }
        const ac = new AbortController();
        synthAbort = ac;
        synthBusy += 1;
        try {
          // 用「回复本身的文字」决定音色：回中文就中文音色，回英文就英文音色。
          // （之前跟随用户说话语言，导致中文回复被英文音色念成乱码）
          const voice = armedLang !== 'auto' ? armedLang : 'auto';
          log('synth-begin', 'len=', text.length, 'voice=', voice);
          const out = await synth(text, voice, ac.signal);
          if (myGen !== synthGen || !armedSession || String(armedSession) !== String(sid)) { log('synth-stale', 'id=', myGen); return; }
          if (!voiceTurnLive(sid)) voicedAt = 0;   // 同一语音轮次里的后续（最终）回复仍要朗读；轮次结束后才清
          seq += 1;
          pending = { id: seq, buf: out.buf, mime: out.mime || 'audio/mpeg' };
          log('synth-ok', 'bytes=', out.buf.length, 'id=', seq, 'mime=', out.mime || 'audio/mpeg', 'engine=', out.engine || '');
        } catch (e) {
          if (myGen !== synthGen || !armedSession || String(armedSession) !== String(sid)) { log('synth-stale-err', String(e && e.message || e)); return; }
          // Edge / DSH TTS 都不可用时别哑火：把文本交给浏览器原生 speechSynthesis 念
          log('synth-fallback-browser', String(e && e.message || e));
          if (!voiceTurnLive(sid)) voicedAt = 0;
          seq += 1;
          pending = { id: seq, fallbackText: ttsSanitize(text), lang: dominantLang(text) };
        } finally {
          if (synthAbort === ac) synthAbort = null;
          synthBusy = Math.max(0, synthBusy - 1);
        }
      });
    } catch (e) {
      log('handler-error', String(e && e.message || e));
    }
  });

  const handler = async (req, res, peer) => {
    // DSH 0.3+：WebServer 按路由 auth:'required' 完成准入，并把 owner peer 传进来；
    // 旧版没有路由级 auth，也没有 peer，调用方用 connection.requestRejection 兜底。
    // 两个都没有就失败关闭（503）。
    const rejection = (() => {
      try {
        if (peer) return undefined;
        if (connection && typeof connection.requestRejection === 'function') return connection.requestRejection(req);
        return 503;
      } catch {
        return 503;
      }
    })();
    if (rejection !== undefined) {
      log('route-rejected', rejection, req.method, req.url);
      res.statusCode = rejection;
      res.end();
      return;
    }

    // 纵深防御：浏览器跨站子资源请求可以不带 Origin，但会带 Sec-Fetch-Site。
    const sfs = String(req.headers['sec-fetch-site'] || '').toLowerCase();
    if (sfs && sfs !== 'same-origin' && sfs !== 'none') {
      log('route-rejected-sfs', sfs, req.method, req.url);
      res.statusCode = 403;
      res.end();
      return;
    }
    if (req.method === 'POST') {
      const ct = String(req.headers['content-type'] || '').toLowerCase();
      if (!ct.startsWith('application/json')) {
        return json(res, 415, { error: 'Content-Type must be application/json' });
      }
    }

    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const p = url.pathname;

    if (p === '/voice-tutor/stt') {
      if (req.method !== 'POST') return json(res, 405, { error: 'POST only' });
      const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'voice-tutor-'));
      const inPath = path.join(tmpDir, randomUUID() + '.bin');
      const pcmPath = path.join(tmpDir, randomUUID() + '.pcm');
      try {
        const raw = await readBody(req);
        let body = {};
        try { body = JSON.parse(raw.toString('utf8')); } catch { /* 空 body */ }
        if (!(Number(body.v) >= 3)) {
          log('ignore-legacy-stt');
          return json(res, 409, { error: 'legacy-client', text: '' });
        }
        const b64 = String(body.audio || '').replace(/^data:[^,]*,/, '');
        // 识别语言：客户端固定（pin）优先；没固定就 auto，只把候选传给桥做对照
        const pinLang = String(body.asrLang || '').trim().toLowerCase();
        const sttLang = pinLang && pinLang !== 'auto' ? pinLang : 'auto';
        if (sttLang !== 'auto') log('stt-pin', sttLang);
        const candLangs = orderCandidates({
          pin: sttLang,
          uiLang: body.uiLang,
          enabled: Array.isArray(body.langs) ? body.langs.filter((x) => typeof x === 'string') : [],
        });
        if (!b64) return json(res, 400, { error: 'missing audio' });
        if (body.sessionId) {
          const nextArmed = String(body.sessionId);
          // 同一会话里多次识别只续期；只有会话变了才重置时间基准（否则旧回复会被 skip-old 误丢）
          if (String(armedSession) !== nextArmed) { armedAt = Date.now(); pendingVoice = null; }   // 隐式切会话：旧草稿作废
          armedSession = nextArmed;
          armedUntil = Date.now() + 15000;
          if (body.lang) armedLang = String(body.lang);
          log('auto-arm', armedSession, 'lang=', armedLang);
        }
        const rawAudio = Buffer.from(b64, 'base64');
        let wav;
        if (rawAudio.length > 12 && rawAudio.toString('ascii', 0, 4) === 'RIFF') {
          wav = rawAudio;                       // 新版客户端直接给 16k WAV，不需要 ffmpeg
        } else {
          if (!FFMPEG) return json(res, 400, { error: '需要 WAV 音频（本机未找到 ffmpeg）' });
          await fs.writeFile(inPath, rawAudio);
          await toPcm(inPath, pcmPath);
          wav = wrapWav(await fs.readFile(pcmPath));
        }
        const t0 = Date.now();
        // 识别语言已在上方决定（pin 或 auto）；下拉里选的音色只用于朗读。
        let spec;
        let langUsed = 'auto';
        let text = '';
        let engine = 'dsh';
        let transcribed = false;   // 成功调用过任何一个引擎（哪怕结果为空串）：空结果不能当失败再往下穿透
        if (config.asr.url) {
          try {
            text = await transcribeExternal(wav);
            engine = 'external';
            transcribed = true;
          } catch (e) {
            log('asr-external-fail', String(e && e.message || e));
          }
        }
        if (!transcribed && await whisperAvailable()) {
          try {
            const w = await transcribeWhisper(wav, sttLang, candLangs);
            text = String(w.text || '').trim();
            langUsed = w.language || sttLang;
            engine = 'whisper';
            transcribed = true;
          } catch (e) {
            log('whisper-fail', String(e && e.message || e));
          }
        }
        if (!transcribed) {
          if (!speech || typeof speech.resolve !== 'function' || typeof speech.transcribe !== 'function') {
            return json(res, 503, {
              error: '未检测到可用语音识别服务（本机 Whisper 未启动，宿主也没有 speechToText）',
            });
          }
          try {
            if (sttLang !== 'auto') {
              try {
                spec = speech.resolve({ audio: wav, language: sttLang });
                langUsed = sttLang;
              } catch {
                spec = speech.resolve({ audio: wav });
              }
            } else {
              spec = speech.resolve({ audio: wav });
            }
            const t = await speech.transcribe(spec, AbortSignal.timeout(120000));
            text = String(t.text || '');
            engine = 'dsh';
            transcribed = true;
          } catch (e) {
            // 未登录 / 429 / 没有 provider：明确告诉前端是宿主识别失败，不要落成笼统 500
            log('dsh-speech-fail', String(e && e.message || e));
            return json(res, 502, { error: '宿主语音识别失败：' + String(e && e.message || e) });
          }
        }
        // 先本地折掉口吃（来来来来 / 语语语），再走幻觉与去重判断
        text = collapseStutter(text);
        const spoken = dominantLang(text);
        if (looksHallucinated(text)) {
          log('stt-hallucination', JSON.stringify(String(text).slice(0, 24)));
          return json(res, 200, { v: 3, text: '', spoken: 'auto', lang: 'auto', engine });
        }

        // 总闸：同一句话 8 秒内只放行一次（挡住多客户端/重复片段）
        const norm = String(text || '').toLowerCase().replace(/[\s.,!?。，！？'’]/g, '');
        const nowMs = Date.now();
        if (norm && norm === lastSttNorm && nowMs - lastSttAt < 8000) {
          log('stt-dup', 'text=', String(text).slice(0, 30));
          return json(res, 200, { text: '', dup: true, spoken, lang: langUsed });
        }
        if (norm) {
          lastSttNorm = norm; lastSttAt = nowMs;
          voicedAt = Date.now();     // 这句是语音输入：下一次回复要朗读
          seenSilent = false;
          // 这里只记「待确认语音草稿」，绝不在此创建 voiceTurn：用户可能清空草稿永不发送，
          // 那样 voiceTurn 会僵死 20 分钟、/arm 一直回报 waiting。轮次只在 user/message 确认后创建。
          // 确认窗口：manual → 2 分钟（用户核对后按回车才发）；定时档 → 延时 + 8 秒缓冲
          const sm = String(body.sendMode || '');
          const waitMs = sm === 'manual' ? 120000 : ((Number(sm) === 5 ? 5 : 2) * 1000 + 8000);
          pendingVoice = { until: Date.now() + waitMs, raw: norm, fixed: '', manual: sm === 'manual' };
        }

        log('stt-ok', 'engine=', engine, 'lang=', langUsed, 'spoken=', spoken, 'text=', String(text).slice(0, 30));
        return json(res, 200, {
          text, lang: langUsed, spoken, engine, ms: Date.now() - t0,
        });
      } catch (e) {
        return json(res, 500, { error: String(e && e.message || e) });
      } finally {
        fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
      }
    }

    if (p === '/voice-tutor/correct') {
      if (req.method !== 'POST') return json(res, 405, { error: 'POST only' });
      try {
        const b = JSON.parse((await readBody(req, 65536)).toString('utf8') || '{}');
        const raw = collapseStutter(String(b.text || ''));
        if (!raw) return json(res, 200, { text: '' });
        const fixed = await correctText(raw);
        if (fixed !== raw) log('corrected', JSON.stringify(raw.slice(0, 30)), '->', JSON.stringify(fixed.slice(0, 30)));
        // 记下纠错后的草稿：手动确认后发出的 user/message 可能比 STT 晚很久，靠文本比对确认它仍是这条语音
        try {
          if (pendingVoice && Date.now() < pendingVoice.until) pendingVoice.fixed = normVoiceText(fixed);
        } catch { /* ignore */ }
        return json(res, 200, { text: fixed });
      } catch (e) {
        return json(res, 500, { error: String(e && e.message || e) });
      }
    }

    if (p === '/voice-tutor/debug') {
      try {
        const b = JSON.parse((await readBody(req, 65536)).toString('utf8') || '{}');
        log('playback-stats', 'max=', b.max, 'base=', b.base);
      } catch { /* ignore */ }
      return json(res, 200, { ok: true });
    }

    if (p === '/voice-tutor/config') {
      await configReady.catch(() => {});
      if (req.method === 'GET') return json(res, 200, publicConfig(config));
      if (req.method === 'POST') {
        try {
          const b = JSON.parse((await readBody(req, 65536)).toString('utf8') || '{}');
          if (b.whisperUpdate && b.whisperUpdate.intervalHours !== undefined) {
            const h = Number(b.whisperUpdate.intervalHours);
            if (!Number.isFinite(h) || h < 1 || h > 168) {
              return json(res, 400, { error: '检查间隔必须是 1-168 小时' });
            }
          }
          if (b.asr && !isHttpUrl(b.asr.url)) return json(res, 400, { error: '识别接口只支持 http(s)' });
          if (b.tts && !isHttpUrl(b.tts.url)) return json(res, 400, { error: '合成接口只支持 http(s)' });
          // 只覆盖本次提交的字段，别把已有的外接接口或上次检查结果清空
          const d = defaultConfig();
          const base = config || d;
          config = {
            asr: mergeEndpoint(b.asr, { ...d.asr, ...(base.asr || {}) }),
            tts: mergeEndpoint(b.tts, { ...d.tts, ...(base.tts || {}) }),
            whisperUpdate: { ...d.whisperUpdate, ...(base.whisperUpdate || {}), ...(b.whisperUpdate || {}) },
          };
          await saveConfig();
          log('config-saved', 'asr=', !!config.asr.url, 'tts=', !!config.tts.url,
            'wu=', config.whisperUpdate.enabled !== false, 'interval=', config.whisperUpdate.intervalHours);
          if (b.whisperUpdate) {
            scheduleWhisperWatch(config.whisperUpdate.lastResult ? wuIntervalMs() : 2000);
          }
          return json(res, 200, { ok: true, config: publicConfig(config) });
        } catch (e) {
          return json(res, 400, { error: String(e && e.message || e) });
        }
      }
      return json(res, 405, { error: 'GET or POST' });
    }

    if (p === '/voice-tutor/whisper-update') {
      if (req.method !== 'GET') return json(res, 405, { error: 'GET only' });
      // 只有显式要票时才签发；轮询保持纯只读，避免把刚取到的票顶掉
      const wantToken = url.searchParams.get('issueToken') === '1';
      const tkTarget = String(url.searchParams.get('target') || '');
      return json(res, 200, {
        ok: true,
        ...whisperStatus(),
        ...(wantToken ? { applyToken: issueApplyToken(tkTarget) } : {}),
      });
    }

    if (p === '/voice-tutor/whisper-update/check') {
      if (req.method !== 'POST') return json(res, 405, { error: 'POST only' });
      await runWhisperCheck('manual');
      return json(res, 200, { ok: true, ...whisperStatus() });
    }

    if (p === '/voice-tutor/whisper-update/apply') {
      if (req.method !== 'POST') return json(res, 405, { error: 'POST only' });
      try {
        const b = JSON.parse((await readBody(req, 65536)).toString('utf8') || '{}');
        const target = String(b.target || '');
        if (target !== 'fastwhisper' && target !== 'model') {
          return json(res, 400, { error: 'target 只能是 fastwhisper 或 model' });
        }
        if (b.confirm !== true || !takeApplyToken(String(b.token || ''), target)) {
          return json(res, 400, { error: '需要二次确认（重新打开面板获取 token）' });
        }
        const job = startWhisperApply(target);
        return json(res, 200, { ok: true, job });
      } catch (e) {
        return json(res, 400, { error: String(e && e.message || e) });
      }
    }

    if (p === '/voice-tutor/voices') {
      // 外接桥（音色最全）优先；没有就用内置目录
      try {
        const r = await fetch(TTS_BRIDGE.replace(/\/audio\/speech$/, '/voices'), { signal: AbortSignal.timeout(4000) });
        if (r.ok) {
          const body = await r.text();
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body) });
          return res.end(body);
        }
      } catch { /* 用内置 */ }
      return json(res, 200, { languages: ttsCatalog(), builtin: true });
    }

    if (p === '/voice-tutor/arm') {
      if (req.method !== 'POST') return json(res, 405, { error: 'POST only' });
      try {
        const body = JSON.parse((await readBody(req, 65536)).toString('utf8') || '{}');
        if (!(Number(body.v) >= 3)) {
          log('ignore-legacy-arm', 'v=', body.v, 'on=', body.on);
          return json(res, 200, { ignored: true, reason: 'legacy-client' });
        }
        const nextSession = body.on ? (String(body.sessionId || '') || null) : null;
        const sameSession = !!body.on && !!armedSession && String(nextSession) === String(armedSession);
        armedUntil = body.on ? Date.now() + 15000 : 0;
        if (body.on) {
          // 5 秒心跳只续 armedUntil。只有首次进入或切换会话才重置时间基准/去重/在途合成，
          // 否则长回复（>7 秒）会被 skip-old 误丢、去重窗也会被心跳清掉。
          if (!sameSession) {
            armedAt = Date.now();
            lastSpoken = ''; lastSpokenAt = 0;
            pending = null;
            voiceTurn = null; pendingVoice = null;
            synthGen += 1;
            try { if (synthAbort) synthAbort.abort(); } catch { /* ignore */ }
          }
          if (body.lang) armedLang = String(body.lang);
          armedSession = nextSession;
        } else {
          armedSession = null;
          armedAt = 0;
          lastSpoken = ''; lastSpokenAt = 0;
          pending = null;
          voiceTurn = null; pendingVoice = null;
          synthGen += 1;
          try { if (synthAbort) synthAbort.abort(); } catch { /* ignore */ }
        }
        log('arm', 'on=', body.on, 'session=', body.sessionId, '->', armedSession,
          'pk=', body.pk, 'recs=', body.recs, 'lang=', body.lang);
        // waiting=true：语音发起的轮次还在进行（思考 / 工具调用 / 长任务），客户端据此保持语音模式在线
        const waiting = !!(armedSession && (voiceTurnLive(armedSession) || synthBusy > 0 || pending));
        return json(res, 200, { armed: !!armedSession, session: armedSession, waiting });
      } catch (e) {
        return json(res, 400, { error: String(e && e.message || e) });
      }
    }

    if (p === '/voice-tutor/audio') {
      if (Number(url.searchParams.get('v')) < 3) { res.writeHead(204); return res.end(); }
      const since = Number(url.searchParams.get('since') || 0);
      if (!pending || pending.id <= since) {
        res.writeHead(204);
        return res.end();
      }
      const item = pending;
      pending = null;
      if (!item.buf) {
        return json(res, 200, { id: item.id, fallbackText: item.fallbackText || '', lang: item.lang || 'auto' });
      }
      return json(res, 200, { id: item.id, mime: item.mime || 'audio/mpeg', audio: item.buf.toString('base64') });
    }

    return json(res, 404, { error: 'not found' });
  };

  ctx.effect(() => web.register({ kind: 'prefix', path: '/voice-tutor', auth: 'required', handler }), 'voice-tutor: routes');

  // 启动后延迟几十秒做首次检查（不阻塞 apply / 语音主流程），之后按间隔定时检查
  configReady = loadConfig();
  configReady.then(() => scheduleWhisperWatch(40000)).catch(() => scheduleWhisperWatch(40000));
  ctx.effect(() => () => {
    if (wuTimer) clearTimeout(wuTimer);
    wuTimer = null;
  }, 'voice-tutor: whisper watcher');
}

// 识别候选语言的排序与裁剪。独立成小模块，便于单测，也避免 import 整个宿主文件。
// 规则：pin > UI 语言 > 用户勾选顺序；去重、忽略 auto、最多 4 个。
// 候选越多，短音频越容易被别的语种抢走，所以这里硬性截断。
export function orderCandidates({ pin, uiLang, enabled } = {}) {
  const seen = new Set();
  const out = [];
  const push = (c) => {
    const v = String(c || '').trim().toLowerCase();
    if (!v || v === 'auto' || seen.has(v)) return;
    seen.add(v);
    out.push(v);
  };
  if (pin && pin !== 'auto') push(pin);
  push(uiLang);
  for (const c of (enabled || [])) push(c);
  return out.slice(0, 4);
}

export default orderCandidates;

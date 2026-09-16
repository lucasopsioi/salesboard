/* ============================================================
   Salesboard — derived-core.js（派生数由代码提供，2026-09-15 里程碑 9a）
   溯源门禁只认「工具返回里出现过的数」（含 ×100/÷100、单位换算、滑窗连续和、两数之差），
   **不认任意两数之商**——占比、倍数、达成率这类比值一律被拦，模型自己除出来的数也可能算错。
   这里在每次工具返回后由代码算好常用派生数并挂回 out.派生数：
     · items / rows 数组：每个数值字段的 合计、各项占比%（有 total 就按 total，否则按各项之和）、第1比第2倍数、第1减第2
     · 财务 metrics：预算达成率% / 预测达成率% / 同比%
     · 行内 目标+实际（或预算+累计）：达成率%
   随工具返回一起进溯源池 → 模型引用正确的占比/倍数/达成率就能过门禁；算错的照样拦。
   纯函数；浏览器挂 window.DerivedCore，Node require。
   ============================================================ */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.DerivedCore = api;
})(this, function () {
  'use strict';
  const NUM_FIELDS = ['值', '累计SO', 'cumCur', '去年同期SO', 'cumPrev', '累计SI', 'siCur', '渠道库存', 'inv', '收入', 'rev', '贡献量', '中位', '近4周SO', 'last4', '全年预测_中性', '销毛额', '实际累计SO', '空间'];
  const NAME_FIELDS = ['name', 'key', '国家', '名称', '产品'];
  const PAIRS = [['实际', '目标'], ['actual', 'target'], ['累计', '预算'], ['累计SO', '目标'], ['实际累计SO', '中位']];
  const MAX_ITEMS = 20;
  const pct1 = v => Math.round(v * 1000) / 10;
  const r2 = v => Math.round(v * 100) / 100;
  function nameOf(o) { for (const k of NAME_FIELDS) if (o && o[k] != null && o[k] !== '') return String(o[k]); return null; }

  function deriveArray(arr, total) {
    const items = (arr || []).filter(o => o && typeof o === 'object' && nameOf(o)).slice(0, MAX_ITEMS);
    if (items.length < 2) return null;
    const out = {}; let any = false;
    NUM_FIELDS.forEach(f => {
      const pts = items.map(o => ({ n: nameOf(o), v: +o[f] })).filter(x => isFinite(x.v));
      if (pts.length < 2) return;
      const sum = pts.reduce((a, b) => a + b.v, 0);
      const tv = total && isFinite(+total[f]) ? +total[f] : null;
      const base = tv != null && tv > 0 ? tv : sum;
      const r = { 合计: r2(sum) };
      if (base > 0) { const shares = {}; pts.forEach(x => { shares[x.n] = pct1(x.v / base); }); r.占比_百分比 = shares; r.占比基数 = tv != null && tv > 0 ? '合计行' : '各项之和'; }
      const sorted = pts.slice().sort((a, b) => b.v - a.v);
      if (sorted.length >= 2) { r.第1减第2 = r2(sorted[0].v - sorted[1].v); if (sorted[1].v > 0) r.第1比第2倍数 = r2(sorted[0].v / sorted[1].v); }
      out[f] = r; any = true;
    });
    // 行内 目标/实际 对 → 达成率
    PAIRS.forEach(([a, t]) => {
      const ach = {};
      items.forEach(o => { const av = +o[a], tvv = +o[t]; if (isFinite(av) && isFinite(tvv) && tvv > 0) ach[nameOf(o)] = pct1(av / tvv); });
      if (Object.keys(ach).length) { out['达成率_' + a + '÷' + t + '_百分比'] = ach; any = true; }
    });
    return any ? out : null;
  }

  function derive(tool, out) {
    if (!out || typeof out !== 'object' || out.error) return null;
    const res = {}; let any = false;
    [['items', out.items, null], ['rows', out.rows, out.total || null]].forEach(([k, a, t]) => {
      if (Array.isArray(a) && a.length >= 2) { const d = deriveArray(a, t); if (d) { res[k] = d; any = true; } }
    });
    if (out.metrics && typeof out.metrics === 'object') {
      const ach = {};
      Object.keys(out.metrics).forEach(m => {
        const x = out.metrics[m]; if (!x || !isFinite(+x.actual)) return;
        if (+x.budget > 0) ach[m + '_BUDGET达成率_百分比'] = pct1(x.actual / x.budget);
        if (+x.fc > 0) ach[m + '_预测达成率_百分比'] = pct1(x.actual / x.fc);
        if (+x.prev > 0) ach[m + '_同比_百分比'] = pct1(x.actual / x.prev - 1);
      });
      if (Object.keys(ach).length) { res.财务达成率 = ach; any = true; }
    }
    if (!any) return null;
    res.说明 = '由代码算出的派生数（占比/倍数/差值/达成率），引用时直接用这里的值，不要自己再算';
    return res;
  }

  return { derive, deriveArray, NUM_FIELDS, PAIRS, nameOf };
});

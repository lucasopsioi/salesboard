'use strict';
/* ============================================================
   Salesboard — newprod-core.js（纯函数，浏览器挂 window.NewprodCore，Node 单测 require）
   周报「新品进展」的两个结构性问题（用户 2026-09-21）：
     ① 路线图里写「Alder Tab」、进销存里叫「Alder Tab 2026」→ 全等比较对不上，新品信息带不出来；
     ② 首销目标等手填值挂在随机 np.id 下，换个产品/删卡重加/切产业就没了，每周都要重填。
   本文件：
     · matchRoadmap(stockflowName, products, fob)：先用 FobConfigCore 的 SKU/内部编码/进销存关联/认证型号 层精确命中，
       再用传播名规则（相等 / 一方是另一方前缀且多出来的只是 年份·代次·后缀词 / token 子集），
       返回 { p, how, ambiguous, cands }；歧义（两张不同的卡都能对上且分不出）→ p=null 让用户手选。
     · adjKey(name)：手填值的归档键 = 归一化产品名；migrateAdj / pickAdj 负责换产品时搬家、重开回填。
     · roadmapTargets(p, launches, launchPlan)：把路线图两处（上市节奏 countryRows[].target、旧上市计划 firstTarget）
       的首销目标按国家取出来，作为手填值缺省时的回退。
   ============================================================ */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.NewprodCore = api;
})(this, function () {
  const norm = s => String(s == null ? '' : s).normalize('NFKC').trim().toLowerCase().replace(/[\s　]+/g, '').replace(/[-_/()（）]/g, '');
  const toks = s => String(s == null ? '' : s).normalize('NFKC').toLowerCase().split(/[\s\-_/()（）]+/).filter(Boolean);
  // 允许作为「多出来的尾巴」的词：年份、代次、常见后缀；其它差异视为不同产品（Air ≠ Air Pro? —— Pro 也在表里，因为路线图常省略）
  const SUFFIX_RE = /^(20\d{2}|\d{1,2}(?:\.\d)?|ii|iii|iv|pro|max|plus|se|lite|ultra|neo|mini|new|nfc|lte|5g|4g|wifi|gen\d?|inch|in|cm|mm|edition)$/i;
  function tailOk(longer, shorter) {
    // longer 以 shorter 为前缀：多出来的 token 全部是允许的尾巴；返回多出来的 token 数（0=不成立）
    if (longer.length <= shorter.length) return 0;
    for (let i = 0; i < shorter.length; i++) if (longer[i] !== shorter[i]) return 0;
    return longer.slice(shorter.length).every(t => SUFFIX_RE.test(t)) ? (longer.length - shorter.length) : 0;
  }
  function nameScore(a, b) {   // a=进销存名, b=路线图传播名；0(不匹配) / 3(相等) / 2−0.01×多出的尾巴数(前缀，尾巴越少越像) / 1(token 子集)
    const na = norm(a), nb = norm(b); if (!na || !nb) return 0;
    if (na === nb) return 3;
    const ta = toks(a), tb = toks(b);
    const ex = tailOk(ta, tb) || tailOk(tb, ta);
    if (ex) return 2 - Math.min(ex, 50) * 0.01;
    const setA = new Set(ta), setB = new Set(tb);
    const shorter = ta.length <= tb.length ? ta : tb, longerSet = ta.length <= tb.length ? setB : setA;
    if (shorter.length >= 2 && shorter.every(t => longerSet.has(t))) return 1;
    return 0;
  }
  /* products: 路线图 products[]（name/stockflowLink/internalCode/certModel/skus）；fob: FobConfigCore（可空，空则跳过型号层） */
  function matchRoadmap(stockflowName, products, fob) {
    const list = (products || []).filter(p => p && typeof p === 'object');
    if (!stockflowName || !list.length) return { p: null, how: '', ambiguous: false, cands: [] };
    // 1) stockflowLink 手动关联 / 型号层（SKU、内部编码、认证型号）——FobConfigCore 的索引
    const byLink = list.filter(p => p.stockflowLink && norm(p.stockflowLink) === norm(stockflowName));
    if (byLink.length === 1) return { p: byLink[0], how: '进销存关联', ambiguous: false, cands: byLink };
    if (fob && typeof fob.buildIndex === 'function') {
      try {
        const r = fob.lookup(fob.buildIndex(list), stockflowName, {});
        if (r && r.p && !r.ambiguous) return { p: r.p, how: r.via || '型号', ambiguous: false, cands: [r.p] };
      } catch (e) { }
    }
    // 2) 传播名规则
    const scored = list.map(p => ({ p, s: nameScore(stockflowName, p.name) })).filter(x => x.s > 0).sort((a, b) => b.s - a.s || String(b.p.name || '').length - String(a.p.name || '').length);
    if (!scored.length) return { p: null, how: '', ambiguous: false, cands: [] };
    const top = scored[0].s, tops = scored.filter(x => x.s === top);
    if (tops.length > 1 && top < 3) return { p: null, how: '', ambiguous: true, cands: tops.map(x => x.p) };
    return { p: tops[0].p, how: top === 3 ? '传播名相等' : top > 1 ? '传播名前缀（差年份/代次）' : '传播名包含（请确认）', ambiguous: false, cands: tops.map(x => x.p) };
  }

  /* ---------- 手填值按产品名归档 ---------- */
  const adjKey = name => norm(name);
  /* 换产品：把旧产品当前的 adj 存回 byName[旧键]，再取新键的存档（没有则空） */
  function migrateAdj(byName, oldName, newName, curAdj) {
    byName = byName || {};
    const ok = adjKey(oldName), nk = adjKey(newName);
    if (ok && curAdj && Object.keys(curAdj).length) byName[ok] = curAdj;
    return { byName, adj: (nk && byName[nk]) ? JSON.parse(JSON.stringify(byName[nk])) : {} };
  }
  /* 首次渲染/重开：卡上没有 adj 但归档里有 → 回填 */
  function pickAdj(byName, name, curAdj) {
    if (curAdj && Object.keys(curAdj).length) return curAdj;
    const k = adjKey(name);
    return (byName && k && byName[k]) ? JSON.parse(JSON.stringify(byName[k])) : (curAdj || {});
  }

  /* ---------- 路线图里的首销目标（按国家）----------
     launches: 上市节奏 {productId, countryRows:[{country,target,targetOn,targetOff,online,offline,presale,end}]}
     launchPlan: 旧上市计划 [{productId,country,firstTarget,onlineDate,offlineDate,presaleDate}]
     返回 { [国家]: { target, on, off } }，同国多条以后写入的为准（数组靠后） */
  const num = v => { if (v == null || v === '') return null; const n = +String(v).replace(/[,，\s]/g, ''); return isFinite(n) ? n : null; };
  const dateStr = v => { const m = String(v == null ? '' : v).match(/^(\d{4})[\/\-.](\d{1,2})(?:[\/\-.](\d{1,2}))?/); if (!m) return null; return m[1] + '-' + String(m[2]).padStart(2, '0') + '-' + String(m[3] || 1).padStart(2, '0'); };
  function roadmapTargets(p, launches, launchPlan) {
    const out = {};
    if (!p) return out;
    (launchPlan || []).filter(l => l && l.productId === p.id).forEach(l => {
      const c = String(l.country || '').trim(); if (!c) return;
      out[c] = Object.assign(out[c] || {}, { target: num(l.firstTarget), on: dateStr(l.onlineDate), off: dateStr(l.offlineDate) });
    });
    (launches || []).filter(l => l && l.productId === p.id).forEach(l => {
      (l.countryRows || []).forEach(r => {
        const c = String((r && r.country) || '').trim(); if (!c) return;
        const t = num(r.target) != null ? num(r.target) : ((num(r.targetOn) || 0) + (num(r.targetOff) || 0) || null);
        out[c] = Object.assign(out[c] || {}, { target: t, on: dateStr(r.online), off: dateStr(r.offline) });
      });
    });
    return out;
  }
  return { norm, toks, nameScore, matchRoadmap, adjKey, migrateAdj, pickAdj, roadmapTargets, SUFFIX_RE };
});

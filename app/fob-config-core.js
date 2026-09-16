/* ============================================================
   Salesboard — fob-config-core.js（Floor FOB「产品配置」列 ↔ 产品路线图联动内核，2026-09-16）
   用户要求：Floor FOB 看板在「产品型号」与「产品系列」之间加 RAM / ROM / 配置 三列，可手填；
   路线图里对上的型号自动带出 RAM、ROM、雾面屏、Inbox 键盘等；路线图没标的就显示手动填写。
   原则：
     · 路线图是产品信息的权威——**精确且唯一**对上的型号，RAM/ROM 只读展示（紫底）；
       只按前缀推测或多卡同码的（弱匹配），路线图值只是提示：手工值优先，格子仍可改。
     · 「配置」列是两种信息叠加：路线图标签（雾面屏/Inbox键盘/芯片）+ 用户自由文本，用「；」连，始终可编辑（只编辑手工部分）。
     · 手工值永不被路线图删除（只是被遮住；路线图撤了自动露出）。路线图值不落 FOB 库，每次出表现算，零同步问题。
   匹配（对抗评审后的规则）：
     · 归一化 norm：NFKC、破折号统一、去空白、大写、再去 - _ / ( )；keyNorm 保留 '-' 供前缀边界用
     · 路线图字段 internalCode/stockflowLink/certModel 可写多个码（'VNT-K24/K34'），按 / , ; 、 | 空白 切成 token
     · 精确层：sku.name > internalCode > stockflowLink > certModel > name；**配置全空的候选跳过**（进销存自动建的空卡不挡有值的卡）
     · 产品级命中后再做 SKU 细化：sku.name 的 token 与 FOB 型号 norm 相等或作其后缀（长度≥4）且恰好一个 SKU → 只取该 SKU
     · 前缀兜底：在保留 '-' 的形态上做；纯代号候选（无 '-'）要求后面紧跟 '-'；带 '-' 的候选只允许余下 1–2 个字母；
       候选自身已带字母后缀（K10DK 形态）或等于 FOB 库里另一个型号的 → 不当前缀；并列最长且属不同产品 → 放弃
   纯函数：norm / keyNorm / canonMem / buildIndex / lookup / mapModels / deriveScope / effective。
   浏览器挂 window.FobConfigCore，Node 单测 require。
   ============================================================ */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.FobConfigCore = api;
})(this, function () {
  'use strict';
  const CFG_FIELDS = ['ram', 'rom', 'text'];
  const PLACEHOLDERS = ['（未填）', '手动填写', '(未填)'];
  const DASH_RE = /[‐-―−－ー⁃]/g;
  function keyNorm(x) { if (x == null) return ''; return String(x).normalize('NFKC').replace(DASH_RE, '-').replace(/[\s　]+/g, '').toUpperCase(); }
  function norm(x) { return keyNorm(x).replace(/[-_/()]/g, ''); }
  /* 内存/存储值规整：'8' / '8g' / '8 GB' → '8GB'；'1T' → '1TB'；'1024'(GB) → '1TB'；异形值原样 */
  function canonMem(v) {
    const s = String(v == null ? '' : v).trim(); if (!s || PLACEHOLDERS.indexOf(s) >= 0) return '';
    let m = /^(\d+(?:\.\d+)?)\s*(g|gb)?$/i.exec(s);
    if (m) { const n = parseFloat(m[1]); if (n >= 1024 && n % 1024 === 0) return (n / 1024) + 'TB'; return m[1] + 'GB'; }
    m = /^(\d+(?:\.\d+)?)\s*(t|tb)$/i.exec(s); if (m) return m[1] + 'TB';
    return s;
  }
  const cleanText = (v) => { const s = String(v == null ? '' : v).trim(); return PLACEHOLDERS.indexOf(s) >= 0 ? '' : s; };
  const INBOX_LABEL = { 'Inbox键盘': 'Inbox键盘', 'Inbox皮套': 'Inbox皮套', 'Inbox手写笔': 'Inbox手写笔' };
  function skuPackaging(p, s) { if (s && Array.isArray(s.packaging)) return s.packaging.filter(Boolean); return ((p && p.packaging) || []).filter(Boolean); }
  /* 雾面屏：逐字照抄路线图自己的口径（roadmap-core exportAoa）：all → 是；none → 否；其它（bySku / 缺省）看 s.matte */
  function skuMatte(p, s) { const mode = (p && p.matteMode) || ''; if (mode === 'all') return true; if (mode === 'none') return false; return !!(s && s.matte); }
  /* 多码字段切 token：'VNT-K24/K34' → ['VNT-K24','VNT-K34']（缺前缀的短写沿用前一个 token 的前缀）；'Tovik-K10DK/CK' → ['Tovik-K10DK','Tovik-K10CK'] */
  const tokens = (v) => {
    const raw = String(v == null ? '' : v).split(/[\/,;、|\s]+/).map(t => t.trim()).filter(Boolean);
    const out = []; let pre = '';
    raw.forEach(t => {
      const i = t.lastIndexOf('-');
      if (i > 0) { pre = t.slice(0, i + 1); out.push(t); return; }
      if (pre && /^[A-Za-z0-9]+$/.test(t)) {
        const prevTail = out.length ? out[out.length - 1].slice(pre.length) : '';
        // 'K10DK/CK'：短写比前一个尾巴短 → 替换尾巴末段（K10DK → K10CK）；'W20/W30'：同长 → 直接接前缀
        const m = /^([A-Za-z]+\d+)([A-Za-z]{1,2})$/.exec(prevTail);
        if (m && /^[A-Za-z]{1,2}$/.test(t)) out.push(pre + m[1] + t); else out.push(pre + t);
        return;
      }
      out.push(t);
    });
    return out;
  };

  const LAYERS = [['sku', 'SKU名'], ['internalCode', '内部代号'], ['stockflowLink', '进销存关联'], ['certModel', '认证型号'], ['name', '传播名']];
  function buildIndex(products) {
    const exact = {}; const prefix = [];
    const add = (layerIdx, key, hit) => { if (!key) return; (exact[key] = exact[key] || []).push(Object.assign({ layer: layerIdx }, hit)); };
    (products || []).forEach((p, pi) => {
      if (!p || typeof p !== 'object') return;
      ((p.skus) || []).forEach((s, si) => { const k = norm(s && s.name); if (k) add(0, k, { p, pi, sku: s, si }); });
      const withWhole = (v) => { const t = tokens(v); const w = String(v == null ? '' : v).trim(); if (w && t.length > 1) t.push(w); return t; };   // 整字段也算一个键：'Tovik K10DK' 归一后 = TOVIKK10DK
      withWhole(p.internalCode).forEach(t => add(1, norm(t), { p, pi }));
      withWhole(p.stockflowLink).forEach(t => add(2, norm(t), { p, pi }));
      withWhole(p.certModel).forEach(t => add(3, norm(t), { p, pi }));
      add(4, norm(p.name), { p, pi });
      const pref = [].concat(withWhole(p.internalCode), withWhole(p.stockflowLink), withWhole(p.certModel));
      if (/^[A-Za-z0-9._-]+$/.test(String(p.name || '').trim())) pref.push(p.name);   // 代码样的传播名（'Tovik'）也可当前缀
      pref.forEach(c => { const k = keyNorm(c); if (k.length >= 4 && (k.indexOf('-') < 0 || !/\d[A-Z]{1,2}$/.test(k))) prefix.push({ key: k, p, pi }); });   // 纯代号（Vantor6R）本就要求后接 '-'，不做 K10DK 形态排除
    });
    return { exact, prefix, n: (products || []).length };
  }
  /* 产品级命中后细化到 SKU：sku.name 的 token 等于 FOB norm 或作其后缀（≥4）且恰好一个 SKU 命中 */
  function refineSku(p, fobNorm) {
    const hits = [];
    (p.skus || []).forEach(s => {
      const toks = tokens(s && s.name).map(norm).filter(t => t.length >= 4);
      const whole = norm(s && s.name);
      if (whole && whole.length >= 4) toks.push(whole);
      if (toks.some(t => t === fobNorm || fobNorm.endsWith(t))) hits.push(s);
    });
    return hits.length === 1 ? hits[0] : null;
  }
  const emptyScope = (d) => !d.ram && !d.rom && !d.text;
  /* 查一个 FOB 型号：返回 { p, skus, via, layer, strong, ambiguous, nHit } 或 null。opt.otherKeys：FOB 库里其它型号的 keyNorm 集合（前缀候选不得等于它们） */
  function lookup(index, display, opt) {
    opt = opt || {};
    const k = norm(display), kk = keyNorm(display); if (!k || !index) return null;
    const hits = (index.exact[k] || []).slice().sort((a, b) => a.layer - b.layer || a.pi - b.pi);
    // 精确层：按优先级取第一个「配置非空」的候选（进销存自动建的空卡不挡有值的卡）
    const cands = hits.map(h => {
      const sku = h.layer === 0 ? h.sku : refineSku(h.p, k);
      const skus = sku ? [sku] : (h.p.skus || []).slice();
      return { h, sku, skus, d: deriveScope(h.p, skus) };
    });
    const nonEmpty = cands.filter(c => !emptyScope(c.d));
    let best = nonEmpty[0] || cands[0] || null;
    if (best && emptyScope(best.d)) {   // 精确层全是空卡（进销存自动建卡）→ 先试前缀兜底，有值就用它
      const pf = prefixLookup(index, k, kk, opt);
      if (pf && !emptyScope(deriveScope(pf.p, pf.skus))) return Object.assign(pf, { via: pf.via + '（精确对上的卡未填配置）' });
    }
    if (best) {
      // 歧义只在「同层且配置非空」的候选之间判断：进销存自动建的空卡不算一张竞争的卡
      const pool = (nonEmpty.length ? nonEmpty : cands).filter(c => c.h.layer === best.h.layer);
      const distinctP = new Set(pool.map(c => c.h.pi));
      let ambiguous = distinctP.size > 1;
      if (ambiguous) {   // 多卡同码：推导结果完全一致就无害；否则弱匹配
        const sig = c => JSON.stringify(c.d);
        if (pool.every(c => sig(c) === sig(best))) ambiguous = false;
      }
      // 一一对应才算强：范围是单个 SKU，或多个 SKU 的 RAM/ROM 一致（不出现 '8GB/12GB' 联合值）
      const multi = !best.sku && (best.d.ram.indexOf('/') >= 0 || best.d.rom.indexOf('/') >= 0);
      return { p: best.h.p, skus: best.skus, via: LAYERS[best.h.layer][1] + (best.sku && best.h.layer !== 0 ? '→SKU ' + (best.sku.name || '') : ''), layer: best.h.layer, strong: !ambiguous && !multi, ambiguous, multi, nHit: distinctP.size, sku: best.sku };
    }
    return prefixLookup(index, k, kk, opt);
  }
  function prefixLookup(index, k, kk, opt) {
    if (opt.prefix === false) return null;
    const others = opt.otherKeys || null;
    const pc = index.prefix.filter(c => {
      if (others && others.has(c.key)) return false;                  // 候选就是 FOB 库里另一个型号 → 不当前缀
      if (!kk.startsWith(c.key)) return false;
      const rest = kk.slice(c.key.length);
      if (c.key.indexOf('-') < 0) return rest.charAt(0) === '-';       // 纯代号：后面必须紧跟 '-'
      return /^[A-Z]{1,2}$/.test(rest) || rest.charAt(0) === '-';      // 认证型号式：只允许 1–2 个字母后缀（PA-K10 ⊂ PA-K10DK）或再接 '-'
    });
    if (!pc.length) return null;
    const maxLen = Math.max.apply(null, pc.map(c => c.key.length));
    const top = pc.filter(c => c.key.length === maxLen);
    if (new Set(top.map(c => c.pi)).size > 1) return null;
    const p = top[0].p; const sku = refineSku(p, k);
    // 前缀推测本身是弱匹配；但若再被 SKU 名唯一细化（型号尾段 K10CK 恰好只对应一个 SKU），那就是精确对应 → strong
    return { p, skus: sku ? [sku] : (p.skus || []).slice(), via: (sku ? '前缀（' + top[0].key + '）→SKU ' + (sku.name || '') : '前缀推测（' + top[0].key + '）'), layer: 9, strong: !!sku, ambiguous: false, multi: false, nHit: 1, sku };
  }
  /* 范围内 SKU → RAM / ROM / 配置标签 */
  function deriveScope(p, skus) {
    const list = (skus || []).filter(Boolean);
    const uniq = arr => arr.filter((v, i) => v && arr.indexOf(v) === i);
    const ram = uniq(list.map(s => canonMem(s.ram))).join('/');
    const rom = uniq(list.map(s => canonMem(s.rom))).join('/');
    const parts = [];
    const matteAll = list.length && list.every(s => skuMatte(p, s));
    const matteSome = list.some(s => skuMatte(p, s));
    if (matteAll) parts.push('雾面屏'); else if (matteSome) parts.push('雾面屏(部分SKU)');
    const pk = uniq([].concat.apply([], list.map(s => skuPackaging(p, s))));
    Object.keys(INBOX_LABEL).forEach(item => { if (pk.indexOf(item) >= 0) parts.push(INBOX_LABEL[item]); });
    const chips = uniq(list.map(s => String((s && s.chip) || '').trim()));
    if (chips.length) parts.push(chips.join('/'));
    return { ram, rom, text: parts.join('、') };
  }
  /* 批量：names = { key: display | [display, alias…] } → { key: {ram,rom,text,product,sku,via,strong,ambiguous,nHit} }（未命中缺席） */
  function mapModels(products, names, opt) {
    opt = opt || {};
    const idx = buildIndex(products); const out = {};
    const allKeys = new Set(); Object.keys(names || {}).forEach(k => [].concat(names[k]).forEach(n => { const kn = keyNorm(n); if (kn) allKeys.add(kn); }));
    Object.keys(names || {}).forEach(k => {
      const cands = [].concat(names[k]).filter(Boolean);
      for (const nm of cands) {
        const others = new Set(allKeys); others.delete(keyNorm(nm));
        const hit = lookup(idx, nm, Object.assign({}, opt, { otherKeys: others }));
        if (!hit) continue;
        const d = deriveScope(hit.p, hit.skus);
        out[k] = Object.assign(d, { product: { id: hit.p.id || '', name: hit.p.name || hit.p.internalCode || '' }, sku: hit.sku ? (hit.sku.name || '') : '', via: hit.via + (nm !== cands[0] ? '（按别名「' + nm + '」）' : ''), strong: !!hit.strong, ambiguous: !!hit.ambiguous, multi: !!hit.multi, nSku: hit.skus.length, nHit: hit.nHit || 1 });
        break;
      }
    });
    return out;
  }
  /* 逐字段合并。RAM/ROM：强匹配且路线图非空 → 只读路线图值（记 shadow）；弱匹配 → 手工优先，路线图只补空（hint，可改）。
     配置：路线图标签 + 手工文本叠加（v 显示串，manual 单独给编辑框），始终可改。 */
  function effective(rec, rm) {
    const manual = { ram: canonMem(rec && rec.cfg && rec.cfg.ram), rom: canonMem(rec && rec.cfg && rec.cfg.rom), text: cleanText(rec && rec.cfg && rec.cfg.text) };
    const out = { product: rm ? rm.product : null, via: rm ? rm.via : '', strong: !!(rm && rm.strong), tip: '', manual: manual, anyRoadmap: false };
    const label = rm ? ('路线图「' + ((rm.product && rm.product.name) || '') + '」' + (rm.sku ? '（SKU ' + rm.sku + '）' : '') + '，按' + rm.via + '匹配') : '';
    ['ram', 'rom'].forEach(f => {
      const mv = manual[f], rv = rm ? canonMem(rm[f]) : '';
      if (rv && rm.strong && rv.indexOf('/') < 0) { out[f] = { v: rv, src: 'roadmap', shadow: mv && mv !== rv ? mv : '', readonly: true }; out.anyRoadmap = true; }
      else if (mv) out[f] = { v: mv, src: 'manual', shadow: '', readonly: false, hint: rv && rv !== mv ? rv : '' };
      else if (rv) { out[f] = { v: rv, src: 'hint', shadow: '', readonly: false }; out.anyRoadmap = true; }
      else out[f] = { v: '', src: '', shadow: '', readonly: false };
    });
    const rt = rm ? cleanText(rm.text) : '';
    // 叠加去重：手工文本里已经和路线图标签重复的片段不再显示（库里原文保留）
    const rtParts = rt.split(/[、；;]/).map(x => x.trim()).filter(Boolean);
    const mvParts = manual.text.split(/[、；;]/).map(x => x.trim()).filter(x => x && rtParts.indexOf(x) < 0);
    out.text = { v: [rt, mvParts.join('、')].filter(Boolean).join('；'), src: rt ? (rm.strong ? 'roadmap' : 'hint') : (manual.text ? 'manual' : ''), roadmap: rt, manual: manual.text, readonly: false, shadow: '' };
    if (rt) out.anyRoadmap = true;
    if (rm) {
      const bits = ['来自' + label + '。'];
      const locked = ['ram', 'rom'].filter(f => out[f].readonly);
      if (locked.length) bits.push(locked.map(f => f.toUpperCase()).join('/') + ' 只读，要改请到路线图看板；配置列双击可补充自己的备注。');
      else if (rm.strong) bits.push('路线图该项未填或有多个值，可在此双击手填。');
      else bits.push('这是推测（非精确对应），手工值优先，双击可改。');
      if (rm.multi) bits.push('路线图该产品有 ' + (rm.nSku || '多') + ' 个 SKU 且 RAM/ROM 不同（联合值），无法一一对应；把路线图里 SKU 名写成型号（如 ' + ((rec && rec.display) || '型号') + '）即可精确对上。');
      if (rm.ambiguous) bits.push('路线图里有 ' + rm.nHit + ' 张卡匹配且配置不同，请去路线图合并。');
      const shadows = ['ram', 'rom'].filter(f => out[f].shadow).map(f => f.toUpperCase() + ' 手工值「' + out[f].shadow + '」');
      if (shadows.length) bits.push(shadows.join('、') + ' 已被路线图值遮住。');
      const missing = ['ram', 'rom'].filter(f => !(rm && canonMem(rm[f])));
      if (missing.length && !rt) bits.push('路线图未填 ' + missing.map(f => f.toUpperCase()).join('/') + '，当前为手工值。');
      else if (missing.length) bits.push('路线图未填 ' + missing.map(f => f.toUpperCase()).join('/') + '。');
      out.tip = bits.join(' ');
    }
    return out;
  }
  return { CFG_FIELDS, PLACEHOLDERS, norm, keyNorm, canonMem, cleanText, buildIndex, lookup, deriveScope, mapModels, effective, refineSku, LAYERS };
});

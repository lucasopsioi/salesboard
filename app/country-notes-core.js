/* ============================================================
   Salesboard — country-notes-core.js
   国家看板「备注」内核（2026-09-15 用户：每两周和国家开例会，国家反馈先记在表后面的备注里，
   要本地存档、带最近编辑时间、随筛选显示、能隐藏、能一起导出、AI 也要能读到）。

   存储：localStorage['sb.cb.notes'] = { "看板维度|块名|拆分维度|行key": { text, ts } }
     · 键与「隐藏行/行顺序」同一套（scope|v|dim|rowKey），拆分维度不同各存各的：
       上面按产品拆就显示产品的备注，按型号拆就显示型号的备注——「筛选了什么，下面就显示哪个的备注」
     · 合计行的备注用 rowKey = '__total__'，当作这个国家的整体备注
     · ts 只在文字真的变了才更新；清空即删
   纯函数，浏览器挂 window.CountryNotes，Node 单测 require。
   ============================================================ */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.CountryNotes = api;
})(this, function () {
  'use strict';
  const LS_KEY = 'sb.cb.notes';
  const SHOW_KEY = 'sb.cb.notes.show';
  const TOTAL_KEY = '__total__';
  const SEP = '|';

  function noteKey(scope, v, dim, rowKey) { return [scope, v, dim, rowKey].map(x => String(x == null ? '' : x)).join(SEP); }
  function parseKey(k) { const p = String(k || '').split(SEP); return { scope: p[0] || '', v: p[1] || '', dim: p[2] || '', rowKey: p.slice(3).join(SEP) }; }

  function loadAll(store) {
    try { const s = store && store.getItem ? store.getItem(LS_KEY) : null; const o = s ? JSON.parse(s) : {}; return (o && typeof o === 'object' && !Array.isArray(o)) ? o : {}; } catch (e) { return {}; }
  }
  function saveAll(store, all) { try { store.setItem(LS_KEY, JSON.stringify(all || {})); return true; } catch (e) { return false; } }

  function get(all, key) { const n = all && all[key]; return (n && typeof n === 'object' && typeof n.text === 'string') ? n : null; }

  /* 写入：尾部空白去掉；全空 → 删；文字没变 → 不动时间戳。返回 {changed, note} */
  function set(all, key, text, now) {
    const t = String(text == null ? '' : text).replace(/\s+$/, '');
    const prev = get(all, key);
    if (!t.trim()) { if (prev) { delete all[key]; return { changed: true, note: null }; } return { changed: false, note: null }; }
    if (prev && prev.text === t) return { changed: false, note: prev };
    const d = now instanceof Date ? now : (now ? new Date(now) : new Date());
    const note = { text: t, ts: d.toISOString() };
    all[key] = note;
    return { changed: true, note };
  }

  /* 时间戳显示：默认「MM-DD HH:mm」（格子小），full=true 给「YYYY-MM-DD HH:mm」（导出用） */
  function stamp(ts, opts) {
    const d = ts ? new Date(ts) : null; if (!d || isNaN(d.getTime())) return '';
    const p = n => String(n).padStart(2, '0');
    return ((opts && opts.full) ? (d.getFullYear() + '-') : '') + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  /* 某个块（国家×拆分维度）下所有备注 */
  function forBlock(all, scope, v, dim) {
    const pre = noteKey(scope, v, dim, '');
    return Object.keys(all || {}).filter(k => k.indexOf(pre) === 0).map(k => Object.assign({ rowKey: parseKey(k).rowKey }, all[k])).filter(n => n.text);
  }
  /* 只取当前可见行 + 合计：rowKeys 之外的备注不显示（随筛选/隐藏行走） */
  function forRows(all, scope, v, dim, rowKeys) {
    const m = {};
    (rowKeys || []).concat([TOTAL_KEY]).forEach(rk => { const n = get(all, noteKey(scope, v, dim, rk)); if (n) m[rk] = n; });
    return m;
  }

  /* 全量清单（给 AI / 导出）：filter = { scope, v(国家，模糊), rowKey(产品/型号，模糊), dim } */
  function listAll(all, filter) {
    const f = filter || {};
    const like = (s, q) => !q || String(s || '').toLowerCase().indexOf(String(q).toLowerCase()) >= 0;
    return Object.keys(all || {}).map(k => Object.assign(parseKey(k), all[k]))
      .filter(n => n.text && (!f.scope || n.scope === f.scope) && like(n.v, f.v) && (!f.dim || n.dim === f.dim) && (f.rowKey ? (n.rowKey === TOTAL_KEY ? false : like(n.rowKey, f.rowKey)) : true))
      .sort((a, b) => (a.v !== b.v) ? String(a.v).localeCompare(String(b.v), 'zh') : (a.rowKey === TOTAL_KEY ? -1 : b.rowKey === TOTAL_KEY ? 1 : String(b.ts || '').localeCompare(String(a.ts || ''))));
  }

  /* 给 AI 看的文本：按国家分组，每条带最近编辑时间；cap 字符数 */
  function summarize(all, filter, opts) {
    const list = listAll(all, filter);
    if (!list.length) return '';
    const cap = (opts && opts.cap) || 6000;
    const DIM = (opts && opts.dimLabel) || {};
    const byV = {}; list.forEach(n => { (byV[n.v] = byV[n.v] || []).push(n); });
    const lines = [];
    Object.keys(byV).forEach(v => {
      lines.push('【' + v + '】');
      byV[v].forEach(n => {
        const who = n.rowKey === TOTAL_KEY ? '国家整体' : ((DIM[n.dim] || n.dim) + ' ' + n.rowKey);
        lines.push('- ' + who + '：' + n.text.replace(/\s*\n\s*/g, ' / ') + '（备注于 ' + stamp(n.ts, { full: true }) + '）');
      });
    });
    let s = lines.join('\n');
    if (s.length > cap) s = s.slice(0, cap) + '\n…（备注较多，已截断；用 countryNotes 工具按国家/产品筛）';
    return s;
  }

  return { LS_KEY, SHOW_KEY, TOTAL_KEY, noteKey, parseKey, loadAll, saveAll, get, set, stamp, forBlock, forRows, listAll, summarize };
});

'use strict';
/* ============================================================
   eval/real-caliber-core.js —— 口径独立重算（2026-09-15 里程碑 9b）
   不信任 report 的聚合代码：直接从引擎的列式 store（去重后的原始行）按用户定的口径重算
     · 累计SO/SI = 今年（全局最新日所在年）所有行之和 —— 年初至今
     · 去年同期 = 去年、且「月日 ≤ 最新日的月日」的行之和 —— 同一日历日截止
     · 同比 = 累计/同期 − 1（同期为 0 → null）
     · 渠道库存 = 最新日那一期所有行的 inv 之和 —— 快照，不跨期相加
     · 近4周SO（平板口径）= 以最新日所在 ISO 周收尾的 4 个整周（周一..周日）内的 SO 之和；DOS = 库存 × 28 ÷ 近4周SO
     · 小计行剔除（分组维度取值是「小计/合计/Total」一类）
   ISO 周、窗口、年月日全部自己算，不 require engine 的同名函数。音频类（延迟报量）只核累计/同期/库存，不核 DOS。
   ============================================================ */
function ymdToDate(y) { return new Date(Date.UTC(Math.floor(y / 10000), Math.floor(y / 100) % 100 - 1, y % 100)); }
function dateToYmd(d) { return d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate(); }
function mondayOf(y) { const d = ymdToDate(y); const wd = (d.getUTCDay() + 6) % 7; d.setUTCDate(d.getUTCDate() - wd); return d; }
/* 以 ymd 所在 ISO 周收尾的 4 整周：周一(3 周前) .. 周日(本周) */
function fourWeekWindow(y) { const mon = mondayOf(y); const start = new Date(mon); start.setUTCDate(start.getUTCDate() - 21); const end = new Date(mon); end.setUTCDate(end.getUTCDate() + 6); return { start: dateToYmd(start), end: dateToYmd(end) }; }
const SUBTOTAL_RE = /^(小计|合计|总计|汇总|total|subtotal|sum|all)$/i;

/* 重算某分组维度下某个取值的口径数。store: 引擎列式仓；dim: 分组维度；name: 取值；audioCodes: 该维度上属于音频的 code 集合（可空） */
function recompute(store, dim, name, opt) {
  opt = opt || {};
  const s = store; if (!s || !s.dimCode || !s.dimCode[dim]) return null;
  const codes = s.dimCode[dim], dict = s.dimDict[dim];
  const code = dict.indexOf(name); if (code < 0) return null;
  const maxYmd = opt.maxYmd || s.maxYmd; if (!maxYmd) return null;
  const actY = Math.floor(maxYmd / 10000), prevY = actY - 1, maxMd = maxYmd % 10000;
  const win = fourWeekWindow(maxYmd);
  const r = { cumCur: 0, cumPrev: 0, siCur: 0, siPrev: 0, inv: 0, last4: 0, rows: 0 };
  const subDims = Object.keys(s.dimCode).filter(d => d !== dim && s.dimDict[d]);
  for (let i = 0; i < s.n; i++) {
    if (codes[i] !== code) continue;
    r.rows++;
    const y = s.ymd[i], ay = Math.floor(y / 10000), md = y % 10000;
    const so = s.sellOut[i] || 0, si = s.sellIn[i] || 0;
    if (ay === actY) { r.cumCur += so; r.siCur += si; }
    if (ay === prevY && md <= maxMd) { r.cumPrev += so; r.siPrev += si; }
    if (y >= win.start && y <= win.end) r.last4 += so;
    if (y === maxYmd) r.inv += s.inv[i] || 0;
  }
  r.yoy = r.cumPrev > 0 ? r.cumCur / r.cumPrev - 1 : null;
  r.dos = r.last4 > 0 ? Math.round(r.inv / (r.last4 / 28)) : 0;
  r.window = win; r.maxYmd = maxYmd; r.curYear = actY;
  return r;
}
/* 分组维度的全部非小计取值（按 store 出现顺序） */
function groupValues(store, dim) { return ((store.dimDict && store.dimDict[dim]) || []).filter(v => v !== '' && !SUBTOTAL_RE.test(String(v).trim())); }
module.exports = { recompute, fourWeekWindow, mondayOf, groupValues, SUBTOTAL_RE };

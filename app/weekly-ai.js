'use strict';
/* ============================================================
   Salesboard — weekly-ai.js（纯函数：事实清单 / 提示词 / 编数校验；chat 由调用方注入）
   2026-09-21 重做（用户：「AI 取不到数、累计SO同比/SI同比都写不出来、智利国庆下滑这种话写不出来、什么都生成不了」）：
     · 事实不再只来自料架上那几枚芯片——factsFromReport 直接把 report() 的 total/rows 全部展开：
       累计SO/去年同期/同比、累计SI/同期/同比、近N周序列与 WoW 对比周、库存/DOS/全流程、
       涨跌幅最大、连续N周、DOS 超阈值、Top 明细行；去年同期无数据时明说「无法同比」而不是静默删掉；
     · contextFacts 把「原因候选」喂进去：拉美节假日/促销节点（latam-holidays-core）、用户在本段填的「本周背景」、
       国家看板里的备注（CountryNotes）——因果与预计只允许引用这三处，措辞按用户习惯「主要原因为…，预计…」；
     · 提示词从「一两句 120 字」改成「3~6 句、必须覆盖 累计SO与同比 / 累计SI与同比 / WoW / 库存与DOS 四类」；
     · verifyNumbers：标签里的阈值、周号、年份、格式差异（23.0 vs 23、千分位）不再误判为编数。
   ============================================================ */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.WeeklyAI = api;
})(this, function () {
  const STYLE_KEY = 'sb.weekly.style';
  const store = () => (typeof localStorage !== 'undefined' ? localStorage : null);
  function styleGet() { try { const s = store(); return s ? (s.getItem(STYLE_KEY) || '') : ''; } catch (e) { return ''; } }
  function styleSet(t) { try { const s = store(); if (s) s.setItem(STYLE_KEY, String(t || '')); } catch (e) { } }

  const isNum = v => v != null && isFinite(v);
  const fmtInt = v => isNum(v) ? Math.round(v).toLocaleString('en-US') : null;
  const fmtPct = (v, signed) => { if (!isNum(v)) return null; const p = v * 100; const a = Math.abs(p); const s = a >= 10 ? p.toFixed(0) : a >= 1 ? p.toFixed(1) : p.toFixed(2); return (signed && p > 0 ? '+' : '') + s.replace(/\.0+$/, '') + '%'; };

  /* ---------- 旧路：料架芯片 → 事实（保留，给没有 report 的章节兜底） ---------- */
  function factsFrom(palette, ctx, WC) {
    const out = [];
    (palette || []).forEach(p => {
      const cfg = p && p.cfg; if (!cfg) return;
      let label, value;
      try { label = (WC.chipLabel ? WC.chipLabel(cfg) : cfg.id); value = WC.resolveChip(cfg, ctx); } catch (e) { return; }
      const v = String(value == null ? '' : value).trim();
      if (!v || v === '—' || v === '-' || v === '无') return;
      out.push({ label: String(label), value: v });
    });
    const seen = new Set();
    return out.filter(f => { const k = f.label + '|' + f.value; if (seen.has(k)) return false; seen.add(k); return true; });
  }

  /* ---------- 新路：report() 的 scope → 完整事实 ----------
     sc = { total, rows, weekLabels?, asOf?, flowDate?, invAsOf?, curYear?, prevYear? }（auChipCtx 的 scope 已带）
     opts = { scopeLabel, week, rowLabel:'产品'|'系列'|'国家组', topN, dimUnits } */
  function factsFromReport(sc, opts) {
    opts = opts || {};
    const out = []; const add = (label, value, group) => { if (value == null || value === '' || value === '—') return; out.push({ label, value: String(value), group: group || '' }); };
    if (!sc || !sc.total) return out;
    const T = sc.total || {}, rows = (sc.rows || []).filter(r => r && r.key !== '合计');
    const wl = sc.weekLabels || [];
    const cy = sc.curYear || '', py = sc.prevYear || '';
    const yLab = y => (y ? (String(y).slice(2) + '年') : '');
    if (opts.week) add('当前周号', opts.week, 'meta');
    if (sc.asOf) add('数据截至', sc.asOf, 'meta');
    // 累计与同比
    add(yLab(cy) + '累计SO', fmtInt(T.cumCur), 'ytd');
    if (isNum(T.cumPrev) && T.cumPrev > 0) { add(yLab(py) + '同期SO', fmtInt(T.cumPrev), 'ytd'); add('累计SO同比', fmtPct(T.yoy, true), 'ytd'); }
    else add('累计SO同比', '去年同期无数据，无法同比', 'ytd');
    add(yLab(cy) + '累计SI', fmtInt(T.siCur), 'ytd');
    if (isNum(T.siPrev) && T.siPrev > 0) { add(yLab(py) + '同期SI', fmtInt(T.siPrev), 'ytd'); add('累计SI同比', fmtPct(T.siYoy, true), 'ytd'); }
    else if (isNum(T.siCur) && T.siCur > 0) add('累计SI同比', '去年同期无数据，无法同比', 'ytd');
    // 周序列 + WoW
    const wk = (T.weekly || []).slice();
    if (wk.length && wl.length === wk.length) {
      add('近' + wk.length + '周SO', wl.map((w, i) => w + ' ' + (fmtInt(wk[i]) || '0')).join('，'), 'trend');
      const ww = T.wowWeeks;
      if (isNum(T.wow)) add('WoW环比' + (ww && ww.length === 2 ? '（W' + ww[0] + '→W' + ww[1] + '）' : ''), fmtPct(T.wow, true), 'trend');
      // 国家/范围整体的连续趋势（剔除末尾 0 周，音频延迟报量）
      let s = wk.slice(); if (T.hasAu) { while (s.length && !(+s[s.length - 1] > 0)) s.pop(); }
      let up = 0, down = 0; for (let i = s.length - 1; i >= 1; i--) { if (s[i] > s[i - 1]) { if (down) break; up++; } else if (s[i] < s[i - 1]) { if (up) break; down++; } else break; }
      if (up >= 2) add('整体连续上涨', up + '周', 'trend'); if (down >= 2) add('整体连续下滑', down + '周', 'trend');
      const last = s.length ? s[s.length - 1] : null, mx = s.length ? Math.max.apply(null, s) : null;
      if (isNum(last) && isNum(mx) && mx > 0 && last < mx * 0.7) add('最新周SO较近' + s.length + '周高点', fmtPct(last / mx - 1, true), 'trend');
    }
    // 库存 / DOS
    add('渠道库存', fmtInt(T.inv), 'inv'); if (isNum(T.dos)) add('渠道DOS', T.dos + '天', 'inv');
    if (isNum(T.dcfdc)) add('国家仓+FDC库存', fmtInt(T.dcfdc), 'inv');
    if (isNum(T.flowInv)) add('全流程库存', fmtInt(T.flowInv), 'inv'); if (isNum(T.flowDos)) add('全流程DOS', T.flowDos + '天', 'inv');
    if (sc.invAsOf && sc.asOf && sc.invAsOf !== sc.asOf) add('库存快照日', sc.invAsOf, 'inv');
    // 明细行
    const rl = opts.rowLabel || '明细';
    const nm = r => String(r.key || '');
    const byCum = rows.slice().sort((a, b) => (b.cumCur || 0) - (a.cumCur || 0));
    const topN = Math.max(1, opts.topN || 6);
    byCum.slice(0, topN).forEach((r, i) => {
      const bits = ['累计SO ' + (fmtInt(r.cumCur) || 0)];
      if (isNum(r.cumPrev) && r.cumPrev > 0) bits.push('同比' + fmtPct(r.yoy, true));
      if (isNum(r.wow)) bits.push('WoW' + fmtPct(r.wow, true));
      if (isNum(r.dos)) bits.push('DOS ' + r.dos + '天');
      if (isNum(r.flowDos)) bits.push('全流程DOS ' + r.flowDos + '天');
      add(rl + ' Top' + (i + 1) + '：' + nm(r), bits.join('，'), 'rows');
    });
    const withWow = rows.filter(r => isNum(r.wow) && (r.last4 || 0) > 0);
    if (withWow.length >= 2) {
      const up = withWow.slice().sort((a, b) => b.wow - a.wow)[0], dn = withWow.slice().sort((a, b) => a.wow - b.wow)[0];
      if (up && up.wow > 0) add('WoW涨幅最大' + rl, nm(up) + '（' + fmtPct(up.wow, true) + '）', 'rows');
      if (dn && dn.wow < 0) add('WoW跌幅最大' + rl, nm(dn) + '（' + fmtPct(dn.wow, true) + '）', 'rows');
    }
    const streak = (r, dir, n) => { let s = (r.weekly || []).slice(); if (r.hasAu) { while (s.length && !(+s[s.length - 1] > 0)) s.pop(); } if (s.length < n + 1) return false; for (let i = s.length - 1; i > s.length - 1 - n; i--) { if (dir === 'up' ? !(s[i] > s[i - 1]) : !(s[i] < s[i - 1])) return false; } return true; };
    const su = rows.filter(r => streak(r, 'up', 4)).map(nm), sd = rows.filter(r => streak(r, 'down', 4)).map(nm);
    if (su.length) add('连续4周上涨' + rl, su.slice(0, 5).join('、'), 'rows'); if (sd.length) add('连续4周下滑' + rl, sd.slice(0, 5).join('、'), 'rows');
    [120, 150].forEach(x => { const hit = rows.filter(r => isNum(r.dos) && r.dos > x).map(r => nm(r) + '(' + r.dos + '天)'); if (hit.length) add('渠道DOS超' + x + '天' + rl, hit.slice(0, 6).join('、'), 'rows'); });
    const fh = rows.filter(r => isNum(r.flowDos) && r.flowDos > 200).map(r => nm(r) + '(' + r.flowDos + '天)'); if (fh.length) add('全流程DOS超200天' + rl, fh.slice(0, 6).join('、'), 'rows');
    return out;
  }

  /* ---------- 原因候选：节假日/促销 + 用户本周背景 + 国家看板备注 ----------
     opts = { country, from, to (YYYY-MM-DD 或 yyyymmdd), userNote, countryNotes(字符串), H(节假日模块) } */
  function contextFacts(opts) {
    opts = opts || {};
    const out = { holidays: [], userNote: String(opts.userNote || '').trim(), countryNotes: String(opts.countryNotes || '').trim() };
    const H = opts.H;
    if (H && opts.country && opts.from && opts.to) {
      try { out.holidays = H.factLines(opts.country, opts.from, opts.to) || []; } catch (e) { out.holidays = []; }
    }
    return out;
  }

  /* ---------- 编数校验 ---------- */
  function numsIn(text) {
    const s = String(text == null ? '' : text);
    const out = [];
    (s.match(/-?\d[\d,]*(?:\.\d+)?/g) || []).forEach(m => {
      let n = m.replace(/,/g, '').replace(/^-/, '');
      if (/\./.test(n)) n = n.replace(/\.?0+$/, '');   // 23.0 → 23、12.50 → 12.5
      if (n) out.push(n);
    });
    return out;
  }
  const canonNum = n => { let s = String(n).replace(/,/g, '').replace(/^[+-]/, ''); if (/\./.test(s)) s = s.replace(/\.?0+$/, ''); return s; };
  /* 答案里的数字必须出自事实清单（标签+值都算），或属于白名单：≤60 的整数（周数/天数/名次）、年份、W 周号、阈值。 */
  function verifyNumbers(text, facts, ctx) {
    const pool = new Set();
    (facts || []).forEach(f => { numsIn(f.value).forEach(n => pool.add(canonNum(n))); numsIn(f.label).forEach(n => pool.add(canonNum(n))); });
    ((ctx && ctx.holidays) || []).forEach(h => numsIn(h).forEach(n => pool.add(canonNum(n))));
    if (ctx && ctx.userNote) numsIn(ctx.userNote).forEach(n => pool.add(canonNum(n)));
    if (ctx && ctx.countryNotes) numsIn(ctx.countryNotes).forEach(n => pool.add(canonNum(n)));
    const unknown = [];
    const s = String(text == null ? '' : text);
    // 先把 W38 / 2026年 / 9/18 这类模板数从文本里挖掉，再抽数
    const scrub = s.replace(/W\d{1,2}/g, ' ').replace(/20\d{2}\s*年/g, ' ').replace(/\b\d{1,2}\/\d{1,2}\b/g, ' ');
    numsIn(scrub).forEach(n => {
      const c = canonNum(n);
      if (pool.has(c)) return;
      const f = parseFloat(c);
      if (Number.isInteger(f) && f <= 60) return;
      if (unknown.indexOf(n) < 0) unknown.push(n);
    });
    return { ok: unknown.length === 0, unknown };
  }

  /* ---------- 提示词 ---------- */
  const SYS = [
    '你是Acme拉美大区 销售团队 周报的撰稿人，为「销售分析」写一段给领导看的判断。',
    '铁律：',
    '1 数字只能使用【本周事实】里给出的数，一个字都不能改；严禁自己计算、换算、四舍五入、外推或补充任何清单之外的数字（清单里是 +23% 就写 +23%，是 1,153 就写 1,153）。',
    '2 因果与预测只能引用【原因候选】里给出的内容（节假日/促销节点、用户填写的本周背景、国家看板备注）；候选里没有的原因一律不写。写法照用户习惯：「主要原因为…，预计…」。',
    '3 必须覆盖四类：累计SO与同比、累计SI与同比、最新周 WoW 环比（写清比的是哪两周）、库存与 DOS（含全流程/国家仓，若有）；清单里写「去年同期无数据，无法同比」就照实说明。',
    '4 有明细行时，点名 1~3 个值得关注的产品/国家组（涨跌幅最大、连续下滑、DOS 超阈值），带上它们的数。',
    '5 【文风样例】只用来模仿语气、句式和用词习惯，绝不能引用样例里的任何数字或结论（那是往期的）。',
    '6 直接给成稿，不要任何前缀（不写"以下是"、"根据数据"、"总结："），不解释过程，不用 Markdown 符号。',
    '7 中文，3~6 句，160~320 字；分号连接同类要点；第一句以「{范围}：截止{周号}，」开头。',
  ].join('\n');

  function buildMessages(opts) {
    opts = opts || {};
    const facts = opts.facts || [];
    const style = String(opts.style || '').trim();
    const scope = String(opts.scopeLabel || '本章节');
    const week = String(opts.week || (facts.find(f => f.label === '当前周号') || {}).value || '本周');
    const groups = { meta: '基础', ytd: '累计与同比', trend: '周走势', inv: '库存与DOS', rows: '明细' };
    const byG = {}; facts.forEach(f => { const g = f.group || 'other'; (byG[g] = byG[g] || []).push(f); });
    const factLines = Object.keys(byG).map(g => (groups[g] ? '〔' + groups[g] + '〕\n' : '') + byG[g].map(f => '· ' + f.label + '：' + f.value).join('\n')).join('\n') || '（无可用数据）';
    const cx = opts.context || {};
    const cand = [];
    if (cx.holidays && cx.holidays.length) cand.push('节假日/促销节点（本周范围内）：\n' + cx.holidays.map(h => '· ' + h).join('\n'));
    if (cx.userNote) cand.push('用户填写的本周背景：\n' + cx.userNote);
    if (cx.countryNotes) cand.push('国家看板备注：\n' + cx.countryNotes);
    const parts = [];
    parts.push('【本章节范围】' + scope + '　【周号】' + week);
    parts.push('【本周事实】（唯一可用的数字来源）\n' + factLines);
    parts.push('【原因候选】（因果与预测只能引用这里）\n' + (cand.length ? cand.join('\n\n') : '（无：本段不要写任何原因或预测，只陈述数据变化）'));
    if (style) {
      parts.push('【文风样例】（只学写法，不要搬里面的数字）\n' + style.slice(0, 4000));
      parts.push('请按上面样例的语气和句式，为【本章节范围】写销售分析。');
    } else {
      parts.push('请为【本章节范围】写销售分析（客观、简洁、像给领导的周报）。');
    }
    return [{ role: 'system', content: SYS.replace('{范围}', scope).replace('{周号}', week) }, { role: 'user', content: parts.join('\n\n') }];
  }

  /* 生成。chat 由调用方注入：async ({system, messages, maxTokens}) => {content} | {error}
     返回 {text, facts, verify, error} */
  async function generate(opts) {
    opts = opts || {};
    const facts = opts.facts || [];
    if (!facts.length) return { error: '当前章节没有可用数据' + (opts.missing && opts.missing.length ? '（缺：' + opts.missing.join('、') + '）' : '') + '，先确认周报数据已加载' };
    const msgs = buildMessages(opts);
    let r;
    try {
      r = await opts.chat({ system: msgs[0].content, messages: [msgs[1]], maxTokens: opts.maxTokens || 1200 });
    } catch (e) { return { error: String((e && e.message) || e) }; }
    if (!r || r.error) return { error: (r && r.error) || '模型没有返回内容' };
    let text = String(r.content == null ? '' : r.content).trim();
    text = text.replace(/^```[a-z]*\s*/i, '').replace(/```$/, '').trim();
    text = text.replace(/^(以下是|根据(以上|上述)?数据[，,：:]?|总结[：:])\s*/i, '').replace(/\*\*/g, '').trim();
    if (!text) return { error: '模型返回为空（可换个模型或稍后重试）' };
    return { text, facts, verify: verifyNumbers(text, facts, opts.context) };
  }

  return { STYLE_KEY, styleGet, styleSet, factsFrom, factsFromReport, contextFacts, numsIn, verifyNumbers, buildMessages, generate, SYS };
});

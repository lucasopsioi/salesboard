'use strict';
/* ============================================================
   Salesboard — views/audio-view.js  产业周报看板（音频 / 平板可切换）
   本文件：M1 遗留问题 · M2 经营进展 · M3 悬赏奖 SI · M5 产品维度 · M6 新品进展
   （M4 周度销售在 views/audio-ind.js，导出在 audio-export.js）
   自包含移植(port)：经营两表 / 国家块的渲染逻辑在本文件各自复制一份，
   **不改动 finance-view / industry-view / country-view 的任何行为**；
   只读复用引擎 API(api.report/financeProductBoard/financeRepBoard/query/options)与
   common.js 纯 helper($/numCell/dosCell/pctCell/seriesRank/makeMultiSelect/renderWeekRange/drawTablePNG 等)。
   持久化：用户数据 sb.audio.v1(自动进存档) + 界面状态 sb.audio.state.v1。
   ============================================================ */

const AU_KEY = 'sb.audio.v1', AU_STATE_KEY = 'sb.audio.state.v1', AU_HIDE_LS = 'sb.audio.cb.hidden', AU_ZOOM_LS = 'sb.audio.cbZoom';
const AU_ISSUE_TYPES = ['要货', '定价', '配件', '认证', '促销', '其他'];
const AU_ISSUE_STATUS = ['进行中', '待跟进', '有风险', '已闭环'];
/* R1 产业切换(音频/平板):看板不再写死音频。
   exact = 优先精确命中的维度值(平板);re = 兜底的包含式匹配(音频没有统一写法,只能按"含音频")。
   同一套规则同时用于 财务 LV1 与进销存的 line/family 维度值探测。 */
const AU_INDS = [
  { key: 'audio', label: '音频', exact: null, re: /音频/, board: '音频产业经营进展' },
  { key: 'tablet', label: '平板', exact: '平板', re: /平板/, board: '平板产业经营进展' },
];
const auW = {
  data: null, shell: false, industry: 'audio',
  // 默认 MUSD:用户嫌 USD 全额数字太长(2026-08-21)。
  // ⚠ 教训:上一版把注释写在行中,把后面 7 个字段全吞进注释,auW.finLv1 变 undefined,
  //   经营模块整段消失且被 auTrack 静默——注释永远独占一行。
  finToM: 0, finUnit: 'MUSD', finDp: 1, finLv1: {}, finDims: null, finLv3Opts: {}, finLv3Sel: [], finRepSel: [], finPb: null, finRb: null,
  cb: { dim: 'product', weeks: 9, fromW: null, toW: null }, cbLast: [], cbZoom: 1, token: 0,
  // 周号锚点:产业全量数据「最后有 SO 的周」(不受 M4 临时筛选影响);boot 时算,切产业清
  weekAnchor: null,
  // M2 系列/国家组表各自的周范围(独立于 M5 的 cb;用户 2026-08-24:这俩表没法选周数)
  dimWk: { family: { weeks: 9, fromW: null, toW: null }, cluster: { weeks: 9, fromW: null, toW: null } },
  indDim: {}, prodOpts: [], modelOpts: [], ctryOpts: [],
  _inflight: {},   // 模块 → 当前在途的渲染 Promise(导出前要等它,见 auEnsureWeeklyData)
};

/* ---------- 导出缓存的生命周期 ----------
   一键导出不重新取数,只读各模块渲染时留下的缓存(finPb/_bountyExport/cbLast)。
   所以缓存必须严格等于「本次渲染的结果」——**进渲染就先清空**,而不是只在成功时覆盖。
   否则任何早退分支都会把上一轮的数据留给导出:实测切到平板、财务里没有平板 LV1 时
   renderAuFin 早退,auW.finPb 还是音频那份,导出的「平板产业经营进展」里印的是音频数字。
   四个异步模块的渲染 Promise 也登记下来,导出前统一等一等,免得刚进看板就点导出出半份。 */
function auTrack(key, p) {
  // 绝不静默吞异常——2026-08-21 经营模块整段消失却无声,就是这里 catch(()=>{}) 干的
  const q = Promise.resolve(p).catch(e => {
    try { toast('周报模块「' + key + '」渲染失败:' + (e && e.message || e), 'err'); } catch (_) { }
    try { api.log && api.log('weekly.' + key + ' ' + (e && e.stack || e)); } catch (_) { }
  });
  auW._inflight[key] = q;
  q.then(() => { if (auW._inflight[key] === q) auW._inflight[key] = null; });
  return p;
}
/* 等所有在途渲染落地,返回仍然没有数据的模块名(供导出侧如实告知用户,不阻断导出) */
async function auEnsureWeeklyData() {
  for (let i = 0; i < 3; i++) {              // 连点筛选时会连开几轮,最多等三轮
    const ps = Object.keys(auW._inflight).map(k => auW._inflight[k]).filter(Boolean);
    if (!ps.length) break;
    await Promise.all(ps);
  }
  const missing = [];
  const D = auLoad();
  if (!auW.finPb) missing.push('全年达成进度');
  if (!auW.famRep) missing.push('系列销售表');
  if (!auW.repRep) missing.push('国家组销售表');
  if (!(auW.cbLast || []).length) missing.push('国家块');
  if (D.showBounty && D.showBounty[auW.industry] && !auW._bountyExport) missing.push('悬赏奖');   // showBounty 已按产业记忆：只有本产业勾了才算缺（原来判对象真值 → 平板恒误报）
  // 用户故意不导出的模块不算缺（2026-09-21）
  const gate = { '全年达成进度': 'fin', '系列销售表': 'family', '国家组销售表': 'rep', '国家块': 'country', '悬赏奖': 'bounty' };
  return missing.filter(m => !gate[m] || auModOn(gate[m]));
}
if (typeof window !== 'undefined') window.auEnsureWeeklyData = auEnsureWeeklyData;

/* ---------- 持久化 ---------- */
function auDefaultData() {
  return {
    issues: [],
    bounty: {
      rows: ['墨西哥', '巴西', '秘鲁', '智利', '哥伦比亚', '阿根廷', '拉美其他'].map(c => ({ country: c, space: null, share: null, target: null })),
      // R3 多级筛选:line/family/series 与原有 product/model 一起「与」关系传进 query
      // (prodSel===null = 用户没手选过 → 音频产业下走默认产品集 Willow 2/Willow 3/Willow 4)
      lineSel: [], familySel: [], seriesSel: [], prodSel: null, modelSel: [], from: '2026-01-01', to: '',
    },
    countries: ['墨西哥', '哥伦比亚', '智利', '秘鲁', '巴西', '阿根廷'],
    title: { text: '', size: 15, bold: false },
    // 收件人/抄送/主题：随存档走，下次开软件还在（用户从 Outlook 复制上一封的收件人粘进来）
    mail: { to: '', cc: '', subject: '' },
    outDir: '',   // 周报输出文件夹:设了就直接落盘(文件名自带周号),不再每次弹保存框

    /* 周报 v3（用户 W34 邮件版式）：问候两行 + 大表标题，{week}/{产业} 导出时自动替换 */
    greet: {
      l1: '各位领导同事好，请查收{week}拉美{产业}销售团队周报',
      l2: '周报涉及产业经营信息，此邮件禁止转发/截屏，请注意信息安全。',
      titleTpl: '拉美{产业}销售团队周报-{week}',
    },
    nar: { country: {}, np: {} },   // 各章节叙述文档（芯片嵌在文字里）
    showBounty: { audio: true, tablet: false },   // 悬赏奖按产业记忆:音频周报要带,平板不带(2026-08-21)
    expMod: { audio: {}, tablet: {} },           // 每个模块「是否导出」按产业记忆(2026-09-21)：缺省=导出，只存 false
    narCtx: {},                                   // 各段「本周背景/原因」(AI 写因果与预计只准引用这里+节假日+国家备注)
    np: { windowN: 30, list: [], adjByName: {} },
    blocks: [],
  };
}
function auLoad() {
  if (auW.data) return auW.data;
  let d = null; try { d = JSON.parse(localStorage.getItem(AU_KEY)); } catch (e) { }
  auW.data = Object.assign(auDefaultData(), d || {});
  auW.data.bounty = Object.assign(auDefaultData().bounty, (d && d.bounty) || {});
  auW.data.mail = Object.assign(auDefaultData().mail, (d && d.mail) || {});
  auW.data.greet = Object.assign(auDefaultData().greet, (d && d.greet) || {});
  // 旧档 showBounty 是布尔 → 迁到按产业(旧值给音频,平板关)
  if (typeof auW.data.showBounty !== 'object' || !auW.data.showBounty) {
    auW.data.showBounty = { audio: auW.data.showBounty === true || auDefaultData().showBounty.audio, tablet: false };
  }
  auW.data.nar = Object.assign({ country: {}, np: {} }, (d && d.nar) || {});
  if (!auW.data.np || !Array.isArray(auW.data.np.list)) auW.data.np = auDefaultData().np;
  if (!auW.data.np.adjByName || typeof auW.data.np.adjByName !== 'object') auW.data.np.adjByName = {};
  if (!auW.data.expMod || typeof auW.data.expMod !== 'object') auW.data.expMod = { audio: {}, tablet: {} };
  ['audio', 'tablet'].forEach(k => { if (!auW.data.expMod[k] || typeof auW.data.expMod[k] !== 'object') auW.data.expMod[k] = {}; });
  if (!auW.data.narCtx || typeof auW.data.narCtx !== 'object') auW.data.narCtx = {};
  auW.data.title = Object.assign(auDefaultData().title, (d && d.title) || {});
  return auW.data;
}
/* ---------- 模块导出开关（2026-09-21 用户：Floor的表要能选导不导出，每个模块左边一个勾选框） ----------
   缺省=导出（只存 false），按产业记忆；勾选只改存档不重渲染；导出模型 auBuildWeeklyV3Model 逐模块读。 */
const AU_MODS = { 'issues': '本周重点关注', 'fin': '全年达成进度', 'cost': '成本变化(Floor FOB)', 'overall': '整体叙述', 'ind': 'M4 周度销售进展', 'family': '分系列销售表', 'rep': '分国家组销售表', 'country': 'M5 产品维度(国家块)', 'bounty': '悬赏奖', 'newprod': '新品进展/新品信息' };
function auModOn(key) { const D = auLoad(); const m = (D.expMod && D.expMod[auW.industry]) || {}; return m[key] !== false; }
function auModSet(key, on) { const D = auLoad(); if (!D.expMod) D.expMod = { audio: {}, tablet: {} }; if (!D.expMod[auW.industry]) D.expMod[auW.industry] = {}; if (on) delete D.expMod[auW.industry][key]; else D.expMod[auW.industry][key] = false; auSave(); }
function auModChk(key) { return '<label class="au-modchk" title="勾选=这个模块进周报导出(邮件/PDF)；去勾=只在界面看，不导出。按产业分别记住"><input type="checkbox" data-mod="' + key + '"' + (auModOn(key) ? ' checked' : '') + '> 导出</label>'; }
if (typeof window !== 'undefined') { window.auModOn = auModOn; window.auModSet = auModSet; window.auModChk = auModChk; window.AU_MODS = AU_MODS; window.AuMods = { on: auModOn, set: auModSet, chk: auModChk }; }   // 子模块(audio-ind/newprod)经 AuMods 取用，别直呼看板内部名
let auSaveT = null;
function auSave() { clearTimeout(auSaveT); auSaveT = setTimeout(() => { try { localStorage.setItem(AU_KEY, JSON.stringify(auW.data)); } catch (e) { toast('存档写入失败(容量?)', 'err'); } }, 300); }
let auRestored = false;
function auStateRestore() {
  if (auRestored) return; auRestored = true;
  auW.cbZoom = auZoomLoad();   // M5 整块缩放:独立 localStorage 键(sb.audio.cbZoom)
  const s = boardStateLoad(AU_STATE_KEY); if (!s) return;
  if (AU_INDS.some(o => o.key === s.industry)) auW.industry = s.industry;
  if (s.finToM >= 0 && s.finToM <= 12) auW.finToM = +s.finToM || 0;
  if (s.finUnit === 'USD' || s.finUnit === 'MUSD') auW.finUnit = s.finUnit;
  if (Array.isArray(s.finLv3Sel)) auW.finLv3Sel = s.finLv3Sel.slice();
  if (Array.isArray(s.finRepSel)) auW.finRepSel = s.finRepSel.slice();
  if (s.cbDim === 'product' || s.cbDim === 'model') auW.cb.dim = s.cbDim;
  if (+s.cbFromW > 0) auW.cb.fromW = +s.cbFromW; if (+s.cbToW > 0) auW.cb.toW = +s.cbToW;
  ['family', 'cluster'].forEach(d => {
    const w = s.dimWk && s.dimWk[d]; if (!w) return;
    if (+w.fromW > 0) auW.dimWk[d].fromW = +w.fromW;
    if (+w.toW > 0) auW.dimWk[d].toW = +w.toW;
  });
}
function auStateSave() {
  boardStateSave(AU_STATE_KEY, () => ({
    industry: auW.industry, finToM: auW.finToM, finUnit: auW.finUnit,
    finLv3Sel: auW.finLv3Sel, finRepSel: auW.finRepSel,
    cbDim: auW.cb.dim, cbFromW: auW.cb.fromW, cbToW: auW.cb.toW,
    dimWk: auW.dimWk,
  }));
}

/* ---------- R4 M5 整块缩放(卡片头 chip + 表头 + 表体一起)：Ctrl+滚轮 / 按钮 ----------
   用 zoom(与国家看板同款,最稳:不改变布局流,导出走原始数据不受影响)。
   范围 50%~200%,步进 5%,持久化到独立键 sb.audio.cbZoom。 */
const AU_ZOOM_MIN = 0.5, AU_ZOOM_MAX = 2, AU_ZOOM_STEP = 0.05;
function auZoomClamp(z) { const n = +z; return isFinite(n) && n > 0 ? Math.min(AU_ZOOM_MAX, Math.max(AU_ZOOM_MIN, Math.round(n * 100) / 100)) : 1; }
function auZoomLoad() { try { const z = parseFloat(localStorage.getItem(AU_ZOOM_LS)); return isFinite(z) && z > 0 ? auZoomClamp(z) : 1; } catch (e) { return 1; } }
function auZoomSave() { try { localStorage.setItem(AU_ZOOM_LS, String(auW.cbZoom)); } catch (e) { } }
// 应用到每个国家块整块(含 .cb-head 的名称/chip 与表格)
function auApplyZoom() {
  const host = document.getElementById('auCbList'); if (!host) return;
  host.querySelectorAll('.cb-card').forEach(c => { c.style.zoom = (auW.cbZoom === 1 ? '' : auW.cbZoom); });
  const lab = document.getElementById('auZoomVal'); if (lab) lab.textContent = Math.round(auW.cbZoom * 100) + '%';
}
function auSetZoom(z, silent) {
  const n = auZoomClamp(z);
  if (n === auW.cbZoom) { auApplyZoom(); return; }
  auW.cbZoom = n; auZoomSave(); auApplyZoom();
  if (!silent && typeof toast === 'function') toast('缩放 ' + Math.round(n * 100) + '%', 'ok');
}
// Ctrl+滚轮:必须 passive:false 才能 preventDefault(否则页面跟着滚)
function auBindZoomWheel(host) {
  if (!host || host._auZoomBound) return;
  host._auZoomBound = true;
  host.addEventListener('wheel', e => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    auSetZoom(auW.cbZoom + (e.deltaY < 0 ? AU_ZOOM_STEP : -AU_ZOOM_STEP), true);
  }, { passive: false });
}

/* ---------- R1 产业(音频/平板)：当前产业 + 维度值探测(只读) ---------- */
function auCurInd() { return AU_INDS.find(o => o.key === auW.industry) || AU_INDS[0]; }
function auIndustryLabel() { return auCurInd().label; }
// 在一串候选值里按产业规则挑一个:先精确(平板),再包含(音频)
function auPickIndVal(vals, ind) {
  const a = vals || [];
  return (ind.exact ? a.find(v => String(v) === ind.exact) : null) || a.find(v => ind.re.test(String(v))) || false;
}
// 进销存侧维度值(line 优先, 退 family);按产业缓存。原 auDetectAudioLine 的泛化版。
async function auDetectIndustryDim(kind) {
  const ind = AU_INDS.find(o => o.key === kind) || auCurInd();
  if (auW.indDim[ind.key] !== undefined) return auW.indDim[ind.key];
  let hit = false;
  try {
    for (const f of ['line', 'family']) {
      if (!state.dims.includes(f)) continue;
      const v = auPickIndVal(await api.options(f, {}), ind);
      if (v) { hit = { field: f, value: v }; break; }
    }
  } catch (e) { }
  auW.indDim[ind.key] = hit; return hit;
}
function auLineFilter() { const d = auW.indDim[auW.industry]; return d ? { [d.field]: [d.value] } : {}; }
/* 「周度销售进展」章节的范围筛选 = M4 筛选栏(auInd.filters)。
   M2 系列/国家组表与 M5 国家块都吃它:用户在上面筛 Maple,下面全部跟着变
   (2026-08-24 连续两次反馈,之前 M4 筛选只管自己的曲线图)。
   产业维度值 M4 里本来就有种子,再兜一层 auLineFilter 防探测空窗。 */
function auScopeFilters() {
  const f = Object.assign({}, auLineFilter());
  if (typeof auInd !== 'undefined' && auInd.filters) {
    Object.keys(auInd.filters).forEach(k => {
      const v = auInd.filters[k];
      if (Array.isArray(v) ? v.length : v) f[k] = Array.isArray(v) ? v.slice() : v;
    });
  }
  return f;
}
/* M4 筛选 commit 后由 audio-ind.js 调用:范围变了,下面吃范围的模块全部重取 */
function auScopeChanged() {
  auTrack('fam', renderAuDim('family'));
  auTrack('rep', renderAuDim('cluster'));
  renderAuCountry();
}
/* 供导出侧(audio-export.js)取产业名:model.industry / model.industryLabel 的数据源 */
function auIndustryInfo() {
  const ind = auCurInd(), d = auW.indDim[ind.key];
  return { key: ind.key, label: ind.label, board: ind.board, finLv1: auW.finLv1[ind.key] || null, stockflowDim: d || null };
}
if (typeof window !== 'undefined') window.auIndustryInfo = auIndustryInfo;
// 切产业:清掉与产业绑定的取数缓存(选项/结果),状态入档后整屏重绘
function auSwitchIndustry(key) {
  if (key === auW.industry || !AU_INDS.some(o => o.key === key)) return;
  auW.industry = key;
  auW.finPb = null; auW.finRb = null; auW.prodOpts = []; auW.modelOpts = [];
  auW.weekAnchor = null;   // 周号锚点按产业算,切产业后 boot 重算
  // M2/M3 里挂着旧产业的取值 → 一并清,否则「切到平板还筛着音频系列」会取空
  auW.finLv3Sel = []; auW.finRepSel = [];
  const B = auLoad().bounty;
  B.lineSel = []; B.familySel = []; B.seriesSel = []; B.prodSel = null; B.modelSel = [];
  auSave();
  auStateSave();
  // M4(audio-ind.js)自己维护一套筛选,交给它换掉产业维度值后再整屏重绘
  const done = () => renderAudio();
  if (typeof auIndSetIndustry === 'function') auIndSetIndustry(key).then(done, done); else done();
}

/* ---------- 样式注入(幂等,只加 .au-* 前缀类,不碰任何现有样式) ---------- */
function auInjectCSS() {
  if (typeof window.WeeklyNarrative !== 'undefined' && !document.getElementById('wkNarCss')) {
    const st = document.createElement('style'); st.id = 'wkNarCss'; st.textContent = window.WeeklyNarrative.CSS;
    document.head.appendChild(st);
  }
  if (document.getElementById('auCSS')) return;
  const st = document.createElement('style'); st.id = 'auCSS';
  st.textContent = `
  .au-sec{margin-bottom:26px}
  .au-sec-t{font-size:14px;font-weight:700;color:var(--c-ink-1);margin:4px 0 8px;display:flex;align-items:center;gap:10px;flex-wrap:wrap}
  .au-sec-t .au-note{font-size:11px;font-weight:400;color:var(--c-ink-3)}
  .au-modchk{display:inline-flex;align-items:center;gap:4px;font-size:11px;font-weight:400;color:var(--c-ink-2);border:1px solid var(--c-line);border-radius:6px;padding:1px 7px;cursor:pointer;background:var(--c-bg-elev)}
  .au-modchk input{margin:0}
  .au-modchk:has(input:not(:checked)){color:var(--c-ink-3);border-style:dashed}
  .au-toolbar{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:0 0 8px}
  .au-toolbar label{font-size:11px;color:var(--c-ink-3)}
  .au-toolbar select,.au-toolbar input[type=date]{font-size:12px;padding:2px 6px;background:var(--c-bg-elev);color:var(--c-ink-1);border:1px solid var(--c-line);border-radius:6px}
  table.au-edit{border-collapse:collapse;font-size:12px;width:100%}
  table.au-edit th{background:var(--c-bg-sunken);color:var(--c-ink-2);font-weight:600;padding:5px 8px;border:1px solid var(--c-line);white-space:nowrap}
  table.au-edit td{border:1px solid var(--c-line);padding:2px 4px;vertical-align:middle}
  table.au-edit input,table.au-edit select{width:100%;box-sizing:border-box;border:1px solid transparent;background:transparent;color:var(--c-ink-1);font-size:12px;padding:3px 5px;border-radius:4px}
  table.au-edit input:focus,table.au-edit select:focus{border-color:var(--c-brand);background:var(--c-bg-elev);outline:none}
  table.au-edit td.au-ro{padding:4px 8px;text-align:right;white-space:nowrap}
  table.au-edit tr.au-total td{font-weight:700;background:var(--c-brand-soft)}
  .au-del{border:none;background:none;color:var(--c-ink-3);cursor:pointer;font-size:12px;padding:0 4px}
  .au-del:hover{color:var(--c-brand)}
  .au-add{margin-top:6px}
  .au-overdue input{color:var(--c-brand)!important;font-weight:600}
  .au-title-wrap{margin:2px 0 10px}
  .au-title-edit{min-height:34px;border:1px dashed transparent;border-radius:8px;padding:6px 10px;color:var(--c-ink-1);line-height:1.5}
  .au-title-edit:hover{border-color:var(--c-line)}
  .au-title-edit:focus{border-color:var(--c-brand);outline:none;background:var(--c-bg-elev)}
  .au-title-edit:empty:before{content:'点击输入本周产品维度总结(标题可自定义)…';color:var(--c-ink-3)}
  .au-empty{color:var(--c-ink-3);font-size:12px;padding:14px 4px}
  #view-audio .fa-wrap{overflow:auto}
  `;
  document.head.appendChild(st);
}

/* ============================================================
   入口
   ============================================================ */
function renderAudio() {
  auInjectCSS(); auLoad(); auStateRestore();
  const root = $('#auRoot'); if (!root) return;
  if (!auW.shell) {
    auW.shell = true;
    root.innerHTML =
      '<div class="au-toolbar" id="auIndBar" style="margin-bottom:2px">' +
      '  <label>产业</label><div class="seg" id="auIndSeg">' + AU_INDS.map(o => `<button data-ind="${o.key}">${o.label}</button>`).join('') + '</div>' +
      '  <span class="au-note" id="auIndNote"></span>' +
      '</div>' +
      '<div class="au-toolbar" id="auMailBar" style="margin-bottom:2px;flex-wrap:wrap;gap:6px"></div>' +
      '<div class="au-toolbar" id="auExportBar" style="justify-content:flex-end;margin-bottom:2px">' +
      '  <span class="au-note" id="auOutDirNote" style="max-width:340px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"></span>' +
      '  <button class="btn" id="auOutDirBtn" title="选择周报输出文件夹;选定后导出直接存进去,文件名自带周号">📁 输出文件夹</button>' +
      '  <span class="au-note">一键导出整份周报 ▸</span>' +
      '  <button class="btn" id="auExpPpt">📑 PPT</button>' +
      '  <button class="btn" id="auExpPdf">📄 PDF</button>' +
      '  <button class="btn" id="auExpEml">✉️ Outlook 邮件(.eml)</button>' +
      '</div>' +
      '<div class="au-toolbar" id="auGreetBar" style="margin-bottom:2px;flex-wrap:wrap;gap:6px"></div>' +
      '<div class="au-sec" id="auSecIssues"></div>' +
      '<div class="au-sec" id="auSecFin"></div>' +
      '<div class="au-sec" id="auSecCost"></div>' +
      '<div class="au-sec" id="auSecSalesHead"></div>' +
      '<div class="au-sec" id="auSecOverallNar"></div>' +
      '<div class="au-sec" id="auSecInd"></div>' +
      '<div class="au-sec" id="auSecFamily"></div>' +
      '<div class="au-sec" id="auSecRep"></div>' +
      '<div class="au-sec" id="auSecCountry"></div>' +
      '<div class="au-sec" id="auSecBounty"></div>' +
      '<div class="au-sec" id="auSecNewprod"></div>' +
      '<div class="au-sec" id="auSecBlocks" style="display:none"></div>';
    const syncOutDir = () => {
      const D0 = auLoad(), n = $('#auOutDirNote');
      if (n) { n.textContent = D0.outDir ? ('输出到:' + D0.outDir) : '未设输出文件夹(每次弹保存框)'; n.title = D0.outDir || ''; n.style.cursor = D0.outDir ? 'pointer' : ''; n.onclick = () => { if (D0.outDir) api.openFolder(D0.outDir); }; }
    };
    $('#auOutDirBtn').onclick = async () => {
      const r = await api.pickDir();
      if (r && r.dir) { const D0 = auLoad(); D0.outDir = r.dir; auSave(); syncOutDir(); toast('周报将输出到:' + r.dir, 'ok'); }
    };
    syncOutDir();
    $('#auExpPpt').onclick = () => window.auExportWeeklyPpt && window.auExportWeeklyPpt().catch(e => toast('PPT 导出失败:' + e.message, 'err'));
    $('#auExpPdf').onclick = () => window.auExportWeeklyPdf && window.auExportWeeklyPdf().catch(e => toast('PDF 导出失败:' + e.message, 'err'));
    $('#auExpEml').onclick = () => window.auExportWeeklyEml && window.auExportWeeklyEml().catch(e => toast('邮件导出失败:' + e.message, 'err'));
    const seg = $('#auIndSeg');
    if (seg) seg.querySelectorAll('button').forEach(b => b.onclick = () => auSwitchIndustry(b.dataset.ind));
    // 模块「导出」勾选框：各模块整段重绘会销毁重建 checkbox，所以在根上委托一次
    root.addEventListener('change', e => { const t = e.target; if (t && t.dataset && t.dataset.mod) auModSet(t.dataset.mod, !!t.checked); });
  }
  auSyncIndSeg();
  renderAuMail();
  renderAuGreet();
  renderAuIssues();
  renderAuFin();
  renderAuSalesHead();
  renderAuOverallNar();
  /* 吃 auLineFilter() 的模块必须等产业维度探测完成再跑——此前 renderAuDim 首屏赶在
     探测前发查询,auLineFilter() 返回空,系列/国家组表把平板音频全混在一起
     (用户 2026-08-24 截图:Willow 和 Cedar 同表)。探测按产业缓存,只慢首次一个来回。
     M4(renderAuInd)自带产业种子逻辑,不吃 auLineFilter,留在闸外无妨,一并放里面求稳。 */
  auTrack('boot', (async () => {
    await auDetectIndustryDim(auW.industry);
    await auCalcWeekAnchor();          // 周号锚点(音频延迟报量 → 周号落数据末周)
    renderAuGreet(); renderAuMail();   // 问候/主题里的 {week} 用锚点后的周号重画

    /* M4 必须先跑完:它的筛选栏渲染会**清洗存档里当前产业下取不到的残留值**
       (比如音频页签挂着平板的 Maple)。M2/M5 现在吃 M4 的范围筛选,
       若并行会拿到未清洗的残留,整章取空(2026-08-24 selftest 抓到的就是这形态)。 */
    if (typeof renderAuInd === 'function') await auTrack('ind', renderAuInd());
    auTrack('cost', renderAuCost());
    auTrack('fam', renderAuDim('family'));
    auTrack('rep', renderAuDim('cluster'));
    renderAuCountry();
    renderAuBounty();
    if (typeof renderAuNewprod === 'function') auTrack('np', renderAuNewprod());
  })());
  // 兜底：等全部异步模块落地后统一重算所有芯片(单模块回调若有遗漏,这里保证句子不留「…」)
  auEnsureWeeklyData().then(function () { auChipsRefresh(); }).catch(function () { });
}

/* ---------- v3 模板令牌：{week}=W周号、{产业}=音频/平板 ---------- */
/* 周报周号 = min(日历上一周, 产业数据 W_last)。日历口径在 AudioWeekly.reportWeek,
   钳制在 clampReportWeek;数据锚点 auW.weekAnchor 由 boot 算(auCalcWeekAnchor)。
   音频延迟报量时自动落到上周/上上周(用户 2026-08-24 两次指正)。 */
function auReportWeekInfo() {
  const cal = AudioWeekly.reportWeek();
  const d = auW.weekAnchor;
  return AudioWeekly.clampReportWeek(cal, d && d.year, d && d.week);
}
async function auCalcWeekAnchor() {
  auW.weekAnchor = null;
  try {
    const r = await api.report({ groupDim: 'line', weeks: 6, filters: Object.assign({}, auLineFilter()) });
    const t = r && r.total;
    if (t && Array.isArray(t.weekly) && Array.isArray(r.weekLabels)) {
      for (let i = t.weekly.length - 1; i >= 0; i--) {
        if (+t.weekly[i] > 0) {
          auW.weekAnchor = { year: r.curYear, week: +String(r.weekLabels[i]).replace(/\D/g, '') };
          break;
        }
      }
    }
  } catch (e) { }
}
function auWeekShort() { return auReportWeekInfo().label; }
if (typeof window !== 'undefined') window.auReportWeekInfo = auReportWeekInfo;
function auTplResolve(tpl) {
  return String(tpl == null ? '' : tpl).split('{week}').join(auWeekShort()).split('{产业}').join(auIndustryLabel());
}
if (typeof window !== 'undefined') { window.auTplResolve = auTplResolve; window.auWeekShort = auWeekShort; }

/* 问候两行 + 大表标题（可编辑模板，导出时替换令牌） */
function renderAuGreet() {
  const host = $('#auGreetBar'); if (!host) return;
  const D = auLoad(), G = D.greet;
  host.innerHTML = '<label style="white-space:nowrap">问候</label>'
    + '<input id="auGreet1" value="' + auEsc(G.l1) + '" style="flex:2;min-width:280px" title="{week}/{产业} 导出时自动替换；当前→' + auEsc(auTplResolve(G.l1)) + '">'
    + '<label style="white-space:nowrap">安全声明</label>'
    + '<input id="auGreet2" value="' + auEsc(G.l2) + '" style="flex:2;min-width:240px">'
    + '<label style="white-space:nowrap">大表标题</label>'
    + '<input id="auGreetT" value="' + auEsc(G.titleTpl) + '" style="flex:1;min-width:170px" title="当前→' + auEsc(auTplResolve(G.titleTpl)) + '">';
  const bind = (id, k) => { const el = $(id); if (el) el.onchange = () => { G[k] = el.value; auSave(); }; };
  bind('#auGreet1', 'l1'); bind('#auGreet2', 'l2'); bind('#auGreetT', 'titleTpl');
}

/* 销售进展大标题 + 悬赏奖开关（用户拍板：保留可选、默认隐藏） */
function renderAuSalesHead() {
  const host = $('#auSecSalesHead'); if (!host) return;
  const D = auLoad();
  const on = !!(D.showBounty && D.showBounty[auW.industry]);
  host.innerHTML = '<div class="au-sec-t" style="font-size:15px">销售进展'
    + '<span class="au-note"><label style="cursor:pointer"><input type="checkbox" id="auBountyChk"' + (on ? ' checked' : '') + '> 含悬赏奖模块（' + auIndustryLabel() + '）</label></span></div>';
  const chk = $('#auBountyChk');
  if (chk) chk.onchange = () => { D.showBounty[auW.industry] = chk.checked; auSave(); renderAuBounty(); };
}

/* 叙述编辑器：料架内容按 scope 组装 */
function auNarPalette(level, value) {
  const sc = k => ({ cfg: { id: k, scope: { level: level, value: value } } });
  const base = [sc('soYoy'), sc('siYoy'), sc('wow'), sc('weekSo'), sc('cumSo'), sc('dos'), sc('flowDos'), { cfg: { id: 'week' } }];
  if (level === 'total') return base;
  return base.concat([sc('topRise'), sc('topFall'),
    { cfg: { id: 'streakUp', n: 4, scope: { level: level, value: value } } },
    { cfg: { id: 'streakDown', n: 4, scope: { level: level, value: value } } },
    { cfg: { id: 'dosOver', x: 120, scope: { level: level, value: value } } },
    { cfg: { id: 'dosOver', x: 150, scope: { level: level, value: value } } },
    { cfg: { id: 'flowDosOver', x: 200, scope: { level: level, value: value } } }]);
}
/* 默认叙述 = 用户邮件里的句式，XX 全部换成芯片 */
function auDefaultNar(kind, value) {
  const W = window.WeeklyChips;
  const lv = kind === 'overall' ? 'total' : (kind === 'country' ? 'country' : kind);
  const sc = (id, extra) => ({ chip: Object.assign({ id: id }, extra || {}, { scope: { level: lv, value: value } }) });
  if (kind === 'overall') return W.docFromTemplate([
    '大区整体销售：', { chip: { id: 'week' } }, ' WoW', sc('wow'),
    '，SO同比', sc('soYoy'), '，当前Sell in同比', sc('siYoy'),
    '，渠道DOS', sc('dos'), '天，全流程DOS', sc('flowDos'), '天。',
  ]);
  if (kind === 'fam') return W.docFromTemplate([
    '系列销售情况：', sc('topRise'), '系列WoW涨幅最大，', sc('topFall'), '系列跌幅最大；',
    sc('streakDown', { n: 4 }), '连续4周周销下滑。',
  ]);
  if (kind === 'rep') return W.docFromTemplate([
    '国家组销售情况：截止', { chip: { id: 'week' } },
    '，SO同比', { chip: { id: 'soYoy', scope: { level: 'total' } } },
    '，WoW', { chip: { id: 'wow', scope: { level: 'total' } } },
    '，', sc('topRise'), 'WoW涨幅最大，', sc('topFall'), '跌幅最大，',
    sc('streakUp', { n: 4 }), '连续4周周销持续上涨，', sc('streakDown', { n: 4 }), '连续4周周销持续下滑；',
    sc('dosOver', { x: 120 }), '渠道DOS超120天，', sc('dosOver', { x: 150 }), '渠道DOS超150天，',
    sc('flowDosOver', { x: 200 }), '全流程DOS超200天。',
  ]);
  return W.docFromTemplate([
    (value || '') + '：截止', { chip: { id: 'week' } },
    '，SO同比', sc('soYoy'), '，WoW', sc('wow'),
    '，', sc('topRise'), 'WoW涨幅最大，', sc('topFall'), '跌幅最大，',
    sc('streakUp', { n: 4 }), '连续4周持续上涨，', sc('streakDown', { n: 4 }), '连续4周持续下滑；',
    sc('dosOver', { x: 120 }), '渠道DOS超120天，', sc('dosOver', { x: 150 }), '渠道DOS超150天，',
    sc('flowDosOver', { x: 200 }), '全流程DOS超200天。',
  ]);
}
function auMountNar(host, narKey, kind, value) {
  if (!host || typeof window.WeeklyNarrative === 'undefined' || typeof window.WeeklyChips === 'undefined') return;
  const D = auLoad();
  let doc = kind === 'country' ? D.nar.country[value] : D.nar[narKey];
  if (!doc) {
    doc = auDefaultNar(kind, value);
    if (kind === 'country') D.nar.country[value] = doc; else D.nar[narKey] = doc;
    auSave();
  }
  // 范围选项：整体/系列/国家组 + 每个已选国家(芯片配置弹窗里可切)
  const scopeOpts = [
    { level: 'total', label: '产业整体' },
    { level: 'family', label: '按系列' },
    { level: 'rep', label: '按国家组' },
  ].concat((D.countries || []).map(function (c) { return { level: 'country', value: c, label: c + '（按产品）' }; }));
  const level = kind === 'overall' ? 'total' : (kind === 'country' ? 'country' : kind);
  const ctxKey = kind === 'country' ? ('country:' + value) : narKey;
  const scopeLabel = kind === 'overall' ? (auIndustryLabel() + '产业整体') : kind === 'fam' ? '分系列' : kind === 'rep' ? '分国家组' : String(value || '');
  window.WeeklyNarrative.mount(host, {
    doc: doc,
    palette: auNarPalette(level, value),
    scopeOpts: scopeOpts,
    getCtx: auChipCtx,
    onChange: function (d) {
      if (kind === 'country') D.nar.country[value] = d; else D.nar[narKey] = d;
      auSave();
    },
    /* AI 生成（2026-09-21 重做）：事实来自 report() 全量（不再只靠料架芯片）；原因候选=节假日/促销+本周背景+国家看板备注 */
    scopeLabel: scopeLabel,
    getFacts: function () {
      const ctx = auChipCtx(); const sc = level === 'country' ? (ctx.scopes.country || {})[value] : ctx.scopes[level];
      const AI = window.WeeklyAI; if (!AI || !AI.factsFromReport) return [];
      return AI.factsFromReport(sc, { scopeLabel: scopeLabel, week: ctx.week, rowLabel: level === 'family' ? '系列' : level === 'rep' ? '国家组' : '产品' });
    },
    getContext: function () {
      const rw = auReportWeekInfo(); const H = window.LatamHolidays; const AI = window.WeeklyAI;
      let range = null; try { range = H && H.isoWeekRange(rw.year, rw.week); } catch (e) { range = null; }
      let notes = '';
      try { if (kind === 'country' && window.CountryNotes) { const CN = window.CountryNotes; notes = CN.summarize(CN.loadAll(localStorage), { v: value }, { cap: 1500 }) || ''; } } catch (e) { notes = ''; }
      const countries = kind === 'country' ? [value] : (D.countries || []);
      let hol = [];
      if (H && range) countries.forEach(function (c) { try { H.factLines(c, range.from, range.to).forEach(function (l) { hol.push((kind === 'country' ? '' : (c + '：')) + l); }); } catch (e) { } });
      const cx = AI && AI.contextFacts ? AI.contextFacts({ userNote: (D.narCtx || {})[ctxKey] || '', countryNotes: notes }) : { holidays: [], userNote: '', countryNotes: notes };
      cx.holidays = hol; cx.weekRange = range;
      return cx;
    },
    ctxNote: (D.narCtx || {})[ctxKey] || '',
    onCtxChange: function (t) { if (!D.narCtx) D.narCtx = {}; D.narCtx[ctxKey] = String(t || ''); auSave(); },
    missing: function () { return (typeof auEnsureWeeklyData === 'function') ? auEnsureWeeklyData() : Promise.resolve([]); },
  });
}
function renderAuOverallNar() { const h = $('#auSecOverallNar'); if (h) { h.innerHTML = '<div class="au-sec-t" style="font-size:12px">' + auModChk('overall') + '整体叙述</div>'; const n = document.createElement('div'); h.appendChild(n); auMountNar(n, 'overall', 'overall'); } }

/* 系列/国家组汇总表（口径同国家块，只换分组维）+ 各自叙述 */
async function renderAuDim(dim) {
  const host = dim === 'family' ? $('#auSecFamily') : $('#auSecRep');
  if (!host) return;
  const key = dim === 'family' ? 'fam' : 'rep';
  auW[key + 'Rep'] = null;                                    // 先清后填(与 renderAuFin 同理)
  const lab = dim === 'family' ? '系列' : '国家组';
  host.innerHTML = '<div class="au-sec-t" style="font-size:12px">' + auModChk(dim === 'family' ? 'family' : 'rep') + '分' + lab + '销售表</div><div data-nar></div>'
    + '<div class="au-toolbar" data-bar style="margin:4px 0 2px;position:relative">'
    + '  <label>周范围</label><span data-wk id="auDimWk_' + dim + '" style="display:inline-flex;gap:4px;align-items:center"></span>'
    + '  <span class="chip au-pick" data-pick style="cursor:pointer;background:var(--c-brand-soft);color:var(--c-brand)" title="勾选要展示的' + lab + ',去勾=隐藏;选择按产业保存,重启不丢">' + lab + ' <b>—</b> ▾</span>'
    + '  <span class="au-note">范围跟随上方「周度销售进展」筛选,合计=筛选范围全量;勾选/✕只影响显示行</span>'
    + '</div>'
    + '<div class="fa-wrap" data-tbl>取数中…</div>';
  auMountNar(host.querySelector('[data-nar]'), key, key);
  if (!state.dims.length) { host.querySelector('[data-tbl]').innerHTML = '<div class="au-empty">请先锚定进销存数据。</div>'; return; }
  renderWeekRange('auDimWk_' + dim, auW.dimWk[dim], () => { auStateSave(); auTrack(key, renderAuDim(dim)); });
  let r = null;
  try { r = await api.report({ groupDim: dim, weeks: auW.dimWk[dim].weeks, fromW: auW.dimWk[dim].fromW, toW: auW.dimWk[dim].toW, filters: auScopeFilters() }); } catch (e) { }
  auW[key + 'Rep'] = r;                                       // 叙述芯片/导出吃全量 r,不吃筛选
  const tHost = host.querySelector('[data-tbl]');
  if (!r || !(r.rows || []).length) { if (tHost) tHost.innerHTML = '<div class="au-empty">无数据</div>'; auChipsRefresh(); return; }
  const hkey = auHKey('M2', dim);
  const allKeys = () => {
    const ks = auCbSortRows(r, auCbColumns(r, dim)).map(o => o.key);
    auHiddenListK(hkey).forEach(k => { if (ks.indexOf(k) < 0) ks.push(k); });   // 已隐藏但本期无数据的也列出来,能恢复
    return ks;
  };
  const chip = host.querySelector('[data-pick]');
  const syncChip = () => { const bEl = chip.querySelector('b'); const n = allKeys().length; if (bEl) bEl.textContent = (n - auHiddenListK(hkey).length) + '/' + n; };
  const paintTable = () => {
    tHost.innerHTML = auDimTableHtml(lab, r, dim, hkey);
    tHost.querySelectorAll('[data-hiderow]').forEach(bt => bt.onclick = () => {
      auSetHiddenK(hkey, auRH().add(auHiddenListK(hkey), decodeURIComponent(bt.dataset.hiderow)));
      paintTable(); syncChip();
    });
    auBindRowDrag(tHost, hkey, paintTable);
  };
  chip.onclick = () => auPickPanel(chip.parentElement, chip, allKeys, hkey, () => { paintTable(); syncChip(); });
  paintTable(); syncChip();
  auChipsRefresh();
}
function auDimTableHtml(firstLabel, r, dim, hkey) {
  const cols = auCbColumns(r, dim);
  const ki = cols.findIndex(function (c) { return c.key === 'key'; });
  if (ki >= 0) cols[ki].label = firstLabel;
  let rows = auCbSortRows(r, cols);
  if (hkey) rows = auRowsPipeline(rows, hkey);   // 隐藏+自定义序,只影响显示行;合计仍是全量
  const hideTd = o => '<td><button class="row-hide-btn" data-hiderow="' + encodeURIComponent(o.key) + '" title="隐藏此行(不影响合计,用上方筛选 chip 可恢复)" style="border:none;background:none;color:var(--c-ink-3);cursor:pointer;font-size:11px;padding:0 3px">✕</button></td>';
  const showSeriesAu = cols.some(function (c) { return c.key === '__line'; });
  let h = '<table class="rep-table' + (hkey && !showSeriesAu ? ' has-hidecol' : '') + '" style="width:100%"><thead><tr>' + (hkey ? '<th style="width:20px"></th>' : '') + cols.map(function (c) { return '<th>' + c.label + '</th>'; }).join('') + '</tr></thead><tbody>';   // ✕ 列在时钉第 2 列（系列归并 rowspan 除外）
  rows.forEach(function (o) { h += '<tr' + (hkey ? ' draggable="true" data-rowkey="' + encodeURIComponent(o.key) + '" title="按住整行拖动调顺序(会记住)"' : '') + '>' + (hkey ? hideTd(o) : '') + cols.map(function (c) { return '<td>' + (c.totalOnly ? '<span class="wk">—</span>' : c.cell(o)) + '</td>'; }).join('') + '</tr>'; });
  if (r.total) h += '<tr class="tot">' + (hkey ? '<td></td>' : '') + cols.map(function (c) { return '<td>' + (c.key === 'key' ? '合计' : (c.key === '__line' ? '' : c.cell(r.total))) + '</td>'; }).join('') + '</tr>';
  return h + '</tbody></table>';
}


/* 芯片上下文：各模块缓存 → WeeklyChips ctx */
function auChipCtx() {
  const scope = function (r) { return r ? { total: r.total || {}, rows: r.rows || [], weekLabels: r.weekLabels || [], asOf: r.asOf || null, invAsOf: r.invAsOf || null, flowDate: r.flowDate || null, curYear: r.curYear || null, prevYear: r.prevYear || null } : null; };
  const country = {};
  (auW.cbLast || []).forEach(function (x) { country[x.v] = scope(x.r); });
  const pb = auW.finPb;
  return {
    week: auWeekShort(),
    finTitle: pb ? { ym: pb.curYear + '-' + String(pb.toM).padStart(2, '0'), fcVer: pb.version || '—' } : {},
    scopes: {
      total: scope(auW.famRep) || scope(auW.repRep),
      family: scope(auW.famRep),
      rep: scope(auW.repRep),
      country: country,
      np: (typeof auNpChipScopes === 'function') ? auNpChipScopes() : {},
    },
  };
}
function auChipsRefresh() {
  if (typeof window.WeeklyNarrative === 'undefined') return;
  try { window.WeeklyNarrative.refreshAll(document.getElementById('auRoot'), auChipCtx()); } catch (e) { }
}
if (typeof window !== 'undefined') { window.auChipCtx = auChipCtx; window.auChipsRefresh = auChipsRefresh; }
// 产业段控高亮 + 说明(切换后 M2/M3/M4/M5 与标题、导出名全部跟随)
function auSyncIndSeg() {
  const seg = $('#auIndSeg'); if (!seg) return;
  seg.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.ind === auW.industry));
  const note = $('#auIndNote');
  if (note) note.textContent = '切换后 M2 财务 LV1 / M3 SI 筛选 / M4 种子 / M5 国家块 全部跟随「' + auIndustryLabel() + '」';
}

/* ============================================================
   M1 遗留问题(可编辑表)
   ============================================================ */
/* 收件人 / 抄送 / 主题 —— 存进存档，下次开软件还在。
   用户的用法是：在工作电脑上打开上一封周报，把收件人栏整段复制粘贴进来。
   所以这里不做任何格式校验，原样收下；到导出 .eml 时才由 formatAddrList 规范化
   （分号转逗号、中文显示名按 RFC2047 编码），避免在输入时跟用户较劲。 */
function renderAuMail() {
  const host = $('#auMailBar'); if (!host) return;
  const D = auLoad(), M = D.mail || (D.mail = { to: '', cc: '', subject: '' });
  const defSubj = auIndustryLabel() + '产业周报 ' + auIsoWeekStr();
  host.innerHTML =
    '<label style="white-space:nowrap">收件人</label>'
    + '<input id="auMailTo" value="' + auEsc(M.to) + '" placeholder="从 Outlook 复制粘贴即可，支持「张三 &lt;a@x.com&gt;; 李四 &lt;b@x.com&gt;」" style="flex:1;min-width:260px">'
    + '<label style="white-space:nowrap">抄送</label>'
    + '<input id="auMailCc" value="' + auEsc(M.cc) + '" placeholder="可留空" style="flex:1;min-width:200px">'
    + '<label style="white-space:nowrap">主题</label>'
    + '<input id="auMailSubj" value="' + auEsc(M.subject) + '" placeholder="' + auEsc(defSubj) + '" style="flex:1;min-width:200px" title="留空则用默认：' + auEsc(defSubj) + '">';
  const bind = (id, k) => { const el = $(id); if (el) el.onchange = () => { M[k] = el.value; auSave(); }; };
  bind('#auMailTo', 'to'); bind('#auMailCc', 'cc'); bind('#auMailSubj', 'subject');
}
// 当前 ISO 周标签（与导出模型同一口径）
function auIsoWeekStr() { return auReportWeekInfo().full; }
function auIssueTypeDatalist() {
  return '<datalist id="auIssueTypeList">' + AU_ISSUE_TYPES.map(t => '<option value="' + t + '">').join('') + '</datalist>';
}
function renderAuIssues() {
  const host = $('#auSecIssues'); if (!host) return;
  const D = auLoad();
  const today = todayStr();
  /* 排序：有风险 → 已超期 → 按截止时间近的在前 → 已闭环沉底。
     周报第一段就是这张表，最该被看见的必须排在最上面，而不是按录入顺序。
     排序只影响显示与导出，不动存档里的原始顺序（用 idx 回指原行）。 */
  const rank = r => (r.status === '已闭环' ? 3 : (r.status === '有风险' ? 0 : ((r.due && r.due < today) ? 1 : 2)));
  const view = D.issues.map((r, idx) => ({ r, idx })).sort((a, b) => {
    const ra = rank(a.r), rb = rank(b.r);
    if (ra !== rb) return ra - rb;
    const da = a.r.due || '9999-12-31', db = b.r.due || '9999-12-31';
    return da < db ? -1 : (da > db ? 1 : a.idx - b.idx);
  });
  const dayDiff = due => {
    if (!due) return null;
    return Math.round((Date.parse(due + 'T00:00:00') - Date.parse(today + 'T00:00:00')) / 86400000);
  };
  const rowHtml = ({ r, idx }) => {
    const i = idx;
    const dd = dayDiff(r.due), closed = r.status === '已闭环';
    const over = dd != null && dd < 0 && !closed;
    const soon = dd != null && dd >= 0 && dd <= 7 && !closed;
    const tip = closed ? '已闭环' : (dd == null ? '' : (dd < 0 ? '已超期 ' + (-dd) + ' 天' : (dd === 0 ? '今天到期' : '还剩 ' + dd + ' 天')));
    // 类型可自由输入(用户 2026-08-24):datalist 给常用候选,打字写新类型也行
    const stOpts = AU_ISSUE_STATUS.concat(AU_ISSUE_STATUS.includes(r.status) || !r.status ? [] : [r.status]);
    return `<tr${closed ? ' style="opacity:.55"' : ''}>
      <td style="width:76px"><input type="text" data-i="${i}" data-k="type" value="${auEsc(r.type || '')}" list="auIssueTypeList" style="width:68px" placeholder="类型"></td>
      <td><input data-i="${i}" data-k="todo" value="${auEsc(r.todo)}" placeholder="重点工作/通知"></td>
      <td><input data-i="${i}" data-k="prog" value="${auEsc(r.prog)}" placeholder="进展"></td>
      <td style="width:84px"><select data-i="${i}" data-k="status">${stOpts.map(t => `<option ${t === (r.status || '进行中') ? 'selected' : ''}>${t}</option>`).join('')}</select></td>
      <td style="width:132px" class="${over ? 'au-overdue' : ''}"><input type="date" data-i="${i}" data-k="due" value="${auEsc(r.due)}" title="${auEsc(tip)}">${tip ? `<div style="font-size:10px;color:${over ? 'var(--c-brand)' : (soon ? '#C98A00' : 'var(--c-ink-3)')}">${auEsc(tip)}</div>` : ''}</td>
      <td style="width:150px"><input data-i="${i}" data-k="geo" value="${auEsc(r.geo)}" placeholder="所有国家/某国家组"></td>
      <td style="width:24px"><button class="au-del" data-del="${i}" title="删除此行">✕</button></td>
    </tr>`;
  };
  const nOver = D.issues.filter(r => r.status !== '已闭环' && r.due && r.due < today).length;
  const nRisk = D.issues.filter(r => r.status === '有风险').length;
  const nOpen = D.issues.filter(r => r.status !== '已闭环').length;
  const badge = D.issues.length
    ? `　<b>${nOpen}</b> 项未闭环` + (nRisk ? `　<span style="color:var(--c-brand)"><b>${nRisk}</b> 项有风险</span>` : '')
      + (nOver ? `　<span style="color:var(--c-brand)"><b>${nOver}</b> 项已超期</span>` : '')
    : '';
  host.innerHTML = '<div class="au-sec-t">' + auModChk('issues') + '本周重点关注<span class="au-note">直接在表格里录入/修改，自动保存进存档；有风险与已超期自动排到最上面，已闭环沉底' + badge + '</span></div>'
    + '<div class="fa-wrap"><table class="au-edit"><thead><tr><th>类型</th><th>重点工作/通知</th><th>进展</th><th>状态</th><th>截止时间</th><th>涉及国家组/国家</th><th></th></tr></thead><tbody>'
    + (view.length ? view.map(rowHtml).join('') : '<tr><td colspan="7" class="au-empty">暂无遗留问题，点下方「＋加一行」</td></tr>')
    + '</tbody></table></div>'
    + '<button class="btn au-add" id="auIssueAdd">＋加一行</button>';
  host.querySelectorAll('input,select').forEach(el => {
    el.onchange = () => { const i = +el.dataset.i, k = el.dataset.k; if (D.issues[i]) { D.issues[i][k] = el.value; auSave(); if (k === 'due' || k === 'status') renderAuIssues(); } };
  });
  host.querySelectorAll('[data-del]').forEach(b => b.onclick = () => { D.issues.splice(+b.dataset.del, 1); auSave(); renderAuIssues(); });
  $('#auIssueAdd').onclick = () => { D.issues.push({ type: '要货', todo: '', prog: '', status: '进行中', due: '', geo: '所有国家' }); auSave(); renderAuIssues(); };
}
/* 导出用：与界面同一套排序，外加「已超期 N 天」这种人读得懂的说明 */
function auIssuesForExport() {
  const D = auLoad(), today = todayStr();
  const rank = r => (r.status === '已闭环' ? 3 : (r.status === '有风险' ? 0 : ((r.due && r.due < today) ? 1 : 2)));
  return D.issues.slice().sort((a, b) => {
    const ra = rank(a), rb = rank(b);
    if (ra !== rb) return ra - rb;
    return (a.due || '9999-12-31') < (b.due || '9999-12-31') ? -1 : 1;
  }).map(r => {
    const dd = r.due ? Math.round((Date.parse(r.due + 'T00:00:00') - Date.parse(today + 'T00:00:00')) / 86400000) : null;
    const note = r.status === '已闭环' ? '' : (dd == null ? '' : (dd < 0 ? '已超期' + (-dd) + '天' : (dd <= 7 ? '剩' + dd + '天' : '')));
    return { type: r.type || '', todo: r.todo || '', prog: r.prog || '', status: r.status || '进行中',
      due: (r.due || '') + (note ? '（' + note + '）' : ''), geo: r.geo || '' };
  });
}
function auEsc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;'); }

/* ============================================================
   M2 音频产业经营进展(port 自 finance-view 的 finPbTable/FIN_PB_COLS,自包含副本)
   ============================================================ */
const AU_FIN_UNIT_DIV = { USD: 1, MUSD: 1e6 }, AU_FIN_UNIT_SYM = { USD: '$', MUSD: '' }, AU_FIN_UNIT_SUF = { USD: '', MUSD: 'M' };
function auFmtAmt(v) { if (v == null || !isFinite(v)) return '—'; const d = AU_FIN_UNIT_DIV[auW.finUnit] || 1; return (AU_FIN_UNIT_SYM[auW.finUnit] || '') + (v / d).toLocaleString('en-US', { minimumFractionDigits: auW.finDp, maximumFractionDigits: auW.finDp }) + (AU_FIN_UNIT_SUF[auW.finUnit] || ''); }
function auFmtNetAsp(v) { if (v == null || !isFinite(v)) return '—'; return '$' + v.toLocaleString('en-US', { minimumFractionDigits: auW.finDp, maximumFractionDigits: auW.finDp }); }
function auFinPct(v) { if (v == null || !isFinite(v)) return '<span class="wk">—</span>'; const c = v >= 1 ? 'pos' : (v >= 0.9 ? '' : 'neg'); return `<span class="${c}">${(v * 100).toFixed(auW.finDp)}%</span>`; }
function auYoyPct(v) { if (v == null || !isFinite(v)) return '<span class="wk">—</span>'; return `<span class="${v >= 0 ? 'pos' : 'neg'}">${(v >= 0 ? '+' : '') + (v * 100).toFixed(auW.finDp)}%</span>`; }
function auRate(v) { return v == null || !isFinite(v) ? '—' : (v * 100).toFixed(auW.finDp) + '%'; }
function auSignNetAsp(v) { if (v == null || !isFinite(v)) return '<span class="wk">—</span>'; return `<span class="${v >= 0 ? 'pos' : 'neg'}">${(v >= 0 ? '+' : '') + auFmtNetAsp(v)}</span>`; }
const AU_FIN_COLS = [
  { key: 'rev25', label: '25年收入', fmt: o => auFmtAmt(o.rev25) },
  { key: 'rev26', label: '26年收入', fmt: o => auFmtAmt(o.rev26) },
  { key: 'revYoy', label: '收入同比', fmt: o => auYoyPct(o.revYoy) },
  { key: 'gm25', label: '25年销毛额', sep: true, fmt: o => auFmtAmt(o.gm25) },
  { key: 'gm26', label: '26年销毛额', fmt: o => auFmtAmt(o.gm26) },
  { key: 'gmYoy', label: '销毛额同比', fmt: o => auYoyPct(o.gmYoy) },
  { key: 'gmr25', label: '25年销毛率', sep: true, fmt: o => auRate(o.gmr25) },
  { key: 'gmr26', label: '26年销毛率', fmt: o => auRate(o.gmr26) },
  { key: 'netAsp25', label: '25年净均价', sep: true, fmt: o => auFmtNetAsp(o.netAsp25) },
  { key: 'netAsp26', label: '26年净均价', fmt: o => auFmtNetAsp(o.netAsp26) },
  { key: 'netAspYoy', label: '净均价同比', fmt: o => auSignNetAsp(o.netAspYoy) },
  { key: 'budget', label: '全年预算', sep: true, fmt: o => auFmtAmt(o.budget) },
  { key: 'budgetAttain', label: '预算达成率', fmt: o => auFinPct(o.budgetAttain) },
  { key: 'fc', label: '全年预测', sep: true, fmt: o => auFmtAmt(o.fc) },
  { key: 'fcAttain', label: '全年预测达成率', fmt: o => auFinPct(o.fcAttain) },
];
/* 财务表行 = 默认排序(系列位阶) → 隐藏过滤 → 自定义序。视图与导出都走这一个,永不走样 */
function auFinRows(block, isSeries) {
  let rows = ((block && block.rows) || []).slice();
  if (isSeries) rows.sort((a, b) => { const ra = seriesRank(a.key), rb = seriesRank(b.key); return ra !== rb ? ra - rb : ((b.rev26 || 0) - (a.rev26 || 0)); });
  return auRowsPipeline(rows, auHKey('FIN', isSeries ? 'series' : 'rep'));
}
if (typeof window !== 'undefined') window.auFinRows = auFinRows;
function auFinTable(firstLabel, block, isSeries) {
  if (!block) return '';
  const cols = AU_FIN_COLS;
  const thead = '<tr><th style="width:20px"></th><th class="lft">' + firstLabel + '</th>' + cols.map(c => `<th class="${c.sep ? 'col-sep' : ''}">${c.label}</th>`).join('') + '</tr>';
  const rowHtml = (o, cls) => cls
    ? '<tr class="' + cls + '"><td></td><td class="lft">' + o.key + '</td>' + cols.map(c => `<td class="${c.sep ? 'col-sep' : ''}">${c.fmt(o)}</td>`).join('') + '</tr>'
    : '<tr draggable="true" data-rowkey="' + encodeURIComponent(o.key) + '" title="按住整行拖动调顺序(会记住)">'
      + '<td><button class="row-hide-btn" data-hiderow="' + encodeURIComponent(o.key) + '" title="隐藏此行(不影响合计,标题旁筛选 chip 可恢复)" style="border:none;background:none;color:var(--c-ink-3);cursor:pointer;font-size:11px;padding:0 3px">✕</button></td>'
      + '<td class="lft">' + o.key + '</td>' + cols.map(c => `<td class="${c.sep ? 'col-sep' : ''}">${c.fmt(o)}</td>`).join('') + '</tr>';
  const rows = auFinRows(block, isSeries);
  let body = ''; if (block.total) body += rowHtml(block.total, 'tot');
  body += rows.map(o => rowHtml(o)).join('');
  return '<table class="fa-table"><thead>' + thead + '</thead><tbody>' + body + '</tbody></table>';
}
// 财务调用参数：与经营分析看板同一套单位假设(实际USD/预测MUSD/预算 USD,数量台);产业=LV1 按 AU_INDS 规则命中
const AU_FIN_UNITS = { actual: 'USD', forecast: 'MUSD', budget: 'USD' }, AU_FIN_QTY_UNITS = { actual: '台', forecast: '台', budget: '台' };
// 当前产业对应的 financeProductBoard 分组块:平板=famTablet(lv1==='平板')、音频=famAudio(lv1 含"音频")
function auFinBlock(pb) { return pb ? (auW.industry === 'tablet' ? pb.famTablet : pb.famAudio) : null; }
if (typeof window !== 'undefined') window.auFinBlock = auFinBlock;
// financeOverview().dims(lv1/lv2/lv3/lv4/reps)——全量维度值,只取一次
async function auFinDims() {
  if (auW.finDims) return auW.finDims;
  try { const ov = await api.financeOverview({}); auW.finDims = ((ov || {}).dims) || {}; }
  catch (e) { auW.finDims = {}; }
  return auW.finDims;
}
async function auFinLv1() {
  const k = auW.industry;
  if (auW.finLv1[k] !== undefined) return auW.finLv1[k];
  const dims = await auFinDims();
  auW.finLv1[k] = auPickIndVal(dims.lv1 || [], auCurInd());
  return auW.finLv1[k];
}
// 当前产业下的 LV3 全量清单(产品系列多选的选项池)。不带 lv3 筛选取一次,按产业缓存,
// 之后即使用户选了子集也不会把选项池收窄(否则选完就再也放不回去)。
async function auFinLv3Opts(lv1) {
  const k = auW.industry;
  if (auW.finLv3Opts[k]) return auW.finLv3Opts[k];
  let out = [];
  try {
    const pb = await api.financeProductBoard({ fromM: 1, lv1: [lv1], finUnits: AU_FIN_UNITS, finQtyUnits: AU_FIN_QTY_UNITS });
    const blk = auFinBlock(pb);
    out = ((blk && blk.rows) || []).map(o => o.key);
  } catch (e) { }
  auW.finLv3Opts[k] = out; return out;
}
function renderAuFin() { return auTrack('fin', renderAuFinImpl()); }
async function renderAuFinImpl() {
  const host = $('#auSecFin'); if (!host) return;
  auW.finPb = null; auW.finBlk = null; auW.finRb = null;   // 先清后填:任何早退都不能把上一轮留给导出
  const lab = auIndustryLabel();
  const head = (extra) => '<div class="au-sec-t" id="auFinHead">' + auModChk('fin') + '全年达成进度（产业经营）' + (extra || '') + '</div>';
  if (!state.finMeta) { host.innerHTML = head() + '<div class="au-empty">未导入财务数据(经营分析底表)。到「数据源」挂载后这里自动出表。</div>'; return; }
  const lv1 = await auFinLv1();
  if (!lv1) { host.innerHTML = head() + '<div class="au-empty">财务数据里没找到「' + lab + '」产业(LV1)。</div>'; return; }
  const mSel = `<select id="auFinToM">${['<option value="0">截止最新实际月</option>'].concat(Array.from({ length: 12 }, (_, i) => `<option value="${i + 1}" ${auW.finToM === i + 1 ? 'selected' : ''}>截止${i + 1}月</option>`)).join('')}</select>`;
  const uSel = `<select id="auFinUnit"><option value="USD" ${auW.finUnit === 'USD' ? 'selected' : ''}>USD</option><option value="MUSD" ${auW.finUnit === 'MUSD' ? 'selected' : ''}>MUSD(百万)</option></select>`;
  host.innerHTML = head(`<span class="au-note" id="auFinNote">取数中…</span>`)
    + `<div class="au-toolbar"><label>月份</label>${mSel}<label>金额单位</label>${uSel}</div>`
    + '<div class="au-toolbar" id="auFinFilters"></div><div id="auFinTables"></div>';
  $('#auFinToM').value = String(auW.finToM);
  $('#auFinToM').onchange = e => { auW.finToM = +e.target.value || 0; auStateSave(); renderAuFin(); };
  $('#auFinUnit').onchange = e => { auW.finUnit = e.target.value; auStateSave(); renderAuFin(); };
  // R2 两个筛选的选项池 + 生效值(与选项求交:切产业后上一个产业的选择自然失效,原值仍留在存档里)
  const lv3Opts = await auFinLv3Opts(lv1);
  const dims = await auFinDims(), repOpts = dims.reps || [];
  const selLv3 = (auW.finLv3Sel || []).filter(v => lv3Opts.includes(v));
  const selReps = (auW.finRepSel || []).filter(v => repOpts.includes(v));
  const fbar = $('#auFinFilters');
  if (fbar && lv3Opts.length) fbar.appendChild(makeMultiSelect('产品系列(LV3)', lv3Opts, selLv3, {
    placeholder: '全部系列', onChange: () => { }, onCommit: vals => { auW.finLv3Sel = vals; auStateSave(); renderAuFin(); },
  }));
  if (fbar && repOpts.length) fbar.appendChild(makeMultiSelect('国家组', repOpts, selReps, {
    placeholder: '全部国家组', onChange: () => { }, onCommit: vals => { auW.finRepSel = vals; auStateSave(); renderAuFin(); },
  }));
  const p = { fromM: 1, toM: auW.finToM || undefined, lv1: [lv1], finUnits: AU_FIN_UNITS, finQtyUnits: AU_FIN_QTY_UNITS };
  if (selLv3.length) p.lv3 = selLv3;
  const pb = await api.financeProductBoard(p);
  auW.finPb = pb;
  const blk = auFinBlock(pb);
  auW.finBlk = blk;   // 导出侧直接取「当前产业的那张系列表」,不用再自己判断 famAudio/famTablet
  const box = $('#auFinTables'); if (!box) return;
  if (!pb || pb.error || !blk) { box.innerHTML = '<div class="au-empty">取数失败' + (pb && pb.error ? ':' + pb.error : '') + '</div>'; return; }
  const prog = (pb.toM - pb.fromM + 1) / 12;
  const note = $('#auFinNote'); if (note) note.textContent = `月度刷新-${pb.curYear}-${String(pb.toM).padStart(2, '0')}（预测为${pb.version || '—'}） · ${pb.fromM}~${pb.toM}月实际 · 时间进度 ${(prog * 100).toFixed(0)}%`;
  let html = `<div class="au-sec-t" style="font-size:12px;position:relative">分产品系列(${lab} LV3)`
    + ` <span class="chip au-pick" data-finpick="series" style="cursor:pointer;background:var(--c-brand-soft);color:var(--c-brand);font-size:11px;padding:1px 8px;border-radius:12px">系列 <b>—</b> ▾</span></div><div class="fa-wrap" data-fintbl="series">` + auFinTable('系列', blk, true) + '</div>';
  // 国家组表:financeRepBoard 不支持 lv1 → 用本产业 LV3 名集作为 series 过滤(只读间接筛,零引擎改动);
  // 用户选了产品系列则只传选中的那几个,两张表口径一致。
  const seriesNames = selLv3.length ? selLv3.slice() : (lv3Opts.length ? lv3Opts.slice() : (blk.rows || []).map(o => o.key));
  const rp = { fromM: 1, toM: auW.finToM || undefined, series: seriesNames, finUnits: AU_FIN_UNITS, finQtyUnits: AU_FIN_QTY_UNITS };
  if (selReps.length) rp.reps = selReps;
  const rb = seriesNames.length ? await api.financeRepBoard(rp) : null;
  auW.finRb = rb;
  if (rb && !rb.error && rb.repTable) html += `<div class="au-sec-t" style="font-size:12px;margin-top:14px;position:relative">分国家组(${lab})`
    + ` <span class="chip au-pick" data-finpick="rep" style="cursor:pointer;background:var(--c-brand-soft);color:var(--c-brand);font-size:11px;padding:1px 8px;border-radius:12px">国家组 <b>—</b> ▾</span></div><div class="fa-wrap" data-fintbl="rep">` + auFinTable('国家组', rb.repTable, false) + '</div>';
  box.innerHTML = html;
  /* 隐藏/拖拽/筛选:都在缓存的 blk/rb 上局部重画,零取数零闪屏 */
  const bindFin = (kind, block, isSeries, label2) => {
    const wrap = box.querySelector('[data-fintbl="' + kind + '"]');
    const chipEl = box.querySelector('[data-finpick="' + kind + '"]');
    if (!wrap || !block) return;
    const hkey = auHKey('FIN', isSeries ? 'series' : 'rep');
    const allKeys = () => {
      const ks = ((block.rows || []).map(o => o.key));
      auHiddenListK(hkey).forEach(k => { if (ks.indexOf(k) < 0) ks.push(k); });
      return ks;
    };
    const syncChip = () => { if (chipEl) { const b = chipEl.querySelector('b'); const n = allKeys().length; if (b) b.textContent = (n - auHiddenListK(hkey).length) + '/' + n; } };
    const paint = () => {
      wrap.innerHTML = auFinTable(label2, block, isSeries);
      wrap.querySelectorAll('[data-hiderow]').forEach(bt => bt.onclick = () => {
        auSetHiddenK(hkey, auRH().add(auHiddenListK(hkey), decodeURIComponent(bt.dataset.hiderow)));
        paint(); syncChip();
      });
      auBindRowDrag(wrap, hkey, paint);
    };
    if (chipEl) {
      chipEl.parentElement.style.position = 'relative';
      chipEl.onclick = () => auPickPanel(chipEl.parentElement, chipEl, allKeys, hkey, () => { paint(); syncChip(); });
    }
    paint(); syncChip();
  };
  bindFin('series', blk, true, '系列');
  bindFin('rep', rb && !rb.error ? rb.repTable : null, false, '国家组');
}

/* ============================================================
   M2.5 成本变化(仅平板 · 用户 2026-08-25):Floor FOB 看板的数据,选基准月 A,
   之后各月显示 A±$XX;涨越多底色越接近 rgb(185,28,28),封顶 50% 透明(白底预混)。
   行序/名称与 Floor FOB 看板同一套(sortKeys+displayName),不另起口径。
   ============================================================ */
async function renderAuCost() {
  const host = $('#auSecCost');
  if (!host) return;
  if (auW.industry !== 'tablet') { host.innerHTML = ''; return; }
  const head = t => '<div class="au-sec-t">' + auModChk('cost') + '成本变化（Floor FOB）' + (t || '') + '</div>';
  if (typeof fobEnsureStore !== 'function') { host.innerHTML = head() + '<div class="au-empty">Floor FOB 模块未加载。</div>'; return; }
  let stF;
  try { stF = await fobEnsureStore(); } catch (e) { host.innerHTML = head() + '<div class="au-empty">Floor FOB 数据读取失败。</div>'; return; }
  let mtx = stF.matrix(null, null, '平板');
  if (!mtx.keys.length) mtx = stF.matrix(null, null, null);
  const months = stF.monthsPresent();
  if (!mtx.keys.length || !months.length) {
    host.innerHTML = head() + '<div class="au-empty">Floor FOB 看板还没有数据——到「Floor FOB」页导入刷新后这里自动出热力表。</div>';
    return;
  }
  const D = auLoad();
  let baseM = +(D.costBaseM) || months[0];
  if (months.indexOf(baseM) < 0) baseM = months[0];
  const mSel = '<select id="auCostBase">' + months.map(mo => '<option value="' + mo + '"' + (mo === baseM ? ' selected' : '') + '>' + FobCore.M.label(mo) + '</option>').join('') + '</select>';
  const keys = FobReports.sortKeys(stF, mtx.keys, mtx.cells, months, stF.getSettings().boardOrder || 'series_value', false);
  const cm = AudioWeekly.costChangeModel(mtx.cells, keys, months, baseM, k => stF.displayName(k), mo => FobCore.M.label(mo));
  let h = head('<span class="au-note">基准月 A 的 Floor FOB 为底,之后各月显示 A±$XX;越红=涨越多(封顶半透明Acme红)</span>')
    + '<div class="au-toolbar"><label>基准月 A</label>' + mSel + '<span class="au-note">与 Floor FOB 看板同排序;导出周报自动带上本表</span></div>';
  if (!cm || !cm.rows.length) {
    h += '<div class="au-empty">基准月没有数据。</div>';
  } else {
    h += '<div class="fa-wrap"><table class="fa-table"><thead><tr>' + cm.header.map(x => '<th>' + auEsc(x) + '</th>').join('') + '</tr></thead><tbody>';
    cm.rows.forEach((row, i) => {
      h += '<tr>' + row.map((cell, ci) => {
        const fill = cm.fills[i] && cm.fills[i][ci];
        return '<td style="' + (ci === 0 ? 'text-align:left' : 'text-align:right') + (fill ? ';background:' + fill : '') + '">' + auEsc(cell) + '</td>';
      }).join('') + '</tr>';
    });
    h += '</tbody></table></div>';
  }
  host.innerHTML = h;
  const sel = $('#auCostBase');
  if (sel) sel.onchange = () => { const D2 = auLoad(); D2.costBaseM = +sel.value; auSave(); renderAuCost(); };
}

/* ============================================================
   M3 $0-50 悬赏奖 SI 进展(累计SI=Sell-in;时间进度=自然日/365)
   ============================================================ */
function auAW() { return (typeof window !== 'undefined' && window.AudioWeekly) ? window.AudioWeekly : null; }
/* R3 多级筛选:产品线/Family/系列/产品/型号 五级级联多选(标签沿用旧文案,保住 i18n 词条) */
const AU_BOUNTY_FIELDS = [
  { f: 'line', lab: 'SI产品线', ph: '跟随产业' },
  { f: 'family', lab: 'SI Product Family', ph: '不限' },
  { f: 'series', lab: 'SI产品系列', ph: '不限' },
  { f: 'product', lab: 'SI产品(Product Name)', ph: '全部产品' },
  { f: 'model', lab: 'SI型号(可再收窄)', ph: '不限型号' },
];
const AU_BOUNTY_SELKEY = { line: 'lineSel', family: 'familySel', series: 'seriesSel', product: 'prodSel', model: 'modelSel' };
function auBountySel(B, field) { const v = B[AU_BOUNTY_SELKEY[field]]; return Array.isArray(v) ? v : []; }
async function auEnsureCtryOpts() {
  if (auW.ctryOpts.length || !state.dims.includes('country')) return;
  try { auW.ctryOpts = await api.options('country', {}) || []; } catch (e) { }
}
/* 逐级取可选值 + 求交出生效值。
   - 选项 = api.options(field, 上游已生效的其它筛选)(引擎本身会排除该字段自身的条件);
   - 产业默认线只作基底,用户在同一字段上手选即覆盖它(所以查该字段选项时不带产业条件);
   - product 未手选过(null)且产业=音频 → 落默认产品集 Willow 2/Willow 3/Willow 4。
   返回 {opts:{字段:[]}, eff:{字段:[生效值]}, defaulted:bool} */
async function auBountyResolve(B) {
  const AW = auAW(), ind = auW.indDim[auW.industry];
  const opts = {}, eff = {}; let defaulted = false;
  for (const d of AU_BOUNTY_FIELDS) {
    if (!state.dims.includes(d.f)) continue;
    const base = Object.assign({}, (ind && ind.field !== d.f) ? auLineFilter() : {}, eff);
    let list = [];
    try { list = sortByHier(d.f, await api.options(d.f, base) || []); } catch (e) { }
    opts[d.f] = list;
    let cur = auBountySel(B, d.f).filter(v => list.includes(v));
    if (d.f === 'product' && B.prodSel === null) { cur = (AW && auW.industry === 'audio') ? AW.defaultPick(list) : []; defaulted = true; }
    if (cur.length) eff[d.f] = cur;
  }
  return { opts, eff, defaulted };
}
function renderAuBounty() { return auTrack('bounty', renderAuBountyImpl()); }
async function renderAuBountyImpl() {
  const host = $('#auSecBounty'); if (!host) return;
  auW._bountyExport = null;                                // 先清后填,理由同 renderAuFin
  const D = auLoad(), B = D.bounty, AW = auAW();
  // 悬赏奖按产业:音频周报默认带(用户 2026-08-21 第二轮),平板默认不带
  if (!(D.showBounty && D.showBounty[auW.industry])) { host.innerHTML = ''; return; }
  const head = extra => '<div class="au-sec-t">' + auModChk('bounty') + '入门档覆盖激励 SI 进展' + (extra || '') + '</div>';
  if (!state.dims.length) { host.innerHTML = head() + '<div class="au-empty">请先锚定进销存数据或载入示例。</div>'; return; }
  /* R3 五级筛选:产品线/Family/系列/产品/型号 逐级级联。
     （auBountyOpts 是 R3 之前的两字段版本,重构时删掉了却漏改这两处调用,
       导致 M3 与 M5 一渲染就抛 ReferenceError、整块出不来。现在改用 auBountyResolve。） */
  await auEnsureCtryOpts();
  const RES = await auBountyResolve(B);
  const toDate = B.to || todayStr();
  const prog = AW ? AW.timeProgress(toDate) : null;
  host.innerHTML = head(`<span class="au-note">累计SI=Sell-in(渠道全加) · 截止 ${toDate} · 时间进度 <b>${prog == null ? '—' : Math.round(prog * 100) + '%'}</b>${RES.defaulted ? ' · 产品集=默认规则(Willow 2/Willow 3/Willow 4)' : ' · 产品集=手选'}</span>`)
    + '<div class="au-toolbar" id="auBountyBar"></div>'
    + '<div class="fa-wrap" id="auBountyTable">取数中…</div>'
    + '<button class="btn au-add" id="auBountyAdd">＋加国家行</button>';
  // 工具条:五级产品筛选 + 时间范围。选了上游会自动收窄下游的可选值(auBountyResolve 逐级取 options)
  const bar = $('#auBountyBar');
  AU_BOUNTY_FIELDS.forEach(d => {
    const list = RES.opts[d.f] || [];
    if (!list.length) return;
    const cur = (RES.eff[d.f] || []).filter(v => list.includes(v));
    bar.appendChild(makeMultiSelect(d.lab, list, cur, {
      placeholder: d.ph, onChange: () => { },
      onCommit: vals => { B[AU_BOUNTY_SELKEY[d.f]] = vals; auSave(); renderAuBounty(); },
    }));
  });
  const dates = document.createElement('div');
  dates.innerHTML = `<label>SI时间范围</label> <input type="date" id="auBFrom" value="${auEsc(B.from)}"> ~ <input type="date" id="auBTo" value="${auEsc(B.to)}" title="留空=今天">`;
  dates.style.cssText = 'display:flex;align-items:center;gap:4px'; bar.appendChild(dates);
  $('#auBFrom').onchange = e => { B.from = e.target.value || '2026-01-01'; auSave(); renderAuBounty(); };
  $('#auBTo').onchange = e => { B.to = e.target.value; auSave(); renderAuBounty(); };
  $('#auBountyAdd').onclick = () => { B.rows.push({ country: '', space: null, share: null, target: null }); auSave(); renderAuBounty(); };
  // 取数:按国家堆叠的 Sell-in 月序列(自设区间),求和成 各国累计SI
  const filters = Object.assign({}, auLineFilter(), RES.eff);
  let siBy = {}, totalAll = 0;
  try {
    const q = await api.query({ metric: 'sellIn', gran: 'month', stackDim: 'country', filters, from: B.from || undefined, to: B.to || undefined });
    for (const name of Object.keys(q.data || {})) {
      let t = 0; const row = q.data[name]; for (const b of (q.buckets || [])) t += row[b] || 0;
      siBy[name] = Math.round(t); totalAll += t;
    }
    totalAll = Math.round(totalAll);
  } catch (e) { $('#auBountyTable').innerHTML = '<div class="au-empty">SI 取数失败:' + e.message + '</div>'; return; }
  // 表:手工列(空间/份额/目标)可编辑,自动列(累计SI/达成率)只读
  const R = AW ? AW.bountyRows(B.rows, siBy, totalAll) : { rows: [], total: null };
  const fmtI = v => v == null || v === '' ? '—' : Math.round(+v).toLocaleString('en-US');
  const pctS = v => v == null ? '—' : (v * 100).toFixed(0) + '%';
  // 一键导出用快照(每次渲染刷新;导出瞬间即定格)
  auW._bountyExport = {
    note: `累计SI=Sell-in · ${B.from || '2026-01-01'}~${toDate} · 时间进度 ${prog == null ? '—' : Math.round(prog * 100) + '%'}`,
    header: ['国家', '大盘年空间', '目标份额', 'SI目标', '26年累计SI', 'SI达成率'],
    rows: R.rows.map(r => [r.country, fmtI(r.space), r.share == null ? '—' : (r.share * 100).toFixed(0) + '%', fmtI(r.target), fmtI(r.cum), r.attain == null ? '—' : (r.attain * 100).toFixed(0) + '%'])
      .concat(R.total ? [['合计', fmtI(R.total.space), pctS(R.total.share), fmtI(R.total.target), fmtI(R.total.cum), R.total.attain == null ? '—' : (R.total.attain * 100).toFixed(0) + '%']] : []),
  };
  const attCell = v => v == null ? '<span class="wk">—</span>' : `<span class="${prog != null && v >= prog ? 'pos' : 'neg'}">${(v * 100).toFixed(0)}%</span>`;
  const ctryList = auW.ctryOpts.concat(['拉美其他']);
  const rowHtml = (r, i) => `<tr>
    <td style="width:110px"><input list="auCtryDl" data-i="${i}" data-k="country" value="${auEsc(r.country)}" placeholder="国家"></td>
    <td style="width:110px"><input type="number" data-i="${i}" data-k="space" value="${r.space == null ? '' : r.space}" placeholder="手工维护"></td>
    <td style="width:80px"><input type="number" step="0.1" data-i="${i}" data-k="share" value="${r.share == null ? '' : Math.round(r.share * 1000) / 10}" placeholder="%"></td>
    <td style="width:110px"><input type="number" data-i="${i}" data-k="target" value="${r.target == null ? '' : r.target}" placeholder="手工维护"></td>
    <td class="au-ro">${fmtI(r.cum)}</td>
    <td class="au-ro">${attCell(r.attain)}</td>
    <td style="width:24px"><button class="au-del" data-del="${i}">✕</button></td></tr>`;
  const T = R.total;
  $('#auBountyTable').innerHTML = `<datalist id="auCtryDl">${ctryList.map(c => `<option value="${auEsc(c)}">`).join('')}</datalist>`
    + '<table class="au-edit"><thead><tr><th>国家</th><th>大盘年空间(手工)</th><th>目标份额%(手工)</th><th>SI目标(手工)</th><th>26年累计SI(自动)</th><th>SI达成率(自动)</th><th></th></tr></thead><tbody>'
    + R.rows.map(rowHtml).join('')
    + (T ? `<tr class="au-total"><td>合计</td><td class="au-ro">${fmtI(T.space)}</td><td class="au-ro">${pctS(T.share)}</td><td class="au-ro">${fmtI(T.target)}</td><td class="au-ro">${fmtI(T.cum)}</td><td class="au-ro">${attCell(T.attain)}</td><td></td></tr>` : '')
    + '</tbody></table>';
  $('#auBountyTable').querySelectorAll('input[data-k]').forEach(el => {
    el.onchange = () => {
      const i = +el.dataset.i, k = el.dataset.k, r = B.rows[i]; if (!r) return;
      if (k === 'country') r.country = el.value.trim();
      else if (k === 'share') r.share = el.value === '' ? null : (+el.value) / 100;
      else r[k] = el.value === '' ? null : +el.value;
      auSave(); renderAuBounty();
    };
  });
  $('#auBountyTable').querySelectorAll('[data-del]').forEach(b => b.onclick = () => { B.rows.splice(+b.dataset.del, 1); auSave(); renderAuBounty(); });
}

/* ============================================================
   M5 产品维度:自定义标题 + 可加国家的国家块(port 自 country-view,自包含副本)
   ============================================================ */
/* WoW:涨=红↑ 跌=绿↓(用户 2026-08-25 明确要红涨绿跌);0/空 不加箭头 */
function auWowCell(v) {
  if (v == null || !isFinite(v)) return '<span class="wk">—</span>';
  const pct = (v * 100).toFixed(0) + '%';
  if (v > 0) return '<span style="color:#C00000;font-weight:600;white-space:nowrap">↑+' + pct + '</span>';
  if (v < 0) return '<span style="color:#1E7E34;font-weight:600;white-space:nowrap">↓' + pct + '</span>';
  return '<span>0%</span>';
}
/* DOS:沿用色点,超标(渠道>120/全流程>200)数字再红加粗 */
function auDosCell(v, kind) {
  const base = dosCell(v, kind);
  const over = v != null && isFinite(v) && (kind === 'flow' ? v > 200 : v > 120);
  return over ? '<span style="color:#C00000;font-weight:700;white-space:nowrap">' + base + '</span>' : base;
}
function auCbColumns(r, dimOverride) {
  const dim = dimOverride || auW.cb.dim;
  const cyy = r.curYear % 100, py = r.prevYear % 100, wl = r.weekLabels || [];
  const fcell = v => r.hasFlow ? numCell(v) : '<span class="wk">—</span>';
  const cols = [];
  const showSeries = (dim === 'model' && state.dims.includes('line'));
  // 同期/同比收进合计行只对 SKU 级维度有意义；系列/国家组表全行都显示
  const skuLevel = (dim === 'product' || dim === 'model');
  if (showSeries) cols.push({ key: '__line', label: 'Product Series', cell: o => o.line || '' });
  cols.push({ key: 'key', label: DIM_LABEL[dim] || dim, cell: o => o.key });
  /* 平板产品/型号表:产品名后加 Product Series 列(用户 2026-08-25:不要只写
     Acme Maple,也要写 Vantor6 这样的系列名)。model 维已有 __line 列则不重复 */
  if (skuLevel && !showSeries && typeof auW !== 'undefined' && auW.industry === 'tablet' && state.dims.includes('series'))
    cols.push({ key: '__series', label: 'Product Series', cell: o => o.series || '' });
  cols.push({ key: 'cumCur', label: cyy + '累计SO', cell: o => numCell(o.cumCur) });
  cols.push({ key: 'cumPrev', label: py + '同期SO总', totalOnly: skuLevel, cell: o => numCell(o.cumPrev) });
  cols.push({ key: 'yoy', label: 'SO同比', totalOnly: skuLevel, cell: o => pctCell(o.yoy) });
  cols.push({ key: 'siCur', label: cyy + '累计SI', sep: true, cell: o => numCell(o.siCur) });
  cols.push({ key: 'siPrev', label: py + '同期SI总', totalOnly: skuLevel, cell: o => numCell(o.siPrev) });
  cols.push({ key: 'siYoy', label: 'SI同比', totalOnly: skuLevel, cell: o => pctCell(o.siYoy) });
  wl.forEach((w, i) => cols.push({ key: 'w' + i, label: w, wk: true, sep: i === 0, cell: o => `<span class="wk">${numCell(o.weekly[i])}</span>` }));
  cols.push({ key: 'wow', label: 'WoW%', cell: o => auWowCell(o.wow) });
  cols.push({ key: 'inv', label: '库存', sep: true, cell: o => numCell(o.inv) });
  cols.push({ key: 'dos', label: 'DOS', cell: o => auDosCell(o.dos, 'channel') });
  if (r.hasFlow) {
    cols.push({ key: 'flowInv', label: '全流程库存', sep: true, cell: o => fcell(o.flowInv) });
    cols.push({ key: 'flowDos', label: '全流程DOS', cell: o => auDosCell(o.flowDos, 'flow') });
    cols.push({ key: 'dcfdc', label: '国家仓+FDC', cell: o => fcell(o.dcfdc) });
  }
  return cols;
}
// 默认排序(与国家看板 fallback 一致):型号维度按系列归并再累计SO;产品维度按累计SO 高→低
function auCbSortRows(r, cols) {
  const rows = (r && r.rows || []).slice();
  const showSeries = cols.some(c => c.key === '__line');
  if (showSeries) rows.sort((a, b) => { const ra = seriesRank(a.line), rb = seriesRank(b.line); if (ra !== rb) return ra - rb; if ((a.line || '') !== (b.line || '')) return String(a.line).localeCompare(String(b.line), 'zh'); return b.cumCur - a.cumCur; });
  else rows.sort((a, b) => b.cumCur - a.cumCur);
  return rows;
}
function auRH() { return (typeof window !== 'undefined' && window.RowHide) ? window.RowHide : require('../row-hide-core.js'); }
function auHiddenAll() { try { return JSON.parse(localStorage.getItem(AU_HIDE_LS)) || {}; } catch (e) { return {}; } }
/* 隐藏行的存储键一律带产业前缀。历史键硬编码 'audio|' 开头(两产业共用一份,平板下藏的行
   会串到音频)——恰好与音频产业的新键同形,旧数据自然归音频、平板拿到干净一页,无需迁移。
   slot: M5 用国家名;M2 系列/国家组表用 'M2'(第三段 dim 区分 family/cluster)。 */
function auHKey(slot, dim) { return auW.industry + '|' + slot + '|' + (dim || auW.cb.dim); }
function auHiddenListK(key) { return auHiddenAll()[key] || []; }
function auSetHiddenK(key, arr) { const all = auHiddenAll(); if (arr && arr.length) all[key] = arr; else delete all[key]; try { localStorage.setItem(AU_HIDE_LS, JSON.stringify(all)); } catch (e) { } }
function auHiddenKey(v) { return auHKey(v); }
function auHiddenList(v) { return auHiddenListK(auHiddenKey(v)); }
function auSetHidden(v, arr) { auSetHiddenK(auHiddenKey(v), arr); }
/* 行自定义顺序(用户 2026-08-24):拖拽后持久化,重启不丢;新品不在存档里 → append 尾部必显示。
   键与隐藏共用同一字符串(auHKey),存在独立的 AU_ORDER_LS 桶里互不干扰。 */
const AU_ORDER_LS = 'sb.audio.roworder';
function auOrderAll() { try { return JSON.parse(localStorage.getItem(AU_ORDER_LS)) || {}; } catch (e) { return {}; } }
function auOrderGet(key) { return auOrderAll()[key] || []; }
function auOrderSet(key, arr) { const all = auOrderAll(); if (arr && arr.length) all[key] = arr; else delete all[key]; try { localStorage.setItem(AU_ORDER_LS, JSON.stringify(all)); } catch (e) { } }
function auRO() { return (typeof window !== 'undefined' && window.RowOrder) ? window.RowOrder : require('../row-order-core.js'); }
/* 统一的「隐藏+自定义序」行管线:所有表(视图与导出)都走这一个函数,保证两边永远同序。
   rows: [{key,...}];返回过滤+重排后的新数组;合计行不进来(口径不动)。 */
function auRowsPipeline(rows, hkey) {
  if (!hkey) return (rows || []).slice();
  let out = auRH().visible(rows || [], auHiddenListK(hkey));
  const km = {}; out.forEach(o => { km[o.key] = o; });
  return auRO().apply(out.map(o => o.key), auOrderGet(hkey)).map(k => km[k]);
}
if (typeof window !== 'undefined') window.auRowsPipeline = auRowsPipeline;
/* 整行拖拽:drop 时把「当前显示序」的移动结果整体存档(隐藏行不在其中,恢复后 append 尾部) */
function auBindRowDrag(scopeEl, orderKey, repaint) {
  const trs = scopeEl.querySelectorAll('tr[data-rowkey]');
  let drag = null;
  trs.forEach(tr => {
    tr.ondragstart = e => { drag = tr.dataset.rowkey; try { e.dataTransfer.effectAllowed = 'move'; } catch (_) { } };
    tr.ondragover = e => e.preventDefault();
    tr.ondrop = e => {
      e.preventDefault();
      if (drag == null) return;
      const keys = [...scopeEl.querySelectorAll('tr[data-rowkey]')].map(x => x.dataset.rowkey);
      const from = keys.indexOf(drag), to = keys.indexOf(tr.dataset.rowkey);
      drag = null;
      if (from < 0 || to < 0 || from === to) return;
      auOrderSet(orderKey, auRO().move(keys, from, to).map(decodeURIComponent));
      repaint();
    };
  });
}

/* 勾选面板(M2 与 M5 共用):checked=显示,去勾=隐藏,全走 localStorage 的 hkey,重启不丢。
   新出现的行不在隐藏名单里 → 默认显示,所以「以后新增产品」自动进表。 */
function auPickPanel(anchor, chip, allKeysFn, hkey, onChange) {
  let p = anchor.querySelector('.au-pick-panel'); if (p) { p.remove(); return; }
  p = document.createElement('div'); p.className = 'au-pick-panel';
  p.style.cssText = 'position:absolute;top:calc(100% - 2px);left:' + Math.max(8, chip.offsetLeft) + 'px;z-index:60;background:var(--c-bg-elev);border:1px solid var(--c-line);border-radius:8px;box-shadow:0 10px 30px rgba(0,0,0,.14);padding:8px 10px;max-height:280px;overflow:auto;min-width:220px';
  const hid0 = auHiddenListK(hkey);
  allKeysFn().forEach(k => {
    const row = document.createElement('label'); row.style.cssText = 'display:flex;align-items:center;gap:8px;padding:2px 0;font-size:12px;color:var(--c-ink-1);cursor:pointer';
    const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = hid0.indexOf(k) < 0;
    cb.onchange = () => { auSetHiddenK(hkey, cb.checked ? auRH().remove(auHiddenListK(hkey), k) : auRH().add(auHiddenListK(hkey), k)); onChange(); };
    const nm = document.createElement('span'); nm.textContent = k; nm.style.flex = '1';
    row.appendChild(cb); row.appendChild(nm); p.appendChild(row);
  });
  const all = document.createElement('button'); all.textContent = '全部显示'; all.className = 'btn'; all.style.cssText = 'margin-top:6px;padding:2px 10px;font-size:11px;width:100%';
  all.onclick = () => { auSetHiddenK(hkey, []); onChange(); p.querySelectorAll('input').forEach(c => { c.checked = true; }); };
  p.appendChild(all); anchor.appendChild(p);
}
function auCbVisibleRows(v, r, cols) { return auRH().visible(auCbSortRows(r, cols), auHiddenList(v)); }
function auCbTableHtml(v, r) {
  const cols = auCbColumns(r);
  const showSeries = cols.some(c => c.key === '__line');
  const rows = auRowsPipeline(auCbSortRows(r, cols), auHiddenKey(v));
  const thead = '<tr><th style="width:20px"></th>' + cols.map(c => `<th class="${c.sep ? 'col-sep' : ''}${c.wk ? ' wk' : ''}">${c.label}</th>`).join('') + '</tr>';
  let body = '', trAttr = '';
  for (let i = 0; i < rows.length; i++) {
    const o = rows[i];
    let tds = `<td><button class="row-hide-btn" data-hiderow="${encodeURIComponent(o.key)}" title="隐藏此行(不影响合计,卡片头「产品」chip 可恢复)" style="border:none;background:none;color:var(--c-ink-3);cursor:pointer;font-size:11px;padding:0 3px">✕</button></td>`;
    trAttr = ` draggable="true" data-rowkey="${encodeURIComponent(o.key)}" title="按住整行拖动调顺序(会记住)"`;
    cols.forEach(c => {
      if (c.key === '__line' && showSeries) {
        if (i > 0 && (rows[i - 1].line || '') === (o.line || '')) return;
        let span = 1; while (i + span < rows.length && (rows[i + span].line || '') === (o.line || '')) span++;
        tds += `<td class="col-sep" rowspan="${span}" style="vertical-align:middle;font-weight:600;background:var(--c-bg-sunken)">${o.line || ''}</td>`;
      } else { const cv = c.totalOnly ? '<span class="wk">—</span>' : c.cell(o); tds += `<td class="${c.sep ? 'col-sep' : ''}${c.wk ? ' wk' : ''}">${cv}</td>`; }
    });
    body += '<tr' + trAttr + '>' + tds + '</tr>';
    trAttr = '';
  }
  if (r.total) { let tds = '<td></td>'; cols.forEach(c => { if (c.key === '__line') tds += '<td class="col-sep"></td>'; else tds += `<td class="${c.sep ? 'col-sep' : ''}">${c.key === 'key' ? '合计' : c.cell(r.total)}</td>`; }); body += '<tr class="total">' + tds + '</tr>'; }
  return thead + body;
}
/* 只重画某一国的卡片：用 auW.cbLast 里缓存的 report 结果原地替换 DOM。
   隐藏/恢复行走这里——原来每点一次 ✕ 就 renderAuCountry() 整段重取数,
   六个国家×report 全部重跑,闪一次屏(用户 2026-08-21 抱怨的就是这个)。 */
function auRepaintCbCard(v) {
  const hit = (auW.cbLast || []).find(function (x) { return x.v === v; });
  const list = $('#auCbList');
  if (!hit || !list) { renderAuCountry(); return; }
  const oldCard = list.querySelector('.cb-card[data-v="' + (window.CSS && CSS.escape ? CSS.escape(v) : v) + '"]');
  const fresh = auRenderCbCard(v, hit.r);
  if (oldCard) { oldCard.replaceWith(fresh); auApplyZoom(); }
  else renderAuCountry();
}

function auRenderCbCard(v, r) {
  /* 产品管理器(用户 2026-08-24):卡片头「产品 n/N ▾」勾选面板 = 这一国要展示的产品版本,
     按 产业|国家|拆分维度 存 localStorage,重启不丢;新品出量后自动出现在清单并默认显示。
     行内 ✕ 是快捷隐藏,与面板同一份存储。切换显隐只重画本卡表体,零取数零闪屏。 */
  const card = document.createElement('div'); card.className = 'cb-card'; card.dataset.v = v;
  const head = document.createElement('div'); head.className = 'cb-head'; head.style.position = 'relative';
  const wrapEl = document.createElement('div'); wrapEl.className = 'cb-table-wrap';
  const tbl = document.createElement('table'); tbl.className = 'rep-table'; wrapEl.appendChild(tbl);
  const t = r.total || {}; const cyy = r.curYear % 100;
  const allKeys = () => {
    const ks = auCbSortRows(r, auCbColumns(r)).map(o => o.key);
    auHiddenList(v).forEach(k => { if (ks.indexOf(k) < 0) ks.push(k); });   // 已隐藏但本期无数据的也列出来,能恢复
    return ks;
  };
  const syncChip = () => { const bEl = head.querySelector('.au-pick b'); const n = allKeys().length; if (bEl) bEl.textContent = (n - auHiddenList(v).length) + '/' + n; };
  const paintTable = () => {
    tbl.innerHTML = auCbTableHtml(v, r);
    tbl.className = 'rep-table' + (tbl.querySelector('td[rowspan]') ? '' : ' has-hidecol');   // 带 ✕ 列：钉住第 2 列（维度名）；系列归并 rowspan 时不钉
    wrapEl.querySelectorAll('[data-hiderow]').forEach(bt => bt.onclick = () => {
      auSetHidden(v, auRH().add(auHiddenList(v), decodeURIComponent(bt.dataset.hiderow)));
      paintTable(); syncChip();
    });
    auBindRowDrag(wrapEl, auHiddenKey(v), paintTable);
  };
  const n0 = allKeys().length;
  head.innerHTML = `<span class="nm">${v}</span>`
    + `<span class="chip">${cyy}累计SO <b>${numCell(t.cumCur)}</b></span>`
    + `<span class="chip">同比 <b class="${t.yoy == null ? '' : (t.yoy >= 0 ? 'pos' : 'neg')}">${t.yoy == null ? '—' : (t.yoy * 100).toFixed(0) + '%'}</b></span>`
    + `<span class="chip">库存 <b>${numCell(t.inv)}</b></span>`
    + `<span class="chip">DOS <b>${t.dos == null ? '—' : t.dos}</b></span>`
    + `<span class="chip au-pick" style="cursor:pointer;background:var(--c-brand-soft);color:var(--c-brand)" title="勾选这一国要展示的产品,去勾=隐藏;选择按国家保存,重启不丢">产品 <b>${n0 - auHiddenList(v).length}/${n0}</b> ▾</span>`
    + `<span class="fa-exp"><button data-ex="xlsx">📊 Excel</button><button data-ex="png">🖼 图片</button><button data-ex="rm" title="从周报移除此国家">移除</button></span>`;
  head.querySelectorAll('.fa-exp button').forEach(btn => btn.onclick = () => {
    if (btn.dataset.ex === 'xlsx') auExportCbXlsx(v, r);
    else if (btn.dataset.ex === 'png') auExportCbPng(v, r);
    else { const D = auLoad(); D.countries = D.countries.filter(c => c !== v); auSave(); renderAuCountry(); }
  });
  const chip = head.querySelector('.au-pick');
  chip.onclick = () => auPickPanel(head, chip, allKeys, auHiddenKey(v), () => { paintTable(); syncChip(); });
  paintTable();
  card.appendChild(head); card.appendChild(wrapEl);
  return card;
}
async function auExportCbXlsx(v, r) {
  const cols = auCbColumns(r); const rows = auCbVisibleRows(v, r, cols);
  const strip = h => String(h).replace(/<[^>]*>/g, '');
  const aoa = [cols.map(c => c.label)];
  rows.forEach(o => aoa.push(cols.map(c => c.totalOnly ? '' : strip(c.cell(o)).replace(/,/g, ''))));
  if (r.total) aoa.push(cols.map(c => c.key === 'key' ? '合计' : (c.key === '__line' ? '' : strip(c.cell(r.total)).replace(/,/g, ''))));
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), String(v).slice(0, 28));
  const b64 = XLSX.write(wb, { bookType: 'xlsx', type: 'base64' });
  // 文件名跟随当前产业(R1 加产业切换时这三处漏改了,切到平板导出的还叫「音频周报」)
  const res = await api.saveFile(auIndustryLabel() + '周报_' + String(v).replace(/[\\/:*?"<>|]/g, '_') + '_' + todayStr() + '.xlsx', b64, 'xlsx'); if (res && res.path) toast('已导出', 'ok');
}
async function auExportCbPng(v, r) {
  const cols = auCbColumns(r); const rows = auCbVisibleRows(v, r, cols);
  const header = cols.map(c => c.label);
  const body = rows.map(o => ({ cells: cols.map(c => c.totalOnly ? { t: '—', c: 'wk' } : cellPlain(c.cell(o))) }));
  if (r.total) body.push({ tot: true, cells: cols.map(c => c.key === '__line' ? { t: '' } : (c.key === 'key' ? { t: '合计' } : cellPlain(c.cell(r.total)))) });
  const b64 = drawTablePNG(v + ' · ' + auIndustryLabel() + ' · ' + (DIM_LABEL[auW.cb.dim] || auW.cb.dim) + '明细', header, body);
  const res = await api.saveFile(auIndustryLabel() + '周报_' + String(v).replace(/[\\/:*?"<>|]/g, '_') + '_' + todayStr() + '.png', b64, 'png'); if (res && res.path) toast('已导出图片', 'ok');
}
function renderAuCountry() { return auTrack('cb', renderAuCountryImpl()); }
async function renderAuCountryImpl() {
  const host = $('#auSecCountry'); if (!host) return;
  auW.cbLast = [];                                         // 先清后填,理由同 renderAuFin
  const D = auLoad(), T = D.title;
  const head = '<div class="au-sec-t">' + auModChk('country') + 'M5 · 产品维度<span class="au-note">标题可自己写(字号/加粗可调) · 按国家逐块看产品销量(口径同国家看板;跟随当前产业:' + auIndustryLabel() + ',范围跟随上方筛选) · Ctrl+滚轮缩放</span></div>';
  if (!state.dims.length) { host.innerHTML = head + '<div class="au-empty">请先锚定进销存数据或载入示例。</div>'; return; }
  await auDetectIndustryDim(auW.industry); await auEnsureCtryOpts();
  host.innerHTML = head
    + `<div class="au-toolbar"><button class="btn" id="auTBold" style="${T.bold ? 'border-color:var(--c-brand);color:var(--c-brand)' : ''}">B 加粗</button>`
    + `<label>字号</label><select id="auTSize">${[12, 13, 14, 15, 16, 18, 20, 22, 26].map(s => `<option value="${s}" ${T.size === s ? 'selected' : ''}>${s}px</option>`).join('')}</select></div>`
    + `<div class="au-title-wrap"><div class="au-title-edit" id="auTitleEdit" contenteditable="true" spellcheck="false" style="font-size:${T.size}px;font-weight:${T.bold ? 700 : 400}">${auEsc(T.text)}</div></div>`
    + '<div class="au-toolbar" id="auCbBar"></div>'
    + '<div class="cb-list" id="auCbList"></div>';
  // 标题编辑(纯文本;粘贴降纯文本)
  const ed = $('#auTitleEdit');
  ed.oninput = () => { T.text = ed.innerText; auSave(); };
  ed.onpaste = e => { e.preventDefault(); document.execCommand('insertText', false, (e.clipboardData || window.clipboardData).getData('text')); };
  $('#auTBold').onclick = () => { T.bold = !T.bold; auSave(); renderAuCountry(); };
  $('#auTSize').onchange = e => { T.size = +e.target.value || 15; auSave(); renderAuCountry(); };
  // 工具条:添加国家 + 拆分维度 + 周范围
  const bar = $('#auCbBar');
  if (auW.ctryOpts.length) bar.appendChild(makeMultiSelect('＋添加国家', auW.ctryOpts, (D.countries || []).filter(c => auW.ctryOpts.includes(c)), {
    placeholder: '选择要展示的国家', onChange: () => { }, onCommit: vals => { D.countries = vals; auSave(); renderAuCountry(); },
  }));
  const dimFld = document.createElement('div'); dimFld.style.cssText = 'display:flex;align-items:center;gap:4px';
  dimFld.innerHTML = `<label>拆分</label><select id="auCbDim"><option value="product" ${auW.cb.dim === 'product' ? 'selected' : ''}>产品</option><option value="model" ${auW.cb.dim === 'model' ? 'selected' : ''}>产品型号</option></select>`;
  bar.appendChild(dimFld);
  $('#auCbDim').onchange = e => { auW.cb.dim = e.target.value; auStateSave(); renderAuCountry(); };
  const wkFld = document.createElement('div'); wkFld.style.cssText = 'display:flex;align-items:center;gap:4px';
  wkFld.innerHTML = '<label>周范围</label><span id="auCbWeekRange" style="display:inline-flex;gap:4px;align-items:center"></span>';
  bar.appendChild(wkFld);
  renderWeekRange('auCbWeekRange', auW.cb, () => { auStateSave(); renderAuCountry(); });
  // 缩放:Ctrl+滚轮直接缩放(用户 2026-08-24:别让我点按钮);点百分比一键回 100%
  const zmFld = document.createElement('div'); zmFld.style.cssText = 'display:flex;align-items:center;gap:4px';
  zmFld.innerHTML = '<label>缩放</label>'
    + '<button class="btn" id="auZoomVal" title="Ctrl+鼠标滚轮缩放;点击恢复 100%" style="padding:1px 10px;font-size:12px;min-width:46px">' + Math.round(auW.cbZoom * 100) + '%</button>'
    + '<span class="au-note">Ctrl+滚轮</span>';
  bar.appendChild(zmFld);
  $('#auZoomVal').onclick = () => auSetZoom(1);
  // 国家块
  const list = $('#auCbList');
  auBindZoomWheel(list);
  const ctrys = (D.countries || []).filter(c => auW.ctryOpts.includes(c));
  if (!ctrys.length) { list.innerHTML = '<div class="au-empty">用上方「＋添加国家」选择要展示的国家(每国一块,格式同国家看板)。</div>'; return; }
  const token = ++auW.token;
  const reps = await Promise.all(ctrys.map(v => {
    const f = Object.assign({}, auScopeFilters(), { country: [v] });
    return api.report({ groupDim: auW.cb.dim, weeks: auW.cb.weeks, fromW: auW.cb.fromW, toW: auW.cb.toW, filters: f }).then(r => ({ v, r }));
  }));
  if (token !== auW.token) return;
  auW.cbLast = reps;
  list.innerHTML = '';
  reps.forEach(({ v, r }) => {
    // 每国先一段叙述(邮件版式:文字在图前),芯片 scope=该国
    const nar = document.createElement('div');
    nar.dataset.cbNar = v;
    list.appendChild(nar);
    auMountNar(nar, null, 'country', v);
    list.appendChild(auRenderCbCard(v, r));
  });
  auApplyZoom();   // 重绘后把已保存的缩放重新贴上
  auChipsRefresh();
}

/* ============================================================
   M6 新品进展:可增删自由区块(小标题+富文本+附件),块可上下移
   附件默认拷进 App 数据目录(userData/audio-attachments,随周报走;main 纯新增 IPC)
   ============================================================ */
function renderAuBlocks() {
  const host = $('#auSecBlocks'); if (!host) return;
  const D = auLoad(); if (!Array.isArray(D.blocks)) D.blocks = [];
  const blockHtml = (k, i) => `
    <div style="border:1px solid var(--c-line);border-radius:10px;padding:10px 14px;margin:8px 0;background:var(--c-bg-elev)">
      <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px">
        <input data-i="${i}" data-k="title" value="${auEsc(k.title)}" placeholder="小标题(如:Willow-5 上市方案)" style="flex:1;font-weight:700;font-size:13px;border:1px solid transparent;background:transparent;color:var(--c-ink-1);padding:3px 6px;border-radius:4px">
        <button class="btn" data-up="${i}" title="上移" style="padding:1px 8px">↑</button>
        <button class="btn" data-dn="${i}" title="下移" style="padding:1px 8px">↓</button>
        <button class="au-del" data-del="${i}" title="删除此块">✕</button>
      </div>
      <div class="au-title-edit" data-i="${i}" data-k="text" contenteditable="true" spellcheck="false" style="font-size:12px;min-height:44px">${auEsc(k.text)}</div>
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:6px">
        <button class="btn" data-att="${i}" style="padding:2px 10px;font-size:11px">📎 添加附件</button>
        ${(k.atts || []).map((a, j) => `<span class="chip" style="cursor:pointer" data-open="${i}:${j}" title="点击打开(已拷入App数据目录)">${auEsc(a.name)} <b data-attdel="${i}:${j}" style="color:var(--c-brand);cursor:pointer">✕</b></span>`).join('')}
      </div>
    </div>`;
  host.innerHTML = '<div class="au-sec-t">M6 · 新品进展<span class="au-note">自由区块:标题+正文+附件,可上下移;附件自动拷入 App 数据目录随周报保存</span></div>'
    + (D.blocks.length ? D.blocks.map(blockHtml).join('') : '<div class="au-empty">暂无内容,点下方「＋加一块」放新品 PPT/上市方案等</div>')
    + '<button class="btn au-add" id="auBlockAdd">＋加一块</button>';
  host.querySelectorAll('input[data-k="title"]').forEach(el => el.onchange = () => { const b = D.blocks[+el.dataset.i]; if (b) { b.title = el.value; auSave(); } });
  host.querySelectorAll('[data-k="text"]').forEach(el => {
    el.oninput = () => { const b = D.blocks[+el.dataset.i]; if (b) { b.text = el.innerText; auSave(); } };
    el.onpaste = e => { e.preventDefault(); document.execCommand('insertText', false, (e.clipboardData || window.clipboardData).getData('text')); };
  });
  host.querySelectorAll('[data-del]').forEach(b => b.onclick = () => { D.blocks.splice(+b.dataset.del, 1); auSave(); renderAuBlocks(); });
  host.querySelectorAll('[data-up]').forEach(b => b.onclick = () => { const i = +b.dataset.up; if (i > 0) { const t = D.blocks[i - 1]; D.blocks[i - 1] = D.blocks[i]; D.blocks[i] = t; auSave(); renderAuBlocks(); } });
  host.querySelectorAll('[data-dn]').forEach(b => b.onclick = () => { const i = +b.dataset.dn; if (i < D.blocks.length - 1) { const t = D.blocks[i + 1]; D.blocks[i + 1] = D.blocks[i]; D.blocks[i] = t; auSave(); renderAuBlocks(); } });
  host.querySelectorAll('[data-att]').forEach(b => b.onclick = async () => {
    const i = +b.dataset.att; const blk = D.blocks[i]; if (!blk) return;
    const r = await api.audioAttachPick();
    if (r && r.file) { (blk.atts = blk.atts || []).push({ name: r.name, file: r.file }); auSave(); renderAuBlocks(); }
    else if (r && r.error) toast('附件添加失败:' + r.error, 'err');
  });
  host.querySelectorAll('[data-open]').forEach(el => el.onclick = e => {
    if (e.target.dataset.attdel) return;
    const [i, j] = el.dataset.open.split(':').map(Number); const a = ((D.blocks[i] || {}).atts || [])[j];
    if (a) api.audioAttachOpen(a.file);
  });
  host.querySelectorAll('[data-attdel]').forEach(el => el.onclick = () => {
    const [i, j] = el.dataset.attdel.split(':').map(Number);
    const blk = D.blocks[i]; if (blk && blk.atts) { blk.atts.splice(j, 1); auSave(); renderAuBlocks(); }
  });
  $('#auBlockAdd').onclick = () => { D.blocks.push({ title: '', text: '', atts: [] }); auSave(); renderAuBlocks(); };
}

// Node 冒烟需要:文件可被 require 而不执行任何 DOM 逻辑(全部函数定义,顶层零副作用)
if (typeof module !== 'undefined' && module.exports) module.exports = { auDefaultData };

/* 视图生命周期注册（2026-09-15 里程碑 7）：render 里的判断原样搬自 app.js switchView，行为不变 */
if (typeof ViewRegistry !== 'undefined') ViewRegistry.register('audio', { title: '产业周报', render(){ if(typeof renderAudio==='function') renderAudio(); } });

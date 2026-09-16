'use strict';
/* ============================================================
   eval/engine-tools.js —— 评测专用工具层
   把 AI 面板的工具注册表在纯 Node 里重建一份：直连引擎实例，不走 IPC。
   语义与 app/ai-context.js 的 buildToolRegistry 逐条对齐（options 的
   contains/limit 后处理、report 的 groupDim 默认值、query 的 stackDim
   必填报错文案都保持一致）——评测测的就是线上那条链路，工具层不能走样。
   仅三个 UI 态工具（boardState / sosimSummary / pricingLibRecords）
   返回与"无界面状态"时相同形态的 {error}，模型侧行为一致。
   ============================================================ */
const path = require('path');
const fs = require('fs');
const E = require(path.join(__dirname, '..', 'engine.js'));
const AD = require(path.join(__dirname, '..', 'app', 'ai-context.js'));

const ROOT = path.join(__dirname, '..');
/* 与 app/ai-context.js:19 保持一致（那边未导出，改那边记得同步这里） */
const FIN_UNITS = { actual: 'USD', forecast: 'MUSD', budget: 'USD' };
const FIN_QTY = { actual: '台', forecast: '台', budget: '台' };

async function mountEngine(opt) {
  opt = opt || {};
  const cache = opt.cacheDir || path.join(__dirname, '.engine-cache');
  fs.mkdirSync(cache, { recursive: true });
  const engine = new E.Engine(cache);
  // 默认 demo-data；传 opt.{stockflow,fin,flow} 可挂任意数据目录（含真实底表——本地核验用）
  engine.setInvFolder(opt.flow || path.join(ROOT, 'demo-data', 'flow'));
  engine.setFinFolder(opt.fin || path.join(ROOT, 'demo-data', 'finance'));
  const r = await engine.refresh(opt.stockflow || path.join(ROOT, 'demo-data', 'stockflow'), () => {});
  if (r && r.error) throw new Error('engine.refresh 失败: ' + r.error);
  return engine;
}

const AC = require(path.join(__dirname, '..', 'app', 'analytics-core.js'));
function buildRegistry(engine) {
  let _at = null;
  const analytics = () => _at || (_at = AC.build({
    report: async p => engine.report(p),
    financeProductBoard: async p => engine.financeProductBoard(Object.assign({ finUnits: FIN_UNITS, finQtyUnits: FIN_QTY }, p)),
    financeOverview: async p => engine.financeOverview(p || {}),
    roadmapProducts: () => [], today: () => null,
    asOf: async () => { try { return engine.catalog().to; } catch (e) { return null; } },
  }));
  const DIM = AD.DIM_KEYS;
  /* 与 app/ai-context.js 的 checkFilterDims 保持一致（改那边记得同步这里） */
  function checkFilterDims(filters) {
    if (!filters || typeof filters !== 'object') return null;
    for (const k of Object.keys(filters)) {
      if (!DIM.includes(k)) continue;
      const vals = [].concat(filters[k] || []).filter(v => v != null && v !== '');
      if (!vals.length) continue;
      let opts; try { opts = engine.options(k, {}); } catch (e) { return null; }
      if (!Array.isArray(opts)) continue;
      for (const v of vals) {
        if (opts.indexOf(v) >= 0) continue;
        for (const d of DIM) {
          if (d === k) continue;
          let o2; try { o2 = engine.options(d, {}); } catch (e) { o2 = null; }
          if (Array.isArray(o2) && o2.indexOf(v) >= 0) {
            return { error: '『' + v + '』不是 ' + k + ' 的取值，它是 ' + d + ' 的取值——请放进 filters.' + d + ' 后重试。' };
          }
        }
        return { error: '『' + v + '』在 ' + k + ' 维度里不存在。先用 options({field:"' + k + '"}) 查精确取值再试。' };
      }
    }
    return null;
  }
  /* 与 app/ai-context.js 的 finNote 保持一致 */
  const finNote = (r) => {
    try { if (r && !r.error) r.字段说明 = 'budgetAttain/fcAttain/revYoy/gmYoy/gmr 均为小数比率(0.3545=35.45%)；netAsp 为 USD/台。同比口径：默认同区间(1~最新实际月)才是标准同比，不要主动传 toM:12 拿全年区间去比——那会拿 2025 全年对 2026 部分年，同比失真。时间进度基准=财务实际截至月(本返回的 toM)÷12，不要用进销存数据截至日的月份当财务进度（两源截至月可能不同）。'; } catch (e) {}
    return r;
  };
  return {
    meta: async () => engine.meta(),
    dataQuality: async () => { const q = engine.qualityReport(); if (!q || q.error) return { error: (q && q.error) || 'no report' }; return { 等级: q.level, 摘要: q.summary, 锚点: q.anchors, 问题: (q.issues || []).map(i => ({ 级别: i.level, 文件: i.file, 说明: i.msg })), 文件: (q.files || []).map(f => ({ 文件: f.name, 类型: f.kind, 扫描: f.scanned, 留下: f.kept == null ? f.rows : f.kept, 丢弃: f.droppedTotal, 丢弃原因: f.dropped, 期间: f.period, 缺列: f.columns ? f.columns.missing : null })), 口径: q.caliber }; },
    dataCatalog: async () => {
      const c = engine.catalog();
      const f = engine.financeOverview({});
      return { 进销存: { 日期范围: c.from + '~' + c.to, 记录数: c.records, 国家: c.countries,
          层级树: (c.tree || []).map(t => t.line + ' > ' + t.family + ' > ' + t.series + ' > ' + t.product + ' (' + t.skuCount + ' SKU)') },
        财务: f && f.metrics ? { 年份: f.curYear, 实际截至月: f.toM, 指标: Object.keys(f.metrics), 维度: f.dims } : null };
    },
    searchDim: async (a) => engine.searchDim(a || {}),
    rawRows: async (a) => engine.rawRows(a || {}),
    // 确定性分析工具（与 app/ai-context.js 同一份 analytics-core）
    rankItems: async (a) => analytics().rankItems(a || {}),
    compareItems: async (a) => analytics().compareItems(a || {}),
    healthCheck: async (a) => analytics().healthCheck(a || {}),
    opportunity: async (a) => analytics().opportunity(a || {}),
    outlook: async (a) => analytics().outlook(a || {}),
    options: async (a) => {
      a = a || {};
      const f = a.field;
      if (!f || !DIM.includes(f)) return { error: 'field 必填，且只能是：' + DIM.join('/') };
      let vals = engine.options(f, a.filters || {});
      if (!Array.isArray(vals)) return { error: '取值失败' };
      const total = vals.length;
      if (a.contains) { const kw = String(a.contains).toLowerCase(); vals = vals.filter(v => String(v).toLowerCase().indexOf(kw) >= 0); }
      const lim = Math.max(1, Math.min(200, +a.limit || 60));
      return { field: f, 命中: vals.length, 全量: total, 取值: vals.slice(0, lim), 截断: vals.length > lim };
    },
    report: async (a) => {
      a = a || {};
      if (a.groupDim && !DIM.includes(a.groupDim)) return { error: 'groupDim 只能是：' + DIM.join('/') };
      const bad = checkFilterDims(a.filters);
      if (bad) return bad;
      const r = engine.report({ groupDim: a.groupDim || 'series', filters: a.filters || {}, weeks: a.weeks || 9, fromW: a.fromW, toW: a.toW });
      try { if (r && r.rows) r.口径说明 = '累计列(cumCur/siCur)为年初至今口径，不可当指定期间用；指定期间的累计请改用 query(from/to)。yoy/wow 为小数比率(0.228=+22.8%)。';
          if (Array.isArray(r.rows) && r.rows.length >= 2) {
            const tot = r.rows.reduce((a, x) => a + (x.cumCur || 0), 0);
            if (tot > 0) r.占比_按累计SO = Object.fromEntries(r.rows.map(x => [x.key, +(100 * (x.cumCur || 0) / tot).toFixed(1) + "%"]));
          } } catch (e) {}
      return r;
    },
    query: async (a) => {
      a = a || {};
      if (!a.stackDim || !DIM.includes(a.stackDim)) {
        return { error: 'stackDim 必填（引擎要求），只能是：' + DIM.join('/') + '。想看整体也要挑一个维度，例如 country。' };
      }
      const bad = checkFilterDims(a.filters);
      if (bad) return bad;
      const met = a.metric || 'sellOut';
      const r = engine.query({ metric: met, gran: a.gran || 'month', filters: a.filters || {}, stackDim: a.stackDim, from: a.from, to: a.to, limit: a.limit });
      /* 各期合计随返回(2026-08-31):模型按国家矩阵自己跨国相加的合计,在溯源门禁的
         连续段和池里对不上(各国序列不相邻)——官方合计入池,模型也不必自己算。 */
      try {
        if (r && !r.error && r.buckets && r.buckets.length && r.data) {
          const tot = {};
          r.buckets.forEach(b => { let s2 = 0; Object.keys(r.data).forEach(k => { s2 += +((r.data[k] || {})[b]) || 0; }); tot[b] = s2; });
          r['各期合计'] = tot;
        }
      } catch (e) {}
      // 与 app/ai-context.js 的区间合计保持一致（改那边记得同步这里）
      try {
        if (r && r.data && (met === 'sellOut' || met === 'sellIn')) {
          const sums = {}; let tot = 0;
          (r.series || []).forEach(n => {
            let s = 0; Object.values(r.data[n] || {}).forEach(v => { s += (+v || 0); });
            sums[n] = s; tot += s;
          });
          r.区间合计 = Object.assign({ _全部: tot }, sums);
            if (tot > 0) r.区间占比 = Object.fromEntries(Object.entries(sums).map(([k, v]) => [k, +(100 * v / tot).toFixed(1) + "%"]));
        }
      } catch (e) {}
      return r;
    },
    financeCustom: async (a) => finNote(engine.financeCustom(Object.assign({ finUnits: FIN_UNITS, finQtyUnits: FIN_QTY }, a || {}))),
    financeOverview: async (a) => {
      // 与 app/ai-context.js 的年份护栏保持一致（改那边记得同步这里）
      if (a && a.year != null) {
        const m = engine.meta();
        const years = m && m.finMeta && m.finMeta.years;
        if (Array.isArray(years) && years.length && years.indexOf(+a.year) < 0) {
          return { error: '年份 ' + a.year + ' 无财务数据，可用年份：' + years.join('/') + '。不确定就不要传 year（默认最新实际年）。' };
        }
      }
      return finNote(engine.financeOverview(Object.assign({ finUnits: FIN_UNITS, finQtyUnits: FIN_QTY }, a || {})));
    },
    financeProductBoard: async (a) => finNote(engine.financeProductBoard(Object.assign({ finUnits: FIN_UNITS, finQtyUnits: FIN_QTY }, a || {}))),
    /* 与 app/ai-context.js 的 RepBoard 瘦身投影保持一致 */
      financeRepBoard: async (a) => {
        a = a || {};
        // 国家组/系列取值校验：模型会编占位名（评测抓到 reps:["国家组1"…]→全零→"0%"）——报可用清单让它自纠
        if ((a.reps && a.reps.length) || (a.series && a.series.length)) {
          try {
            const ov = engine.financeOverview(Object.assign({ finUnits: FIN_UNITS, finQtyUnits: FIN_QTY }, {}));
            const dims = (ov && ov.dims) || {};
            const badRep = (a.reps || []).find(v => (dims.reps || []).indexOf(v) < 0);
            if (badRep) return { error: '『' + badRep + '』不是国家组取值。可用国家组：' + (dims.reps || []).join('、') + '。不筛选就不要传 reps。' };
            const badSer = (a.series || []).find(v => (dims.lv3 || []).indexOf(v) < 0);
            if (badSer) return { error: '『' + badSer + '』不是 series(LV3) 取值。可用：' + (dims.lv3 || []).join('、') + '。' };
          } catch (e) {}
        }
      const r = engine.financeRepBoard(Object.assign({ finUnits: FIN_UNITS, finQtyUnits: FIN_QTY }, a || {}));
      try {
        if (r && r.repTable && Array.isArray(r.repTable.rows)) {
          const yy = String(r.curYear || '').slice(2);
          const slim = (x) => ({ 国家组: x.key, 收入: x['rev' + yy], 收入同比: x.revYoy, 销毛率: x['gmr' + yy], 净均价: x['netAsp' + yy], 预算: x.budget, 预算达成: x.budgetAttain, 预测达成: x.fcAttain });
          const out = { curYear: r.curYear, prevYear: r.prevYear, fromM: r.fromM, toM: r.toM, 行: r.repTable.rows.map(slim) };
          if (r.repTable.total) out.合计 = slim(r.repTable.total);
            if (out.合计 && out.合计.预算达成 != null) out.整体预算达成率 = (100 * out.合计.预算达成).toFixed(2) + "%（=Σ实际收入÷Σ全年预算；率不可对各国家组取平均）";
          return finNote(out);
        }
      } catch (e) {}
      return finNote(r);
    },
    agg: async (a) => engine.agg(a || {}),
    aggIdc: async (a) => {
      a = a || {};
      if (a.field && typeof engine.idcOptions === 'function') return engine.idcOptions(a.field, a.filters || {});
      return engine.agg(Object.assign({}, a, { dataset: 'idc' }));
    },
    industryBoard: async (a) => engine.industryBoard(a || {}),
    industryTrend: async (a) => engine.industryTrend(a || {}),
    /* —— UI 态工具：评测环境无界面，返回与真实"无状态"时一致的形态 —— */
    boardState: async () => ({ error: '该看板没有可读的界面状态' }),
    sosimSummary: async () => ({ error: '库存推演未初始化' }),
    pricingLibRecords: async () => ({ error: '定价库未初始化' }),
  };
}

module.exports = { mountEngine, buildRegistry, FIN_UNITS, FIN_QTY, ROOT };

'use strict';
/* ============================================================
   Salesboard — engine-quality.js
   数据契约与入库校验（2026-09-15 用户：「数字对错不该只在出口核对，入口就该拦」）

   每张底表一份显式 schema（必填列 / 推荐列 / 值域），解析时逐行记账（扫了多少、留了多少、
   丢了多少、为什么、哪列空、数值非数、期间不可解析、同键合并），刷新后汇成一份「数据质量报告」：
     · 文件级：列映射、丢行原因与样例、空值、日期范围、进销存类型分布
     · 全局锚点：数据截至(maxYmd)、ISO 周、去年同期截取口径、库龄表运行日、财务实际截至月、陈旧天数
     · 规则判级：error（必填列缺失 / 无有效行）、warn（丢行超阈值 / 空值超阈值 / 期间不可解析 / 库龄表与进销存日期错位 / 数据陈旧）、info（同键合并 / 负数）
   纯函数，不碰文件系统；engine-core 在解析时调 newIngest/drop/noteRow，refresh 后调 buildReport。
   ============================================================ */
const SCHEMA_VERSION = 1;
const DIM_KEYS = ['region', 'cluster', 'country', 'channel', 'family', 'line', 'series', 'product', 'model'];

const SCHEMAS = {
  stockflow: {
    name: '进销存长表', version: 1,
    required: ['flowType', 'qty'],
    recommended: ['period', 'country', 'cluster', 'line', 'series', 'product', 'model', 'channel', 'family'],
    values: { flowType: ['Sell In', 'Sell Out', 'Inventory', 'Inv', 'DOS'] },
    notes: ['FlowType 只认全称（Sell In / Sell Out / Inventory / DOS），SI/SO 缩写整行丢弃', '同一「9 维×期间」的 Sell In/Sell Out 累加、Inventory/DOS 后写覆盖', '数量列非数按 0 计，但会计入「数值非数」'],
  },
  flow: {
    name: '全流程库龄表', version: 1,
    required: ['runDate', 'qty'],
    recommended: ['model', 'country', 'cluster', 'series', 'family'],
    notes: ['只读第 1 个 Sheet', '运行日期=期数，取 ≤今天 的最新一期', '型号要能在进销存里找到才能挂到产品线'],
  },
  finance: { name: '财务表（实际/预测/预算）', version: 1, required: [], recommended: [], notes: ['实际=长表 P&L，预测=宽表 P&L，预算=年度计划；按命名表/表头探测'] },
  idc: { name: 'IDC 市场表', version: 1, required: [], recommended: [], notes: [] },
};
// 阈值（写死在这里，改口径改这里一处）
const TH = {
  dropRateWarn: 0.02,      // 丢行占扫描行 >2% → warn
  nullRateWarn: 0.01,      // 推荐维度列空值 >1% → warn
  staleDaysWarn: 21,       // 数据截至距今 >21 天 → warn
  flowGapDaysWarn: 14,     // 库龄表运行日与进销存截至日相差 >14 天 → warn
  tailZeroShareInfo: 0.3,  // 最新周 SO=0 的原子单元占比 >30% → info（报量延迟）
};

function newIngest(kind) {
  return { kind, scanned: 0, kept: 0, merged: 0, dupTypes: {}, dropped: {}, samples: {}, nullDims: {}, badQty: 0, negQty: 0, periodBad: 0, periodMissing: 0, dateMin: 0, dateMax: 0, flowTypes: {}, unknownTypes: {} };
}
function drop(ing, reason, sample) {
  ing.dropped[reason] = (ing.dropped[reason] || 0) + 1;
  if (sample != null && sample !== '') { const s = ing.samples[reason] = ing.samples[reason] || []; const v = String(sample).slice(0, 40); if (s.length < 3 && s.indexOf(v) < 0) s.push(v); }
}
/* 一行留下来时记账：dims=9 维值数组(缺列为 null)、ymd、periodRaw、qtyRaw、qtyNum、stockflowKey、isNew */
function noteRow(ing, o) {
  ing.kept += o.isNew ? 1 : 0; if (!o.isNew) ing.merged++;
  if (o.dupType) ing.dupTypes[o.stockflowKey || 'qty'] = (ing.dupTypes[o.stockflowKey || 'qty'] || 0) + 1;   // 同一键同一进销存类型出现第二次：SI/SO 累加、Inv/DOS 后写覆盖
  if (o.dims) for (let c = 0; c < DIM_KEYS.length; c++) { const v = o.dims[c]; if (v === '') ing.nullDims[DIM_KEYS[c]] = (ing.nullDims[DIM_KEYS[c]] || 0) + 1; }
  if (o.stockflowKey) ing.flowTypes[o.stockflowKey] = (ing.flowTypes[o.stockflowKey] || 0) + 1;
  if (o.qtyRaw != null && o.qtyRaw !== '' && typeof o.qtyRaw !== 'number') { const t = String(o.qtyRaw).replace(/[,\s]/g, ''); if (t !== '' && !isFinite(+t)) ing.badQty++; }
  if (typeof o.qtyNum === 'number' && o.qtyNum < 0) ing.negQty++;
  if (o.hasPeriod) { if (o.ymd) { if (!ing.dateMin || o.ymd < ing.dateMin) ing.dateMin = o.ymd; if (o.ymd > ing.dateMax) ing.dateMax = o.ymd; } else if (o.periodRaw == null || o.periodRaw === '') ing.periodMissing++; else ing.periodBad++; }
}
function finish(ing, header, cm, kind) {
  const sch = SCHEMAS[kind || ing.kind] || { required: [], recommended: [] };
  const mapped = {}; Object.keys(cm || {}).forEach(k => { if (cm[k] != null) mapped[k] = cm[k]; });
  const missing = sch.required.filter(k => !mapped[k]);
  const missingRecommended = sch.recommended.filter(k => !mapped[k]);
  const known = new Set(Object.values(mapped).map(String));
  const unmapped = (header || []).filter(h => h && !known.has(String(h))).slice(0, 12);
  ing.columns = { mapped, missing, missingRecommended, unmapped, headerCount: (header || []).length };
  return ing;
}

const ymdStr = y => { const a = String(y || ''); return a.length === 8 ? a.slice(0, 4) + '-' + a.slice(4, 6) + '-' + a.slice(6, 8) : null; };
const ymdDate = y => { const a = String(y || ''); return a.length === 8 ? new Date(+a.slice(0, 4), +a.slice(4, 6) - 1, +a.slice(6, 8)) : null; };
const daysBetween = (y1, y2) => { const a = ymdDate(y1), b = ymdDate(y2); return (a && b) ? Math.round((b - a) / 86400000) : null; };
function isoWeek(y) { const d = ymdDate(y); if (!d) return null; const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())); const dn = t.getUTCDay() || 7; t.setUTCDate(t.getUTCDate() + 4 - dn); const y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1)); return { year: t.getUTCFullYear(), week: Math.ceil((((t - y0) / 86400000) + 1) / 7) }; }

/* 文件级报告 + 规则判级 */
function fileReport(fi, ing) {
  const kind = (fi && fi.kind) || (ing && ing.kind) || 'none';
  const f = { name: fi ? fi.name : '', kind, rows: fi ? (fi.rows || 0) : 0, size: fi ? fi.size : null, mtime: fi ? fi.mtime : null, issues: [] };
  const push = (level, code, msg, extra) => f.issues.push(Object.assign({ level, code, msg, file: f.name }, extra || {}));
  if (kind === 'none') { push('error', 'E_UNRECOGNIZED', '未被任何解析器识别（进销存需要 FlowType+数量列；库龄表需要运行日期+库存数量；财务/IDC 按表头探测）'); return f; }
  if (!ing) { f.note = /^(finance|actual|forecast|budget|idc)$/.test(kind) ? '按表头/命名表探测，不逐行记账（行数=解析出的记录数）' : '（本次未记账：来自旧缓存，重新解析后会有明细）'; return f; }
  const dropTotal = Object.values(ing.dropped || {}).reduce((a, b) => a + b, 0);
  Object.assign(f, { scanned: ing.scanned, kept: ing.kept, merged: ing.merged, dupTypes: ing.dupTypes || {}, dropped: ing.dropped, droppedTotal: dropTotal, samples: ing.samples, nulls: ing.nullDims, badQty: ing.badQty, negQty: ing.negQty,
    period: { min: ymdStr(ing.dateMin), max: ymdStr(ing.dateMax), bad: ing.periodBad, missing: ing.periodMissing }, flowTypes: ing.flowTypes, columns: ing.columns || null });
  const sch = SCHEMAS[kind === 'inv' ? 'flow' : kind] || { required: [], recommended: [] };
  const col = ing.columns || { mapped: {}, missing: [], missingRecommended: [] };
  if (col.missing && col.missing.length) push('error', 'E_REQUIRED_MISSING', sch.name + ' 缺必填列：' + col.missing.join('、'), { columns: col.missing });
  if (ing.scanned > 0 && ing.kept === 0) push('error', 'E_NO_ROWS', '扫描 ' + ing.scanned + ' 行，一行都没留下（看丢行原因）');
  const unkKey = Object.keys(ing.dropped || {}).find(k => /进销存类型/.test(k));
  if (unkKey && ing.scanned > 0 && ing.dropped[unkKey] / ing.scanned > TH.dropRateWarn) push('warn', 'W_DROPPED_FLOWTYPE', 'FlowType 不识别丢了 ' + ing.dropped[unkKey] + ' 行（' + (ing.dropped[unkKey] / ing.scanned * 100).toFixed(1) + '%），样例：' + (ing.samples[unkKey] || []).join(' / ') + '——只认全称 Sell In / Sell Out / Inventory / DOS', { count: ing.dropped[unkKey] });
  Object.keys(ing.dropped || {}).forEach(k => { if (k !== unkKey && ing.scanned > 0 && ing.dropped[k] / ing.scanned > TH.dropRateWarn) push('warn', 'W_DROPPED', '「' + k + '」丢了 ' + ing.dropped[k] + ' 行（' + (ing.dropped[k] / ing.scanned * 100).toFixed(1) + '%）' + ((ing.samples[k] || []).length ? '，样例：' + ing.samples[k].join(' / ') : ''), { count: ing.dropped[k] }); });
  if (ing.badQty > 0) push('warn', 'W_QTY_NONNUMERIC', '数量列有 ' + ing.badQty + ' 行不是数字（已按 0 计）', { count: ing.badQty });
  if (ing.periodBad > 0) push('warn', 'W_PERIOD_BAD', '期间列有 ' + ing.periodBad + ' 行解析不了日期（这些行进不了周/月口径）', { count: ing.periodBad });
  if (kind === 'stockflow' && col.mapped && !col.mapped.period) push('warn', 'W_PERIOD_COLUMN_MISSING', '进销存表没有期间列：累计/同比/周走势都算不出来');
  (sch.recommended || []).forEach(k => { const n = (ing.nullDims || {})[k] || 0; const base = ing.kept + ing.merged; if (col.mapped && col.mapped[k] && base > 0 && n / base > TH.nullRateWarn) push('warn', 'W_NULL_DIM', '「' + k + '」列有 ' + n + ' 行为空（' + (n / base * 100).toFixed(1) + '%），这些行在该维度下会归到空值组', { column: k, count: n }); });
  if (col.missingRecommended && col.missingRecommended.length) push('info', 'I_RECOMMENDED_MISSING', '没有这些推荐列：' + col.missingRecommended.join('、') + '（对应维度不可用）', { columns: col.missingRecommended });
  if (kind === 'stockflow' && ing.merged > 0) push('info', 'I_LONG_TABLE', '长表归并：扫描 ' + ing.scanned + ' 行 → ' + ing.kept + ' 条记录（同一「9 维×期间」的 Sell In / Sell Out / Inventory / DOS 各占一行，归并为一条）', { scanned: ing.scanned, kept: ing.kept });
  const dt = ing.dupTypes || {}; const dupInv = (dt.inv || 0) + (dt.dos || 0), dupFlow = (dt.sellIn || 0) + (dt.sellOut || 0);
  if (dupInv > 0) push('warn', 'W_DUP_INV', 'Inventory/DOS 同一键重复出现 ' + dupInv + ' 行（后写覆盖前值）——检查是否重复导入或同一期间多份快照', { count: dupInv });
  if (dupFlow > 0) push('info', 'I_DUP_FLOW', 'Sell In/Sell Out 同一键重复出现 ' + dupFlow + ' 行（已累加）', { count: dupFlow });
  if (ing.negQty > 0) push('info', 'I_NEG_QTY', '有 ' + ing.negQty + ' 行数量为负（退货/冲销按原值计入）', { count: ing.negQty });
  return f;
}

/* 全局报告 */
function buildReport(inp) {
  inp = inp || {};
  const now = inp.now instanceof Date ? inp.now : new Date();
  const todayYmd = now.getFullYear() * 10000 + (now.getMonth() + 1) * 100 + now.getDate();
  const files = (inp.files || []).map(x => fileReport(x.fileInfo, x.ingest));
  const issues = [];
  files.forEach(f => f.issues.forEach(i => issues.push(i)));
  const st = inp.store || null;
  const anchors = { dataFrom: st ? ymdStr(st.minYmd) : null, dataTo: st ? ymdStr(st.maxYmd) : null, isoWeek: st && st.maxYmd ? isoWeek(st.maxYmd) : null,
    prevYearCut: st && st.maxYmd ? ('去年同期 = 去年 1/1 至 ' + ymdStr(st.maxYmd).slice(5) + '（同 MMDD 截取，锚点不随下钻漂移）') : null,
    flowDate: inp.flow && inp.flow.flowDate ? ymdStr(inp.flow.flowDate) : null,
    finActualToM: inp.fin && inp.fin.finMeta ? (inp.fin.finMeta.toM || null) : null,
    finYear: inp.fin && inp.fin.finMeta ? (inp.fin.finMeta.curYear || null) : null,
    staleDays: st && st.maxYmd ? daysBetween(st.maxYmd, todayYmd) : null, today: ymdStr(todayYmd) };
  const g = (level, code, msg, extra) => issues.push(Object.assign({ level, code, msg, file: null }, extra || {}));
  if (!st || !st.n) g('error', 'E_NO_STORE', '没有可用的进销存记录（没锚定文件夹，或全部文件都没解析出来）');
  if (anchors.staleDays != null && anchors.staleDays > TH.staleDaysWarn) g('warn', 'W_STALE', '进销存数据截至 ' + anchors.dataTo + '，距今 ' + anchors.staleDays + ' 天，可能没更新底表', { days: anchors.staleDays });
  if (inp.flow && inp.flow.hasFlow && st && st.maxYmd && inp.flow.flowDate) { const gap = Math.abs(daysBetween(inp.flow.flowDate, st.maxYmd) || 0); if (gap > TH.flowGapDaysWarn) g('warn', 'W_FLOW_GAP', '库龄表运行日 ' + anchors.flowDate + ' 与进销存截至日 ' + anchors.dataTo + ' 相差 ' + gap + ' 天：全流程库存与渠道库存不是同一时点', { days: gap }); }
  if (inp.flow && inp.flow.unmatchedModels != null && inp.flow.unmatchedModels > 0) g('warn', 'W_FLOW_MODEL_UNMATCHED', '库龄表有 ' + inp.flow.unmatchedModels + ' 个型号在进销存里找不到（挂不到产品线，只能按型号看）', { count: inp.flow.unmatchedModels });
  if (inp.tailZero && inp.tailZero.units > 0) { const share = inp.tailZero.zero / inp.tailZero.units; if (share > TH.tailZeroShareInfo) g('info', 'I_REPORT_DELAY', '最新周（' + (anchors.isoWeek ? 'W' + anchors.isoWeek.week : '') + '）有 ' + inp.tailZero.zero + '/' + inp.tailZero.units + ' 个原子单元 SO=0 而前 4 周有量——大概率是报量延迟，不是断货；周走势口径已剔除末端 0 周' + (inp.tailZero.byLine ? '（按产品线：' + Object.keys(inp.tailZero.byLine).map(l => l + ' ' + inp.tailZero.byLine[l].zero + '/' + inp.tailZero.byLine[l].units).join('、') + '）' : ''), { share: Math.round(share * 100) / 100 }); }
  if (inp.fin && inp.fin.hasFin && anchors.finActualToM && st && st.maxYmd) { const m = +String(st.maxYmd).slice(4, 6); if (anchors.finActualToM < m - 1) g('info', 'I_FIN_LAG', '财务实际只到 ' + anchors.finActualToM + ' 月，进销存到 ' + m + ' 月：跨看板对数先对齐月份', { finToM: anchors.finActualToM, stockflowM: m }); }
  const errors = issues.filter(i => i.level === 'error').length, warnings = issues.filter(i => i.level === 'warn').length, infos = issues.filter(i => i.level === 'info').length;
  const level = errors ? 'error' : (warnings ? 'warn' : 'ok');
  const kept = files.reduce((a, f) => a + (f.kept || f.rows || 0), 0), dropped = files.reduce((a, f) => a + (f.droppedTotal || 0), 0), scanned = files.reduce((a, f) => a + (f.scanned || 0), 0);
  return {
    schemaVersion: SCHEMA_VERSION, generatedAt: now.toISOString(), level,
    summary: { files: files.length, scanned, kept, dropped, records: st ? st.n : 0, errors, warnings, infos },
    anchors, files, issues,
    caliber: ['缺数 = null，不补零；空值行归空值组', '库存/DOS 是时点快照，不跨期相加', '同比锚点固定为全量数据 maxYmd，不随筛选漂移', '音频末端 0 周按报量延迟处理，周走势剔除末端 0 周', '渠道列视同不存在：ALL/Online/Offline 直接相加'],
    schemas: SCHEMAS,
  };
}

/* 给 AI / 文本导出用的 Markdown */
function toMarkdown(rep) {
  if (!rep) return '';
  const L = [];
  L.push('# 数据质量报告（' + rep.generatedAt.slice(0, 16).replace('T', ' ') + '）  等级：' + rep.level.toUpperCase());
  const a = rep.anchors || {};
  L.push('- 数据截至 ' + (a.dataTo || '—') + (a.isoWeek ? '（ISO W' + a.isoWeek.week + '）' : '') + '，起自 ' + (a.dataFrom || '—') + '；距今 ' + (a.staleDays == null ? '—' : a.staleDays + ' 天'));
  if (a.prevYearCut) L.push('- ' + a.prevYearCut);
  if (a.flowDate) L.push('- 库龄表运行日 ' + a.flowDate);
  if (a.finActualToM) L.push('- 财务实际截至 ' + a.finYear + ' 年 ' + a.finActualToM + ' 月');
  const s = rep.summary || {};
  L.push('- 文件 ' + s.files + ' 个：扫描 ' + s.scanned + ' 行，留下 ' + s.kept + ' 行，丢弃 ' + s.dropped + ' 行；透视后记录 ' + s.records + '；错误 ' + s.errors + ' / 警告 ' + s.warnings + ' / 提示 ' + s.infos);
  (rep.issues || []).forEach(i => L.push('- [' + i.level + '] ' + (i.file ? i.file + '：' : '') + i.msg));
  L.push('');
  L.push('| 文件 | 类型 | 扫描 | 留下 | 丢弃 | 期间 | 问题 |');
  L.push('|---|---|---|---|---|---|---|');
  (rep.files || []).forEach(f => L.push('| ' + f.name + ' | ' + f.kind + ' | ' + (f.scanned == null ? '—' : f.scanned) + ' | ' + (f.kept == null ? f.rows : f.kept) + ' | ' + (f.droppedTotal == null ? '—' : f.droppedTotal) + ' | ' + (f.period && f.period.min ? f.period.min + '~' + f.period.max : '—') + ' | ' + f.issues.length + ' |'));
  L.push('');
  L.push('口径：' + (rep.caliber || []).join('；'));
  return L.join('\n');
}

module.exports = { SCHEMA_VERSION, SCHEMAS, TH, DIM_KEYS, newIngest, drop, noteRow, finish, fileReport, buildReport, toMarkdown, isoWeek, ymdStr };

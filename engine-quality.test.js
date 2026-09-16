// engine-quality.test.js — 数据契约内核：记账 / 文件级规则 / 全局锚点与判级 / Markdown
const Q = require('./engine-quality.js');
let f = 0; const ok = (n, c, d) => { console.log((c ? 'PASS ' : 'FAIL ') + n + (!c && d !== undefined ? '  << ' + JSON.stringify(d).slice(0, 300) : '')); if (!c) f++; };

// ---- 记账 ----
const ing = Q.newIngest('stockflow');
const cm = { region: '大区', cluster: '国家组', country: '国家', channel: '渠道', family: 'Product Family', line: 'Product Line', series: 'Product Series', product: 'Product', model: '产品型号', period: '会计期年月', flowType: 'FlowType', qty: '本月实际' };
for (let i = 0; i < 100; i++) { ing.scanned++; Q.noteRow(ing, { isNew: i % 10 !== 9, dupType: i === 19 || i === 29, dims: ['R', 'O', i % 50 === 0 ? '' : 'Mexico', 'Online', 'F', 'L', 'S', 'P', 'M'], hasPeriod: true, ymd: 20260601 + (i % 15), periodRaw: '2026-06-01', qtyRaw: i === 3 ? 'abc' : i, qtyNum: i === 7 ? -5 : i, stockflowKey: i % 2 ? 'sellIn' : 'sellOut' }); }
for (let i = 0; i < 5; i++) { ing.scanned++; Q.drop(ing, '进销存类型不识别', i % 2 ? 'SI' : 'SO'); }
ing.scanned++; Q.noteRow(ing, { isNew: true, dims: ['R', 'O', 'Mexico', 'Online', 'F', 'L', 'S', 'P', 'M'], hasPeriod: true, ymd: 0, periodRaw: '2026/13/45', qtyRaw: 1, qtyNum: 1, stockflowKey: 'inv' });
Q.finish(ing, Object.values(cm).concat(['备注列']), cm, 'stockflow');
ok('R1 记账：留下/合并/丢弃/空维度/非数/负数/期间坏', ing.kept === 91 && ing.merged === 10 && ing.dropped['进销存类型不识别'] === 5 && ing.samples['进销存类型不识别'].join(',') === 'SO,SI' && ing.nullDims.country === 2 && ing.badQty === 1 && ing.negQty === 1 && ing.periodBad === 1 && ing.dateMin === 20260601 && ing.dateMax === 20260615, ing);
ok('R2 列映射：必填齐、推荐齐、多出的列列出来', ing.columns.missing.length === 0 && ing.columns.missingRecommended.length === 0 && ing.columns.unmapped.join() === '备注列');

// ---- 文件级规则 ----
const fr = Q.fileReport({ name: 'a.csv', kind: 'stockflow', rows: 91 }, ing);
const codes = fr.issues.map(i => i.code);
ok('F1 丢行 4.7% > 2% → W_DROPPED_FLOWTYPE 带样例；非数/期间坏 → warn；合并/负数 → info', codes.includes('W_DROPPED_FLOWTYPE') && /SO \/ SI/.test(fr.issues.find(i => i.code === 'W_DROPPED_FLOWTYPE').msg) && codes.includes('W_QTY_NONNUMERIC') && codes.includes('W_PERIOD_BAD') && codes.includes('I_LONG_TABLE') && codes.includes('I_NEG_QTY') && codes.includes('I_DUP_FLOW') && !codes.includes('W_DUP_INV'), codes);
ok('F2 country 空 2/101 ≈ 2% > 1% → W_NULL_DIM', codes.includes('W_NULL_DIM') && fr.issues.find(i => i.code === 'W_NULL_DIM').column === 'country');
const ing2 = Q.newIngest('stockflow'); ing2.scanned = 10; Q.finish(ing2, ['a', 'b'], { qty: 'b' }, 'stockflow');
const fr2 = Q.fileReport({ name: 'bad.xlsx', kind: 'stockflow', rows: 0 }, ing2);
ok('F3 缺必填列 flowType + 无有效行 → 两个 error', fr2.issues.filter(i => i.level === 'error').map(i => i.code).sort().join() === 'E_NO_ROWS,E_REQUIRED_MISSING');
const ingD = Q.newIngest('stockflow'); ingD.scanned = 4; Q.noteRow(ingD, { isNew: true, stockflowKey: 'inv', qtyNum: 1 }); Q.noteRow(ingD, { isNew: false, dupType: true, stockflowKey: 'inv', qtyNum: 2 }); Q.finish(ingD, ['FlowType', 'qty'], { flowType: 'FlowType', qty: 'qty' }, 'stockflow');
ok('F3b Inventory 同键重复 → W_DUP_INV（后写覆盖是数据风险）', Q.fileReport({ name: 'd.csv', kind: 'stockflow', rows: 1 }, ingD).issues.some(i => i.code === 'W_DUP_INV'));
ok('F4 未识别文件 → E_UNRECOGNIZED', Q.fileReport({ name: 'x.xlsx', kind: 'none', rows: 0 }, null).issues[0].code === 'E_UNRECOGNIZED');
ok('F5 旧缓存没记账 → 不判级只注明；财务表按表头探测也不记账', Q.fileReport({ name: 'old.csv', kind: 'stockflow', rows: 50 }, null).issues.length === 0 && /旧缓存/.test(Q.fileReport({ name: 'old.csv', kind: 'stockflow', rows: 50 }, null).note) && /表头/.test(Q.fileReport({ name: 'f.xlsx', kind: 'finance', rows: 9 }, null).note));

// ---- 全局 ----
const rep = Q.buildReport({ now: new Date(2026, 8, 15), files: [{ fileInfo: { name: 'a.csv', kind: 'stockflow', rows: 91 }, ingest: ing }], store: { n: 91, minYmd: 20250106, maxYmd: 20260817 }, flow: { hasFlow: true, flowDate: 20260615, unmatchedModels: 2 }, fin: { hasFin: true, finMeta: { toM: 6, curYear: 2026 } }, tailZero: { units: 100, zero: 45, byLine: { 音频: { units: 50, zero: 45 }, 平板: { units: 50, zero: 0 } } } });
const gc = rep.issues.map(i => i.code);
ok('G1 锚点：截至/ISO 周/去年同期截取/库龄运行日/财务截至月/陈旧天数', rep.anchors.dataTo === '2026-08-17' && rep.anchors.isoWeek.week === 34 && /08-17/.test(rep.anchors.prevYearCut) && rep.anchors.flowDate === '2026-06-15' && rep.anchors.finActualToM === 6 && rep.anchors.staleDays === 29, rep.anchors);
ok('G2 规则：陈旧 29 天 / 库龄错位 63 天 / 型号不匹配 / 报量延迟 / 财务滞后', gc.includes('W_STALE') && gc.includes('W_FLOW_GAP') && gc.includes('W_FLOW_MODEL_UNMATCHED') && gc.includes('I_REPORT_DELAY') && gc.includes('I_FIN_LAG'), gc);
ok('G3 判级：有 warn 无 error → warn；计数正确', rep.level === 'warn' && rep.summary.errors === 0 && rep.summary.warnings >= 5 && rep.summary.kept === 91 && rep.summary.dropped === 5, rep.summary);
ok('G4 没有 store → error', Q.buildReport({ files: [] }).level === 'error');
ok('G5 一切正常 → ok', Q.buildReport({ now: new Date(2026, 7, 20), files: [{ fileInfo: { name: 'a.csv', kind: 'stockflow', rows: 10 }, ingest: (() => { const g = Q.newIngest('stockflow'); g.scanned = 10; for (let i = 0; i < 10; i++) Q.noteRow(g, { isNew: true, dims: ['R', 'O', 'Mexico', 'Online', 'F', 'L', 'S', 'P', 'M'], hasPeriod: true, ymd: 20260817, periodRaw: 'x', qtyRaw: 1, qtyNum: 1, stockflowKey: 'sellIn' }); return Q.finish(g, Object.values(cm), cm, 'stockflow'); })() }], store: { n: 10, minYmd: 20260101, maxYmd: 20260817 } }).level === 'ok');
const md = Q.toMarkdown(rep);
ok('M1 Markdown 含等级、锚点、问题、文件表', /等级：WARN/.test(md) && /数据截至 2026-08-17/.test(md) && /\[warn\] a.csv：FlowType 不识别/.test(md) && /\| a.csv \| stockflow \| 106 \| 91 \| 5 \|/.test(md), md.slice(0, 400));
console.log(f ? (f + ' FAILED') : 'ALL PASS');
process.exit(f ? 1 : 0);

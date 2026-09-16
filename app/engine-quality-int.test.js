// app/engine-quality-int.test.js — 数据契约集成：真引擎 + 合成底表（好表 / 故意做坏的表）→ 质量报告
const fs = require('fs'), path = require('path'), os = require('os');
const E = require('../engine.js');
let f = 0; const ok = (n, c, d) => { console.log((c ? 'PASS ' : 'FAIL ') + n + (!c && d !== undefined ? '  << ' + JSON.stringify(d).slice(0, 320) : '')); if (!c) f++; };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-qint-'));
const stockflowDir = path.join(tmp, 'stockflow'); fs.mkdirSync(stockflowDir);
const HEAD = '大区,国家组,国家,渠道,Product Family,Product Line,Product Series,Product,产品型号,会计期年月,FlowType,本月实际';
const row = (c, m, d, t, q) => ['LatAm', c + ' Cluster', c, 'Online', 'Cedar', '平板', 'Marlin', 'Cedar 1', m, d, t, q].join(',');
// 好表：两个国家两个型号 × 6 周，四种类型齐全
const good = [HEAD]; const days = ['2026-07-06', '2026-07-13', '2026-07-20', '2026-07-27', '2026-08-03', '2026-08-10'];
['Mexico', 'Brazil'].forEach(c => ['M1', 'M2'].forEach(m => days.forEach((d, i) => { good.push(row(c, m, d, 'Sell In', 100 + i)); good.push(row(c, m, d, 'Sell Out', 90 + i)); good.push(row(c, m, d, 'Inventory', 500 - i)); good.push(row(c, m, d, 'DOS', 40)); })));
fs.writeFileSync(path.join(stockflowDir, 'good.csv'), '﻿' + good.join('\n'), 'utf8');
// 坏表：SI/SO 缩写（整行丢）、数量非数、期间坏、国家为空、Inventory 同键重复
const bad = [HEAD];
for (let i = 0; i < 20; i++) bad.push(row('Chile', 'M3', '2026-08-10', i % 2 ? 'SI' : 'SO', 5));
bad.push(row('Chile', 'M3', '2026-08-10', 'Sell In', 'abc'));
bad.push(row('Chile', 'M3', '2026/13/45', 'Sell Out', 3));   // 不合法日期：以前会顺延成 2027-02-14 污染整库锚点
bad.push(row('Chile', 'M3', 'abc', 'Sell Out', 3));
bad.push(row('', 'M3', '2026-08-10', 'Sell Out', 7));
bad.push(row('Chile', 'M3', '2026-08-10', 'Inventory', 100)); bad.push(row('Chile', 'M3', '2026-08-10', 'Inventory', 120));
for (let i = 0; i < 30; i++) bad.push(row('Chile', 'M4', days[i % 6], 'Sell Out', 10 + i));
fs.writeFileSync(path.join(stockflowDir, 'bad.csv'), '﻿' + bad.join('\n'), 'utf8');
// 不认识的表
fs.writeFileSync(path.join(stockflowDir, 'random.csv'), 'a,b,c\n1,2,3\n', 'utf8');

(async () => {
  const eng = new E.Engine(path.join(tmp, 'cache'));
  const r = await eng.refresh(stockflowDir, () => {});
  ok('I0 引擎刷新成功', r && !r.error && r.records > 0, r && r.error);
  const q = eng.qualityReport();
  const byName = {}; (q.files || []).forEach(x => { byName[x.name] = x; });
  const g = byName['good.csv'], b = byName['bad.csv'], u = byName['random.csv'];
  ok('I1 好表：扫描 96 → 留下 24（长表 4 行归一），无丢行，只有 I_LONG_TABLE 提示', g && g.scanned === 96 && g.kept === 24 && g.droppedTotal === 0 && g.issues.map(i => i.code).join() === 'I_LONG_TABLE', g && { scanned: g.scanned, kept: g.kept, issues: g.issues.map(i => i.code) });
  ok('I1b 好表列映射：必填/推荐全齐', g && g.columns && g.columns.missing.length === 0 && g.columns.missingRecommended.length === 0, g && g.columns);
  const bc = b ? b.issues.map(i => i.code) : [];
  ok('I2 坏表：SI/SO 缩写丢 20 行并给样例', b && b.dropped['进销存类型不识别'] === 20 && /SI|SO/.test((b.samples['进销存类型不识别'] || []).join()) && bc.includes('W_DROPPED_FLOWTYPE'), b && { dropped: b.dropped, samples: b.samples });
  ok('I2b 坏表：数量非数 1 / 期间坏 2（含不合法日期 2026/13/45，不再顺延）/ 国家空 1 / Inventory 同键重复 → 对应告警', b && b.badQty === 1 && b.period.bad === 2 && (b.nulls.country || 0) === 1 && bc.includes('W_QTY_NONNUMERIC') && bc.includes('W_PERIOD_BAD') && bc.includes('W_DUP_INV'), b && { badQty: b.badQty, period: b.period, nulls: b.nulls, codes: bc });
  ok('I3 不认识的表 → E_UNRECOGNIZED', u && u.issues.some(i => i.code === 'E_UNRECOGNIZED'), u);
  ok('I4 全局锚点：截至 2026-08-10、ISO 周、去年同期截取写明', q.anchors.dataTo === '2026-08-10' && q.anchors.isoWeek && q.anchors.isoWeek.week === 33 && /08-10/.test(q.anchors.prevYearCut), q.anchors);
  ok('I5 判级 error（有未识别文件）且摘要计数一致', q.level === 'error' && q.summary.errors >= 1 && q.summary.warnings >= 3 && q.summary.files === 3, q.summary);
  ok('I6 report() 带 asOf（数据截至）', eng.report({ groupDim: 'product' }).asOf === '2026-08-10');
  ok('I7 meta() 带质量摘要', r.quality && r.quality.level === 'error' && r.quality.errors >= 1, r.quality);
  // 记账不改数：好表的 Mexico M1 累计 SO 应等于 6 周 sellOut 之和 90..95 = 555（两个型号 1110）
  const rp = eng.report({ groupDim: 'country', filters: { product: ['Cedar 1'] } });
  const mx = rp.rows.find(x => x.key === 'Mexico');
  ok('I8 记账不改取数：Mexico 累计 SO = 1110', mx && mx.cumCur === 1110, mx && mx.cumCur);
  // 快照恢复后报告仍在
  const eng2 = new E.Engine(path.join(tmp, 'cache'));
  await eng2.refresh(stockflowDir, () => {});
  ok('I9 二次刷新（走缓存）报告仍完整（ingest 随缓存保存）', eng2.qualityReport().files.find(x => x.name === 'bad.csv').dropped['进销存类型不识别'] === 20);
  const md = eng.qualityMarkdown();
  ok('I10 Markdown 报告可导出', /数据质量报告/.test(md) && /bad.csv/.test(md) && /random.csv/.test(md));
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
  console.log(f ? (f + ' FAILED') : 'ALL PASS');
  process.exit(f ? 1 : 0);
})().catch(e => { console.log('FAIL 未捕获: ' + (e && e.stack || e)); process.exit(1); });

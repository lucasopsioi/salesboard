// app/stockflow-gran.test.js — 进销存查询的 季 / 年 粒度（2026-09-18）：桶标签、与月桶的加总一致性、库存快照口径、DOS 天数
const path = require('path');
const C = require(path.join(__dirname, '..', 'engine-core.js'));
const { mountEngine, buildRegistry } = require(path.join(__dirname, '..', 'eval', 'engine-tools.js'));
let f = 0; const ok = (n, c, d) => { console.log((c ? 'PASS ' : 'FAIL ') + n + (!c && d !== undefined ? '  << ' + JSON.stringify(d).slice(0, 400) : '')); if (!c) f++; };

ok('B1 bucketOf：季 = 自然季度 2026-Q1..Q4，年 = 2026', C.bucketOf(20260101, 'quarter') === '2026-Q1' && C.bucketOf(20260331, 'quarter') === '2026-Q1' && C.bucketOf(20260401, 'quarter') === '2026-Q2' && C.bucketOf(20261231, 'quarter') === '2026-Q4' && C.bucketOf(20260517, 'year') === '2026');
ok('B2 桶标签字符串排序即时间序（跨年）', ['2026-Q1', '2025-Q4', '2026-Q2', '2025-Q3'].sort().join() === '2025-Q3,2025-Q4,2026-Q1,2026-Q2' && ['2026', '2025'].sort().join() === '2025,2026');
ok('B3 月/周/日 不变', C.bucketOf(20260517, 'month') === '2026-05' && C.bucketOf(20260517, 'day') === '2026-05-17' && /^2026-W20$/.test(C.bucketOf(20260517, 'week')));

(async () => {
  const eng = await mountEngine({}); const R = buildRegistry(eng); const meta = await R.meta();
  const base = { stackDim: 'line', from: '2025-01-01', to: meta.to };
  const qm = await R.query(Object.assign({ metric: 'sellOut', gran: 'month' }, base));
  const qq = await R.query(Object.assign({ metric: 'sellOut', gran: 'quarter' }, base));
  const qy = await R.query(Object.assign({ metric: 'sellOut', gran: 'year' }, base));
  ok('Q1 季桶格式 YYYY-Qn 且升序；年桶 YYYY', qq.buckets.length > 0 && qq.buckets.every(b => /^\d{4}-Q[1-4]$/.test(b)) && qq.buckets.join() === qq.buckets.slice().sort().join() && qy.buckets.every(b => /^\d{4}$/.test(b)), { q: qq.buckets, y: qy.buckets });
  const qOf = m => m.slice(0, 4) + '-Q' + (Math.floor((+m.slice(5, 7) - 1) / 3) + 1);
  let bad = [];
  qq.series.forEach(s => qq.buckets.forEach(b => { const exp = qm.buckets.filter(m => qOf(m) === b).reduce((a, m) => a + (qm.data[s][m] || 0), 0); if (Math.abs(exp - (qq.data[s][b] || 0)) > 1e-6) bad.push([s, b, exp, qq.data[s][b]]); }));
  ok('Q2 流量指标：每个季桶 SO = 该季 3 个月桶之和（逐系列逐桶）', bad.length === 0, bad.slice(0, 3));
  bad = [];
  qy.series.forEach(s => qy.buckets.forEach(b => { const exp = qm.buckets.filter(m => m.slice(0, 4) === b).reduce((a, m) => a + (qm.data[s][m] || 0), 0); if (Math.abs(exp - (qy.data[s][b] || 0)) > 1e-6) bad.push([s, b, exp, qy.data[s][b]]); }));
  ok('Q3 年桶 SO = 该年所有月桶之和', bad.length === 0, bad.slice(0, 3));
  // 库存快照：季桶 = 该季最后一个有数的月桶（不跨期相加）
  const im = await R.query(Object.assign({ metric: 'inv', gran: 'month' }, base));
  const iq = await R.query(Object.assign({ metric: 'inv', gran: 'quarter' }, base));
  bad = [];
  iq.series.forEach(s => iq.buckets.forEach(b => { const ms = im.buckets.filter(m => qOf(m) === b); const last = ms[ms.length - 1]; const exp = im.data[s][last]; if (exp !== (iq.data[s][b])) bad.push([s, b, exp, iq.data[s][b]]); }));
  ok('Q4 库存（快照）：季桶 = 该季最后一个月桶的库存，不是三个月相加', bad.length === 0, bad.slice(0, 3));
  // DOS：季 = 桶末库存 ÷ (季内 SO ÷ 91)
  const dq = await R.query(Object.assign({ metric: 'dos', gran: 'quarter' }, base));
  bad = [];
  dq.series.forEach(s => dq.buckets.forEach(b => { const so = qq.data[s] ? (qq.data[s][b] || 0) : 0; const inv = iq.data[s] ? iq.data[s][b] : null; if (!so || inv == null) return; const exp = Math.round(inv / (so / 91)); if (exp !== dq.data[s][b]) bad.push([s, b, exp, dq.data[s][b]]); }));
  ok('Q5 DOS（季）= 季末库存 ÷ (季内SO ÷ 91 天)，与 SO/库存季桶自洽', bad.length === 0 && dq.buckets.length > 0, bad.slice(0, 3));
  const dy = await R.query(Object.assign({ metric: 'dos', gran: 'year' }, base));
  const iy = await R.query(Object.assign({ metric: 'inv', gran: 'year' }, base));
  bad = [];
  dy.series.forEach(s => dy.buckets.forEach(b => { const so = qy.data[s] ? (qy.data[s][b] || 0) : 0; const inv = iy.data[s] ? iy.data[s][b] : null; if (!so || inv == null) return; const exp = Math.round(inv / (so / 365)); if (exp !== dy.data[s][b]) bad.push([s, b, exp, dy.data[s][b]]); }));
  ok('Q6 DOS（年）= 年末库存 ÷ (年内SO ÷ 365 天)', bad.length === 0, bad.slice(0, 3));
  // 通用聚合 agg 的期次粒度也走同一 bucketOf
  const ag = await R.agg({ cat: { field: 'period', gran: 'quarter' }, measure: 'sellOut', agg: 'sum', filters: {} });
  ok('A1 agg 期次粒度 quarter：类目是 YYYY-Qn', ag && ag.cats && ag.cats.length > 0 && ag.cats.every(c => /^\d{4}-Q[1-4]$/.test(c)), ag && ag.cats);
  console.log(f ? (f + ' FAILED') : 'ALL PASS'); process.exit(f ? 1 : 0);
})().catch(e => { console.log('FAIL 未捕获: ' + (e && e.stack || e)); process.exit(1); });

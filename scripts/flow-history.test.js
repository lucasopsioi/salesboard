// scripts/flow-history.test.js — 库龄表多期次（2026-09-21 用户：每期导出一个 Excel 丢进文件夹，历史期也要读）
//   H1 _buildFlow：全部运行日都保留（flowRuns 升序）；同一运行日以 mtime 最新的文件为准（同文件同日同键求和）；flow/flowDate 仍是「≤今天的最新一期」
//   H2 flowAt：截止日取 ≤ 截止日的最新一期；早于全部期次取最早一期；空/晚于最新取最新
//   H3 report 默认（不给 fromW/toW）：与改造前逐字节一致（flowDate=最新期，invAsOf=数据最新日）
//   H4 report 拖到历史周（toW 早于最新周）：国家仓+FDC 取该周对应期次，库存列取 ≤ 周日的最新快照日，flowDate/invAsOf 随之变化
//   H5 isoWeekEndYmd：ISO 周 → 周日
//   H6 快照往返：flowRuns/flowByRun/quality 都进快照
'use strict';
const fs = require('fs'), path = require('path'), os = require('os');
const root = path.join(__dirname, '..');
const C = require(path.join(root, 'engine-core.js'));
require(path.join(root, 'engine.js'));   // 挂上 report/industry 等原型扩展（主进程同样通过 engine.js 组装）
const SNAP = require(path.join(root, 'engine-snapshot.js'));
const { Engine } = C;
const demo = path.join(root, 'demo-data');
const stockflow = path.join(demo, 'stockflow'), flowDir = path.join(demo, 'flow');
if (!fs.existsSync(path.join(stockflow, '进销存长表.csv'))) { console.log('SKIP demo-data 不存在（node scripts/make-demo-data.js 生成）'); process.exit(0); }
let f = 0; const ok = (n, c, d) => { console.log((c ? 'PASS ' : 'FAIL ') + n + (!c && d !== undefined ? '  << ' + JSON.stringify(d).slice(0, 400) : '')); if (!c) f++; };
const dirs = [];
const mk = (tag) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-fh-' + tag + '-')); dirs.push(d); return d; };

(async () => {
  const dir = mk('a'); const e = new Engine(dir); e.setFolder(stockflow); e.setInvFolder(flowDir);
  await e.refresh(null, () => {});
  const base = e.files.filter(fi => fi.kind === 'flow');
  ok('准备：demo 库龄表已读入（1 期）', base.length === 1 && e.flowRuns.length === 1 && e.flowDate === e.flowRuns[0], { runs: e.flowRuns });
  // 取 demo 库龄行做原料：[model,rep,country,fam,ser,qty,runYmd]
  const fp = base[0]; const raw = e._getFileRows({ name: fp.name, path: fp.path, mtime: fp.mtime, size: fp.size }).rows;
  const latest = raw[0][6];                                     // demo 的运行日（2026-08-17）
  const mkRun = (run, mul) => raw.map(r => [r[0], r[1], r[2], r[3], r[4], r[5] * mul, run]);
  const R1 = 20260601, R2 = 20260701;
  // 老文件（mtime 1）：0601 ×1、0701 ×10；新文件（mtime 2）：0701 ×2、最新期 ×1 → 0701 应以新文件为准（×2），不是相加
  const older = { mtime: 1, rows: mkRun(R1, 1).concat(mkRun(R2, 10)) };
  const newer = { mtime: 2, rows: mkRun(R2, 2).concat(mkRun(latest, 1)) };
  const strip = o => { const x = JSON.parse(JSON.stringify(o)); delete x.invAsOf; delete x.asOfEnd; return JSON.stringify(x); };
  const before = strip(e.report({ groupDim: 'country', weeks: 9 }));   // 改造前语义的对照：单期时 report 结果
  e._buildFlow([newer, older]);   // 故意乱序传入
  const sumQty = rows => rows.reduce((a, r) => a + r.qty, 0);
  const qLatest = sumQty(e.flowByRun[latest]), q1 = sumQty(e.flowByRun[R1]), q2 = sumQty(e.flowByRun[R2]);
  ok('H1 三期全保留且升序；同一运行日以最新文件为准（0701 = ×2，不是 ×12）；flow/flowDate 仍是最新期', e.flowRuns.join() === [R1, R2, latest].join() && Math.abs(q2 - 2 * qLatest) < 1e-6 && Math.abs(q1 - qLatest) < 1e-6 && e.flowDate === latest && e.flow === e.flowByRun[latest] && e.hasFlow, { runs: e.flowRuns, qLatest, q1, q2 });
  ok('H2 flowAt：0615→0601、0731→0701、最新日→最新、更早→最早、空→最新', e.flowAt(20260615).run === R1 && e.flowAt(20260731).run === R2 && e.flowAt(latest).run === latest && e.flowAt(20260101).run === R1 && e.flowAt(0).run === latest && e.flowAt(undefined).run === latest);

  // H3 默认 report 不变（除了新增的 invAsOf/asOfEnd 两个字段）
  const rDef = e.report({ groupDim: 'country', weeks: 9 });
  ok('H3 默认 report：flowDate=最新期、invAsOf=数据最新日，其余与单期时逐字节一致', rDef.flowDate === C.ymdToStr(latest) && rDef.invAsOf === rDef.asOf && strip(rDef) === before, { flowDate: rDef.flowDate, invAsOf: rDef.invAsOf, asOf: rDef.asOf });

  // H4 拖到历史周：toW = 2026-06-10 所在 ISO 周（W24），周日 2026-06-14 → 库龄取 0601 期；库存取 ≤0614 的最新快照日
  const s = e.store; const [isoY, wk] = C.isoYW(20260610);
  const rH = e.report({ groupDim: 'country', fromW: wk - 3, toW: wk });
  const wkEnd = C.isoWeekEndYmd(isoY, wk);
  let invYmd = 0; for (let i = 0; i < s.n; i++) { const y = s.ymd[i]; if (y <= wkEnd && y > invYmd) invYmd = y; }
  const dc = (r, k) => (r.rows.find(x => x.key === k) || {}).dcfdc;
  const someKey = rDef.rows[0].key;
  ok('H4a 历史周：flowDate=0601 期、invAsOf=≤周日的最新快照日、asOfEnd=周日', rH.flowDate === C.ymdToStr(R1) && rH.invAsOf === C.ymdToStr(invYmd) && rH.asOfEnd === C.ymdToStr(wkEnd) && invYmd < s.maxYmd, { flowDate: rH.flowDate, invAsOf: rH.invAsOf, asOfEnd: rH.asOfEnd, wkEnd, invYmd });
  const rH2 = e.report({ groupDim: 'country', fromW: C.isoYW(20260715)[1] - 3, toW: C.isoYW(20260715)[1] });
  ok('H4b 7 月周：国家仓+FDC 是 0701 期（= 最新期 ×2）；6 月周 = 0601 期（= 最新期 ×1）', Math.abs(dc(rH2, someKey) - 2 * dc(rDef, someKey)) < 1e-6 && Math.abs(dc(rH, someKey) - dc(rDef, someKey)) < 1e-6 && dc(rDef, someKey) > 0, { def: dc(rDef, someKey), jun: dc(rH, someKey), jul: dc(rH2, someKey) });
  // 库存列：历史周应等于按 invYmd 直接从 store 汇总的值
  let expInv = 0; { const gCode = s.dimCode.country, gDict = s.dimDict.country; for (let i = 0; i < s.n; i++) { if (s.ymd[i] === invYmd && gDict[gCode[i]] === someKey) expInv += s.inv[i] || 0; } }
  const rowH = rH.rows.find(x => x.key === someKey);
  ok('H4c 历史周库存列 = 该快照日的库存汇总；全流程库存 = 库存 + 国家仓', rowH && Math.abs(rowH.inv - expInv) < 1e-6 && Math.abs(rowH.flowInv - (rowH.inv + rowH.dcfdc)) < 1e-6, { inv: rowH && rowH.inv, expInv, flowInv: rowH && rowH.flowInv });
  ok('H4d 最新周（toW=最新周）与默认一致', strip(e.report({ groupDim: 'country', fromW: C.isoYW(s.maxYmd)[1] - 8, toW: C.isoYW(s.maxYmd)[1] })) === strip(rDef));

  // H5
  ok('H5 isoWeekEndYmd：2026-W1 周日=2026-01-04、2025-W52=2025-12-28、2026-W24=2026-06-14', C.isoWeekEndYmd(2026, 1) === 20260104 && C.isoWeekEndYmd(2025, 52) === 20251228 && C.isoWeekEndYmd(2026, 24) === 20260614);

  // H6 快照往返
  SNAP.save(dir, { sig: [], files: e.files, dims: e.dims, store: e.store, flow: e.flow, hasFlow: e.hasFlow, flowDate: e.flowDate, flowRuns: e.flowRuns, flowByRun: e.flowByRun, fin: e.fin, finMeta: e.finMeta, hasFin: e.hasFin, idc: e.idc, idcMeta: e.idcMeta, hasIdc: e.hasIdc, quality: e.quality });
  const snap = SNAP.load(dir, []);
  ok('H6 快照带回 flowRuns/flowByRun/quality', snap && snap.flowRuns.join() === e.flowRuns.join() && Object.keys(snap.flowByRun).length === 3 && snap.quality && snap.quality.level === e.quality.level, snap && { runs: snap.flowRuns, q: !!snap.quality });
  const e2 = new Engine(dir); e2._applySnapshot(snap);
  ok('H6b 装回后 flowAt 可用、meta().flowRuns 是日期串', e2.flowAt(20260615).run === R1 && e2.meta().flowRuns.join() === [R1, R2, latest].map(C.ymdToStr).join());

  dirs.forEach(d => { try { fs.rmSync(d, { recursive: true, force: true }); } catch (x) {} });
  console.log(f ? (f + ' FAILED') : 'ALL PASS'); process.exit(f ? 1 : 0);
})().catch(e => { console.log('FAIL 未捕获: ' + (e && e.stack || e)); process.exit(1); });

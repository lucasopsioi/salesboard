// scripts/worker-refresh.test.js — 合并建仓挪进解析子进程（2026-09-21）：主进程只装快照，产物必须与老路径**字节一致**
//   A  主进程老路径：Engine.refresh 直接跑 demo-data（合成数据）
//   B  子进程 refresh：parse-worker 收 {type:'refresh'} → 解析+合并+写快照；主进程 reloadFromSnapshot() 装回
//      对比：snapshot.bin sha256、每个缓存文件 sha256、meta()、数据质量报告 —— 四项全等；进度事件含 scan/file/merge/done
//   C  parse-host.runRefresh（纯 Node child_process 分支）：进度带 worker:true，done 带 parsedCount 与 timing，结果全等
//   D  单源刷新：invalidateScope('stockflow') 后 runRefresh 只重解进销存文件（parsedCount = 进销存文件数），结果仍全等
//   E  取消：第一个文件后 cancel → canceled:true、引擎无数据；随后再 runRefresh 能正常完成（状态复位）
//   F  reloadFromSnapshot 在快照签名不匹配时返回 null（主进程会退回老路径而不是装错快照）
// demo-data 不存在时跳过（node scripts/make-demo-data.js 生成）。
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto'), cp = require('child_process');
const root = path.join(__dirname, '..');
const { Engine } = require(path.join(root, 'engine-core.js'));
const PH = require(path.join(root, 'parse-host.js'));
const demo = path.join(root, 'demo-data');
const stockflow = path.join(demo, 'stockflow'), flow = path.join(demo, 'flow'), fin = path.join(demo, 'finance');
if (!fs.existsSync(path.join(stockflow, '进销存长表.csv'))) { console.log('SKIP demo-data 不存在（node scripts/make-demo-data.js 生成）'); process.exit(0); }

let f = 0; const ok = (n, c, d) => { console.log((c ? 'PASS ' : 'FAIL ') + n + (!c && d !== undefined ? '  << ' + JSON.stringify(d).slice(0, 400) : '')); if (!c) f++; };
const dirs = [];
const mk = (tag) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-wr-' + tag + '-')); dirs.push(d); return d; };
const setup = (dir) => { const e = new Engine(dir); e.setFolder(stockflow); e.setInvFolder(flow); e.setFinFolder(fin); return e; };
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const cacheMap = (dir) => { const cd = path.join(dir, 'cache'); const m = {}; fs.readdirSync(cd).filter(n => n.endsWith('.json')).sort().forEach(n => { m[n] = sha(fs.readFileSync(path.join(cd, n))); }); return JSON.stringify(m); };
const snapHash = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'snapshot.json'), 'utf8')).hash;
const strip = (m) => { const o = JSON.parse(JSON.stringify(m)); ['lastRefresh', 'folder', 'invFolder', 'finFolder', 'idcFolder', 'shipFolder', 'costFolder', 'canceled', 'parsedCount', 'timing', 'worker'].forEach(k => delete o[k]); if (o.quality) delete o.quality.generatedAt; return JSON.stringify(o); };
const stripQ = (q) => { const o = JSON.parse(JSON.stringify(q)); delete o.generatedAt; return JSON.stringify(o); };
function runWorkerRefresh(dir) {
  return new Promise((res) => {
    const c = cp.fork(path.join(root, 'parse-worker.js'), [], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
    const ev = []; let done = null;
    c.on('message', m => { ev.push(m); if (m.type === 'refreshDone') { done = m; c.kill(); res({ ev, done }); } if (m.type === 'fatal') { c.kill(); res({ ev, done: null, fatal: m }); } });
    c.on('exit', code => { if (!done) res({ ev, done: null, code }); });
    c.send({ type: 'refresh', userDir: dir });
  });
}

(async () => {
  // A
  const dA = mk('inproc'); const eA = setup(dA); const evA = [];
  const mA = await eA.refresh(null, d => evA.push(d));
  const doneA = evA.find(d => d.phase === 'done');
  ok('A 主进程老路径：records>0，parsedCount=文件数，done 带 timing（各阶段毫秒）', mA.records > 0 && doneA && doneA.parsedCount === eA.files.length && doneA.timing && typeof doneA.timing.merge === 'number' && typeof doneA.timing.read === 'number' && typeof doneA.timing.snapshot === 'number', { records: mA.records, doneA });

  // B
  const dB = mk('worker'); const eB = setup(dB);
  const w = await runWorkerRefresh(dB);
  const phases = w.ev.filter(m => m.type === 'progress').map(m => m.d.phase);
  ok('B1 子进程 refresh：进度 scan → file×N → merge → done，最后 refreshDone', !!w.done && phases[0] === 'scan' && phases.filter(p => p === 'file').length === eA.files.length && phases.indexOf('merge') > 0 && phases[phases.length - 1] === 'done', { phases, done: w.done });
  ok('B2 子进程 done：parsedCount=文件数、fromSnapshot=false', w.done && w.done.parsedCount === eA.files.length && w.done.records === mA.records, w.done);
  ok('B3 主进程引擎此时仍是空的（装快照前不动旧数据）', eB.meta().records === 0);
  const mB = eB.reloadFromSnapshot();
  ok('B4 reloadFromSnapshot：装回快照，meta() 与 A 一致（去掉路径/时间）', mB && strip(mA) === strip(mB), mB && { records: mB.records });
  ok('B5 snapshot.bin sha256 一致', snapHash(dA) === snapHash(dB), [snapHash(dA), snapHash(dB)]);
  ok('B6 每个缓存文件字节一致，且主进程探测 0 个未缓存', cacheMap(dA) === cacheMap(dB) && eB.uncachedFiles().length === 0);
  ok('B7 数据质量报告一致', stripQ(eA.qualityReport()) === stripQ(eB.qualityReport()));
  ok('B8 主进程 config 已重读子进程写的 fileSigs/lastRefresh', Array.isArray(eB.config.fileSigs) && eB.config.fileSigs.length === eA.files.length && eB.config.lastRefresh > 0);

  // C
  const dC = mk('host'); const eC = setup(dC); const evC = [];
  const mC = await PH.runRefresh(eC, d => evC.push(d));
  const doneC = evC.find(d => d.phase === 'done');
  ok('C1 parse-host.runRefresh：file/merge/done 进度都带 worker:true，done 带 parsedCount=文件数 与 timing，结果与 A 全等', evC.some(d => d.phase === 'file' && d.worker) && evC.some(d => d.phase === 'merge' && d.worker) && doneC && doneC.worker && doneC.parsedCount === eA.files.length && doneC.timing && strip(mA) === strip(mC) && snapHash(dA) === snapHash(dC), { doneC, mC: mC && { records: mC.records, parsedCount: mC.parsedCount } });
  ok('C2 status：最近一次 kind=child、mode=refresh、无回退', PH.status().last && PH.status().last.kind === 'child' && PH.status().last.mode === 'refresh' && !PH.status().last.fallback, PH.status());

  // D 单源刷新
  const n1 = eC.invalidateScope('stockflow');
  const evD = []; const mD = await PH.runRefresh(eC, d => evD.push(d));
  const doneD = evD.find(d => d.phase === 'done');
  const nStockflow = eC.files.filter(fi => fi.path.indexOf(stockflow) === 0).length;
  ok('D1 invalidateScope(stockflow) 作废的缓存数 = 进销存文件数；runRefresh 只重解这些（parsedCount=' + nStockflow + '），其余命中缓存', n1 === nStockflow && nStockflow > 0 && doneD && doneD.parsedCount === nStockflow, { n1, nStockflow, doneD });
  ok('D2 单源刷新后结果仍与 A 全等（快照/meta/缓存）', strip(mA) === strip(mD) && snapHash(dA) === snapHash(dC) && cacheMap(dA) === cacheMap(dC));

  // E 取消 → 再跑
  const dE = mk('cancel'); const eE = setup(dE);
  const mE = await PH.runRefresh(eE, d => { if (d.worker && d.phase === 'file' && d.i === 1) setTimeout(() => PH.cancel(), 0); });
  ok('E1 第一个文件时 cancel：canceled:true，引擎无数据', mE.canceled === true && mE.records === 0, mE);
  ok('E2 取消后空闲：cancel() 回 idle', PH.cancel().idle === true);
  const mE2 = await PH.runRefresh(eE, () => {});
  ok('E3 取消后再 runRefresh 正常完成，结果与 A 全等', !mE2.canceled && strip(mA) === strip(mE2) && snapHash(dA) === snapHash(dE), mE2 && { records: mE2.records });

  // F 签名不匹配 → null
  const dF = mk('mismatch'); const eF = setup(dF);
  await runWorkerRefresh(dF);
  const sj = path.join(dF, 'snapshot.json'); const js = JSON.parse(fs.readFileSync(sj, 'utf8')); js.sig = (js.sig || []).map(s => Object.assign({}, s, { mtime: s.mtime + 1 })); fs.writeFileSync(sj, JSON.stringify(js));
  ok('F1 快照签名不匹配时 reloadFromSnapshot 返回 null，引擎保持无数据', eF.reloadFromSnapshot() === null && eF.meta().records === 0);

  dirs.forEach(d => { try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) {} });
  console.log(f ? (f + ' FAILED') : 'ALL PASS'); process.exit(f ? 1 : 0);
})().catch(e => { console.log('FAIL 未捕获: ' + (e && e.stack || e)); process.exit(1); });

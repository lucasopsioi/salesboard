// scripts/worker-parse.test.js — 解析子进程 vs 主进程老路径：产物必须**字节一致**（2026-09-15 里程碑 6）
//   A  主进程老路径：Engine.refresh 直接解析 demo-data（合成数据）
//   B  子进程路径：parse-worker 先把每个文件解析进缓存 → 主进程 refresh 只命中缓存（parsedCount=0）
//      对比：snapshot.bin 的 sha256、每个缓存文件的 sha256、meta()、数据质量报告 —— 四项全等
//   C  中途取消（第一个文件后 kill）：主进程按老路径补解剩余文件，结果仍与 A 全等
//   D  parse-host.run（纯 Node 走 child_process 分支）：进度带 worker:true、结果一致；cancel() → canceled:true 且引擎无数据
// demo-data 不存在时跳过（node scripts/make-demo-data.js 生成）。
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto'), cp = require('child_process');
const root = path.join(__dirname, '..');
const { Engine } = require(path.join(root, 'engine-core.js'));
const demo = path.join(root, 'demo-data');
const stockflow = path.join(demo, 'stockflow'), flow = path.join(demo, 'flow'), fin = path.join(demo, 'finance');
if (!fs.existsSync(path.join(stockflow, '进销存长表.csv'))) { console.log('SKIP demo-data 不存在（node scripts/make-demo-data.js 生成）'); process.exit(0); }

let f = 0; const ok = (n, c, d) => { console.log((c ? 'PASS ' : 'FAIL ') + n + (!c && d !== undefined ? '  << ' + JSON.stringify(d).slice(0, 400) : '')); if (!c) f++; };
const dirs = [];
const mk = (tag) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-wp-' + tag + '-')); dirs.push(d); return d; };
const setup = (dir) => { const e = new Engine(dir); e.setFolder(stockflow); e.setInvFolder(flow); e.setFinFolder(fin); return e; };
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const cacheMap = (dir) => { const cd = path.join(dir, 'cache'); const m = {}; fs.readdirSync(cd).filter(n => n.endsWith('.json')).sort().forEach(n => { m[n] = sha(fs.readFileSync(path.join(cd, n))); }); return m; };
const snapHash = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'snapshot.json'), 'utf8')).hash;
/* 只剔非数据字段：时间戳、路径、parsedCount（5 vs 0 正是「主进程没重解」的证据，B4 单独断言） */
const strip = (m) => { const o = JSON.parse(JSON.stringify(m)); ['lastRefresh', 'folder', 'invFolder', 'finFolder', 'idcFolder', 'shipFolder', 'costFolder', 'canceled', 'parsedCount', 'timing'].forEach(k => delete o[k]); if (o.quality) delete o.quality.generatedAt; if (o.quality) delete o.quality.generatedAt; return JSON.stringify(o); };
const stripQ = (q) => { const o = JSON.parse(JSON.stringify(q)); delete o.generatedAt; return JSON.stringify(o); };
function runWorker(dir, files, opts) {
  return new Promise((res) => {
    const c = cp.fork(path.join(root, 'parse-worker.js'), [], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
    const ev = []; let done = false;
    c.on('message', m => { ev.push(m); if (opts && opts.killAfterFirstFile && m.type === 'file' && m.i === 1) c.kill(); if (m.type === 'done') { done = true; c.kill(); res({ ev, done }); } });
    c.on('exit', code => { if (!done) res({ ev, done: false, code }); });
    c.send({ type: 'parse', userDir: dir, files });
  });
}

(async () => {
  // A
  const dA = mk('inproc'); const eA = setup(dA); const evA = [];
  const mA = await eA.refresh(null, d => evA.push(d));
  const doneA = evA.find(d => d.phase === 'done');
  ok('A 主进程老路径解析成功（records>0，parsedCount=文件数）', mA.records > 0 && doneA && doneA.parsedCount === eA.files.length, { records: mA.records, doneA });

  // B
  const dB = mk('worker'); const eB = setup(dB); const un = eB.uncachedFiles();
  ok('B1 冷启动：全部文件未缓存，数量与 A 一致', un.length === eA.files.length && un.length > 0, un.length);
  const w = await runWorker(dB, un);
  ok('B2 子进程：每文件一条 file 进度 + parsed，最后 done，无 error', w.done && w.ev.filter(m => m.type === 'file').length === un.length && w.ev.filter(m => m.type === 'parsed').length === un.length && !w.ev.some(m => m.type === 'error'), w.ev.filter(m => m.type !== 'file' && m.type !== 'parsed'));
  ok('B3 子进程之后主进程探测：0 个未缓存', eB.uncachedFiles().length === 0);
  const evB = []; const mB = await eB.refresh(null, d => evB.push(d));
  const doneB = evB.find(d => d.phase === 'done');
  ok('B4 主进程 refresh 未重解任何文件（parsedCount=0）', doneB && doneB.parsedCount === 0, doneB);
  ok('B5 snapshot.bin sha256 一致', snapHash(dA) === snapHash(dB), [snapHash(dA), snapHash(dB)]);
  ok('B6 每个缓存文件字节一致', JSON.stringify(cacheMap(dA)) === JSON.stringify(cacheMap(dB)), { a: Object.keys(cacheMap(dA)).length, b: Object.keys(cacheMap(dB)).length });
  ok('B7 meta() 一致（去掉路径/时间）', strip(mA) === strip(mB));
  ok('B8 数据质量报告一致', stripQ(eA.qualityReport()) === stripQ(eB.qualityReport()));

  // C
  const dC = mk('cancel'); const eC = setup(dC);
  const wc = await runWorker(dC, eC.uncachedFiles(), { killAfterFirstFile: true });
  ok('C1 第一个文件后 kill：子进程未 done', !wc.done, wc);
  const mC = await eC.refresh(null, () => {});
  ok('C2 取消后主进程补解剩余文件：结果与 A 全等', snapHash(dA) === snapHash(dC) && strip(mA) === strip(mC) && JSON.stringify(cacheMap(dA)) === JSON.stringify(cacheMap(dC)));

  // D
  const PH = require(path.join(root, 'parse-host.js'));
  const dD = mk('host'); const eD = setup(dD); const evD = [];
  const mD = await PH.run(eD, d => evD.push(d), () => eD.refresh(null, d => evD.push(d)));
  const doneD = evD.find(d => d.phase === 'done');
  ok('D1 parse-host.run：子进程进度带 worker:true，主进程 done 且 parsedCount=0，结果与 A 全等', evD.some(d => d.worker) && doneD && doneD.parsedCount === 0 && snapHash(dA) === snapHash(dD) && strip(mA) === strip(mD), { worker: evD.filter(d => d.worker).length, doneD });
  ok('D2 status：最近一次统计 kind=child，parsed=文件数', PH.status().last && PH.status().last.kind === 'child' && PH.status().last.parsed === un.length, PH.status());
  const dE = mk('hostcancel'); const eE = setup(dE);
  const mE = await PH.run(eE, d => { if (d.worker && d.i === 1) setTimeout(() => PH.cancel(), 0); }, () => eE.refresh(null, () => {}));
  ok('D3 parse-host 取消：返回 canceled:true，引擎保持无数据，不跑 refresh', mE.canceled === true && mE.records === 0, mE);
  ok('D4 空闲时 cancel() 回 idle', PH.cancel().idle === true);

  dirs.forEach(d => { try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) {} });
  console.log(f ? (f + ' FAILED') : 'ALL PASS'); process.exit(f ? 1 : 0);
})().catch(e => { console.log('FAIL 未捕获: ' + (e && e.stack || e)); process.exit(1); });

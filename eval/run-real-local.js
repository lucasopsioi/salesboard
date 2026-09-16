'use strict';
/* ============================================================
   eval/run-real-local.js —— 本机不出网的真实数据回归（2026-09-15 里程碑 9b）
   用法：
     node eval/run-real-local.js --data "D:\真实底表根目录"            # 阶段 A：口径独立重算核验（不调任何模型，数据不出机）
     node eval/run-real-local.js --data "..." --llm                     # + 阶段 B：参数化题集走本地模型（默认 LM Studio http://127.0.0.1:1234/v1）
     node eval/run-real-local.js --data "..." --llm --gguf "<模型>.gguf"  # 阶段 B 用 node-llama-cpp 直读模型
     node eval/run-real-local.js --demo                                 # 用合成 demo-data 演练整条链（可入库的记录）
   规则：
     · --data 时默认**脱敏**输出（产品→P1/P2…，国家→C1/C2…；映射表只留在内存），--no-mask 才显示真名
     · 真实数据记录只写 eval/runs-real/（gitignore）；解析缓存 eval/.engine-cache-real/
     · 阶段 B 的模型地址必须是本机（localhost/127.0.0.1）或 --gguf；要发云端得显式 --allow-cloud-real（run-eval.js 同样会再拦一次）
   阶段 A 核什么（口径 = 用户 2026-08 定的规则，见 real-caliber-core.js）：
     · 每个分组维度（产品/国家/产品线/系列）里累计SO 最大的前 N 个取值：累计SO/SI、去年同期、同比、渠道库存 —— 独立重算 vs report 逐项相等
     · 平板口径行再核 近4周SO 与 DOS；音频（延迟报量）只核累计/同期/库存
     · 分组行相加 = 合计行；不同分组维度的合计互相相等（没有漏行/重复计数）
   ============================================================ */
const fs = require('fs'), path = require('path');
const { execFileSync } = require('child_process');
const { mountEngine, buildRegistry } = require('./engine-tools.js');
const RC = require('./real-caliber-core.js');

const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 ? argv[i + 1] : d; };
const has = (n) => argv.indexOf('--' + n) >= 0;
const DEMO = has('demo');
const DATA = arg('data', '');
if (!DATA && !DEMO) { console.error('用法：node eval/run-real-local.js --data <真实底表根目录> [--llm] [--gguf x] [--no-mask] [--top N]，或 --demo'); process.exit(2); }
const ROOT = path.join(__dirname, '..');
const root = DEMO ? path.join(ROOT, 'demo-data') : DATA;
const REAL = !DEMO;
const MASK = REAL && !has('no-mask');
const TOP = +arg('top', 5) || 5;
const BASE = (arg('base', 'http://127.0.0.1:1234/v1') || '').replace(/\/$/, '');
const GGUF = arg('gguf', '');
const LLM = has('llm');
const ALLOW_CLOUD = has('allow-cloud-real');
const runsDir = path.join(__dirname, REAL ? 'runs-real' : 'runs');
const near = (a, b, tol) => (a == null && b == null) || (a != null && b != null && Math.abs(a - b) <= (tol == null ? 1e-9 : tol));

/* 脱敏：同一真名固定映射 */
const maskMap = {}; const counters = {};
function mask(dim, name) {
  if (!MASK) return name;
  const k = dim + '|' + name; if (maskMap[k]) return maskMap[k];
  const pre = { product: 'P', country: 'C', line: 'L', series: 'S', family: 'F', model: 'M', cluster: 'R' }[dim] || 'X';
  counters[pre] = (counters[pre] || 0) + 1; maskMap[k] = pre + counters[pre]; return maskMap[k];
}

(async () => {
  const t0 = Date.now();
  const dirs = { stockflow: path.join(root, 'stockflow'), fin: path.join(root, 'finance'), flow: path.join(root, 'flow') };
  Object.keys(dirs).forEach(k => { if (!fs.existsSync(dirs[k])) dirs[k] = undefined; });
  if (!dirs.stockflow) { console.error('根目录下没有 stockflow 子目录: ' + root); process.exit(2); }
  const engine = await mountEngine({ stockflow: dirs.stockflow, fin: dirs.fin, flow: dirs.flow, cacheDir: REAL ? path.join(__dirname, '.engine-cache-real') : undefined });
  const R = buildRegistry(engine);
  const meta = await R.meta();
  const s = engine.store;
  if (!s || !s.n) { console.error('数据为空'); process.exit(2); }
  console.log((REAL ? '[真实数据·本机·' + (MASK ? '脱敏' : '真名') + '] ' : '[合成 demo-data] ') + '记录 ' + s.n + ' 条，数据截至 ' + meta.to + (meta.from ? '（起 ' + meta.from + '）' : ''));

  let checks = 0, fails = 0; const findings = [];
  const ok = (name, cond, extra) => { checks++; if (!cond) { fails++; findings.push(name + (extra ? '  ← ' + extra : '')); } console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond ? '' : '   ← ' + (extra || ''))); };

  /* ---- 阶段 A：口径独立重算 ---- */
  const AU = (() => { try { const C = require(path.join(ROOT, 'engine-core.js')); return C.audioDimInfo(s); } catch (e) { return null; } })();
  const isAudioRow = (dim, name) => {   // 该分组取值里是否含音频行（只用引擎的“哪些是音频”分类，不用它的算法）
    if (!AU) return false; const codes = s.dimCode[dim], code = s.dimDict[dim].indexOf(name); const ac = s.dimCode[AU.dim];
    for (let i = 0; i < s.n; i++) { if (codes[i] === code && AU.codes.has(ac[i])) return true; } return false;
  };
  const DIMS = ['product', 'country', 'line', 'series'].filter(d => s.dimCode[d]);
  const totals = {};
  for (const dim of DIMS) {
    const rep = await R.report({ groupDim: dim });
    if (!rep || !rep.rows || !rep.rows.length) { ok('report(' + dim + ') 有行', false, '空'); continue; }
    totals[dim] = rep.total;
    const top = rep.rows.slice().sort((a, b) => b.cumCur - a.cumCur).slice(0, TOP);
    let sumCum = 0, sumInv = 0, sumPrev = 0; rep.rows.forEach(r => { sumCum += r.cumCur; sumInv += r.inv; sumPrev += r.cumPrev; });
    ok('[' + dim + '] 分组行相加 = 合计行（累计SO/去年同期/库存）', sumCum === rep.total.cumCur && sumInv === rep.total.inv && sumPrev === rep.total.cumPrev, sumCum + '/' + rep.total.cumCur + ' ' + sumInv + '/' + rep.total.inv);
    for (const row of top) {
      const m = mask(dim, row.key);
      const rc = RC.recompute(s, dim, row.key);
      if (!rc) { ok('[' + dim + '] ' + m + ' 可重算', false, '取值不在 store'); continue; }
      const au = row.hasAu ? true : isAudioRow(dim, row.key);
      ok('[' + dim + '] ' + m + ' 累计SO 年初至今：重算 ' + rc.cumCur + ' = report ' + row.cumCur, rc.cumCur === row.cumCur, rc.cumCur + ' vs ' + row.cumCur);
      ok('[' + dim + '] ' + m + ' 去年同期（同月日截止）：重算 ' + rc.cumPrev + ' = report ' + row.cumPrev, rc.cumPrev === row.cumPrev, rc.cumPrev + ' vs ' + row.cumPrev);
      ok('[' + dim + '] ' + m + ' 同比 = 累计/同期−1', near(rc.yoy, row.yoy, 1e-9), rc.yoy + ' vs ' + row.yoy);
      ok('[' + dim + '] ' + m + ' 累计SI：重算 ' + rc.siCur + ' = report ' + row.siCur, rc.siCur === row.siCur, rc.siCur + ' vs ' + row.siCur);
      ok('[' + dim + '] ' + m + ' 渠道库存 = 最新期快照（不跨期相加）：' + rc.inv + ' = ' + row.inv, rc.inv === row.inv, rc.inv + ' vs ' + row.inv);
      if (!au) {
        ok('[' + dim + '] ' + m + ' 近4周SO（ISO 4 整周窗口 ' + rc.window.start + '..' + rc.window.end + '）：' + rc.last4 + ' = ' + row.last4, rc.last4 === row.last4, rc.last4 + ' vs ' + row.last4);
        ok('[' + dim + '] ' + m + ' DOS = 库存×28÷近4周SO：' + rc.dos + ' = ' + row.dos, rc.dos === row.dos, rc.dos + ' vs ' + row.dos);
      } else {
        console.log('   （' + m + ' 含音频延迟报量单元，DOS 按单元各自 W_last 窗口，此处不核）');
      }
    }
  }
  const dimsWithTotal = Object.keys(totals);
  for (let i = 1; i < dimsWithTotal.length; i++) {
    const a = totals[dimsWithTotal[0]], b = totals[dimsWithTotal[i]];
    ok('合计一致：' + dimsWithTotal[0] + ' vs ' + dimsWithTotal[i] + '（累计SO/SI/库存/DOS）', a.cumCur === b.cumCur && a.siCur === b.siCur && a.inv === b.inv && a.dos === b.dos, JSON.stringify([a.cumCur, b.cumCur, a.inv, b.inv]));
  }
  // 全局：最新日所在年就是“今年”，同期年 = 去年
  const rep0 = await R.report({ groupDim: DIMS[0] });
  ok('年份锚点：report.curYear = 最新日所在年，prevYear = 去年', rep0.curYear === Math.floor(s.maxYmd / 10000) && rep0.prevYear === rep0.curYear - 1, rep0.curYear + '/' + rep0.prevYear);
  const dq = await R.dataQuality(); const issues = (dq && dq.issues) || [];
  console.log('数据质量报告：' + (dq && dq.summary ? JSON.stringify(dq.summary).slice(0, 200) : '—') + '，问题 ' + issues.length + ' 条' + (issues.length ? '（' + issues.slice(0, 3).map(x => x.code || x).join('、') + (issues.length > 3 ? '…' : '') + '）' : ''));

  const recA = { at: new Date().toISOString(), mode: REAL ? 'real-local' : 'demo', masked: MASK, root: REAL ? '(隐去)' : root, records: s.n, to: meta.to, checks, fails, findings, ms: Date.now() - t0 };
  fs.mkdirSync(runsDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const outFile = path.join(runsDir, 'real-local-' + stamp + '.json');
  console.log('\n阶段 A 口径核验：' + (checks - fails) + ' / ' + checks + (fails ? '  ★ 有 ' + fails + ' 项不一致' : '  全部一致'));

  /* ---- 阶段 B：本地模型 + 参数化题集（可选） ---- */
  let recB = null;
  if (LLM) {
    const local = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/i.test(BASE);
    if (REAL && !GGUF && !local && !ALLOW_CLOUD) { console.error('⚠️ 拒绝：真实数据只能走本机模型（localhost/127.0.0.1 或 --gguf）；确认要发云端请显式 --allow-cloud-real'); fs.writeFileSync(outFile, JSON.stringify(recA, null, 1)); process.exit(2); }
    const args = [path.join(__dirname, 'run-eval.js'), '--paramset', '--data', root];
    if (GGUF) args.push('--gguf', GGUF); else args.push('--base', BASE);
    if (ALLOW_CLOUD) args.push('--allow-cloud-real');
    console.log('\n阶段 B：本地模型跑参数化题集（' + (GGUF ? 'gguf' : BASE) + '）…');
    let out = ''; let code = 0;
    try { out = execFileSync(process.execPath, args, { cwd: ROOT, encoding: 'utf8', stdio: 'pipe', timeout: 3600000 }); }
    catch (e) { out = String((e.stdout || '') + (e.stderr || '')); code = e.status; }
    const lines = out.split('\n').filter(l => /准确率|正确|PASS|FAIL|RED|HALF|MISS|共 \d+ 题/.test(l)).slice(-30);
    lines.forEach(l => console.log('   ' + l));
    recB = { base: GGUF ? 'gguf' : BASE, exit: code, tail: lines };
  }
  fs.writeFileSync(outFile, JSON.stringify({ A: recA, B: recB }, null, 1));
  console.log('记录 → ' + outFile + (MASK ? '（已脱敏）' : ''));
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error('FAIL 未捕获: ' + (e && e.stack || e)); process.exit(1); });

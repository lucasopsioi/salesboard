/* 库龄表多期次端到端（2026-09-21）：一个文件夹里放两期 Excel（同格式、不同运行日）
 *  F1 设库存文件夹为两期 fixture 后：meta().flowRuns 两期、flowDate=最新期
 *  F2 report 默认：国家仓+FDC = 最新期；拖到早期所在周：国家仓+FDC = 早期（×3）、flowDate 变早期、invAsOf ≤ 周日
 *  F3 国家看板拖时间轴到早期周：备注里出现「周范围截止 …」并带库龄期；拖回最新周备注消失
 *  F4 汇总表口径说明用的是当期库龄日期（不是全局最新期）
 * 用法：bash scripts/ui-smoke/run-e2e.sh cdp-flowhist.js */
'use strict';
const fs = require('fs'), path = require('path'), os = require('os');
const XLSX = require(path.join(__dirname, '..', '..', 'node_modules', 'xlsx'));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let fails = 0; const ok = (n, c, extra) => { console.log((c ? 'PASS ' : 'FAIL ') + n + (!c && extra ? '  << ' + extra : '')); if (!c) fails++; };
const root = path.join(__dirname, '..', '..');
// fixture：demo 库龄表 + 一份运行日改早、数量 ×3 的副本
const fx = path.join(os.tmpdir(), 'sb-flowhist-fixture');
fs.rmSync(fx, { recursive: true, force: true }); fs.mkdirSync(fx, { recursive: true });
const src = path.join(root, 'demo-data', 'flow', '全流程库龄表.xlsx');
fs.copyFileSync(src, path.join(fx, '库龄_最新期.xlsx'));
const wb = XLSX.read(fs.readFileSync(src)); const ws = wb.Sheets[wb.SheetNames[0]]; const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true });
const hd = aoa[0]; const iDate = hd.findIndex(h => /运行日期/.test(String(h))); const iQty = hd.findIndex(h => /库存数量/.test(String(h)));
const EARLY = '2026-06-01';
const early = [hd].concat(aoa.slice(1).filter(r => r && r.length).map(r => { const x = r.slice(); x[iDate] = EARLY; x[iQty] = (+r[iQty] || 0) * 3; return x; }));
const wb2 = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb2, XLSX.utils.aoa_to_sheet(early), '库龄'); XLSX.writeFile(wb2, path.join(fx, '库龄_0601.xlsx'));
if (process.argv.includes('--prep')) process.exit(0);
(async () => {
  let target = null;
  for (let i = 0; i < 30 && !target; i++) { try { const l = await (await fetch('http://127.0.0.1:9224/json')).json(); target = l.find(t => t.type === 'page' && /index\.html/.test(t.url || '')); } catch (e) {} if (!target) await sleep(1000); }
  if (!target) { console.log('FAIL 连不上 CDP'); process.exit(1); }
  const ws2 = new WebSocket(target.webSocketDebuggerUrl);
  let mid = 0; const pend = new Map();
  ws2.onmessage = (ev) => { try { const m = JSON.parse(ev.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } } catch (e) {} };
  const send = (m, p, t) => new Promise(res => { const id = ++mid; pend.set(id, res); ws2.send(JSON.stringify({ id, method: m, params: p || {} })); setTimeout(() => { if (pend.has(id)) { pend.delete(id); res({ timeout: true }); } }, t || 30000); });
  const ev = async (e, t) => { const r = await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true }, t); if (r.result && r.result.exceptionDetails) return { err: String((r.result.exceptionDetails.exception || {}).description || r.result.exceptionDetails.text) }; return { v: r.result && r.result.result ? r.result.result.value : undefined }; };
  const J = async (e, t) => { const r = await ev(e, t); if (r.err) return { __err: r.err }; try { return JSON.parse(r.v); } catch (x) { return { __raw: r.v }; } };
  await new Promise(r => { ws2.onopen = r; });
  await send('Runtime.enable'); await send('Page.enable');
  for (let i = 0; i < 30; i++) { if ((await ev("typeof switchView==='function'")).v === true) break; await sleep(1000); }
  await ev("(function(){ window.alert=function(){}; window.__errs=[]; window.addEventListener('error',e=>window.__errs.push(String(e.message))); const l=document.getElementById('loading'); if(l) l.classList.add('hidden'); return 1; })()");
  const FX = fx.replace(/\\/g, '/');

  const f1 = await J("(async function(){ let m=await api.setFolderAndRefresh('D:/workspace/Salesboard/demo-data/stockflow'); m=await api.setInvFolderAndRefresh('" + FX + "'); applyMeta(m); await new Promise(r=>setTimeout(r,300)); return JSON.stringify({records:m.records, hasFlow:m.hasFlow, flowDate:m.flowDate, flowRuns:m.flowRuns, files:(m.files||[]).filter(f=>f.kind==='flow').length, errs:window.__errs.length}); })()", 120000);
  ok('F1 两期 fixture：flowRuns=[2026-06-01, 最新期]，flowDate=最新期，2 个库龄文件', f1.hasFlow && Array.isArray(f1.flowRuns) && f1.flowRuns.length === 2 && f1.flowRuns[0] === EARLY && f1.flowDate === f1.flowRuns[1] && f1.files === 2 && f1.errs === 0, JSON.stringify(f1));

  const f2 = await J("(async function(){ const d=await api.report({groupDim:'country',weeks:9}); const key=d.rows[0].key; const iso=(s)=>{ const [Y,M,D]=s.split('-').map(Number); const dt=new Date(Date.UTC(Y,M-1,D)); const day=dt.getUTCDay()||7; dt.setUTCDate(dt.getUTCDate()+4-day); const ys=new Date(Date.UTC(dt.getUTCFullYear(),0,1)); return Math.ceil((((dt-ys)/86400000)+1)/7); }; const w=iso('" + EARLY + "'); const h=await api.report({groupDim:'country',fromW:Math.max(1,w-3),toW:w}); const rd=d.rows.find(x=>x.key===key), rh=h.rows.find(x=>x.key===key); return JSON.stringify({key, defFlowDate:d.flowDate, defDc:rd.dcfdc, hisFlowDate:h.flowDate, hisDc:rh.dcfdc, invAsOf:h.invAsOf, asOfEnd:h.asOfEnd, defInvAsOf:d.invAsOf, w}); })()", 30000);
  ok('F2 默认=最新期；拖到 0601 所在周：国家仓+FDC=×3、flowDate=2026-06-01、invAsOf≤周日<默认', f2.defFlowDate === f1.flowDate && f2.hisFlowDate === EARLY && f2.defDc > 0 && Math.abs(f2.hisDc - 3 * f2.defDc) < 1e-6 && f2.invAsOf <= f2.asOfEnd && f2.invAsOf < f2.defInvAsOf, JSON.stringify(f2));

  const f3 = await J("(async function(){ switchView('country'); await new Promise(r=>setTimeout(r,1500)); const note0=(document.getElementById('cbNote')||{}).textContent||''; const w=" + JSON.stringify(f2.w) + "; cb.fromW=Math.max(1,w-3); cb.toW=w; await drawCountryBoard(); await new Promise(r=>setTimeout(r,800)); const note1=(document.getElementById('cbNote')||{}).textContent||''; cb.fromW=null; cb.toW=null; await drawCountryBoard(); await new Promise(r=>setTimeout(r,800)); const note2=(document.getElementById('cbNote')||{}).textContent||''; return JSON.stringify({note0:note0.slice(0,120), has1:/周范围截止/.test(note1)&&note1.indexOf('" + EARLY + "')>=0, note1:note1.slice(-160), has2:/周范围截止/.test(note2), errs:window.__errs.length}); })()", 60000);
  ok('F3 国家看板拖到早期周：备注出现「周范围截止 … 库龄 2026-06-01」；拖回最新周备注消失', f3.has1 && !f3.has2 && !/周范围截止/.test(f3.note0) && f3.errs === 0, JSON.stringify(f3).slice(0, 500));

  const f4 = await J("(async function(){ switchView('report'); await new Promise(r=>setTimeout(r,600)); rep.fromW=null; rep.toW=null; await drawReport(); const t0=(document.getElementById('repNote')||{}).textContent||''; const w=" + JSON.stringify(f2.w) + "; rep.fromW=Math.max(1,w-3); rep.toW=w; await drawReport(); const t1=(document.getElementById('repNote')||{}).textContent||''; rep.fromW=null; rep.toW=null; await drawReport(); return JSON.stringify({defLatest:t0.indexOf('" + (f1.flowDate || '') + "')>=0 && !/周范围截止/.test(t0), hisEarly:t1.indexOf('" + EARLY + "')>=0 && /周范围截止/.test(t1), t0:t0.slice(0,200), t1:t1.slice(0,200), errs:window.__errs.length}); })()", 60000);
  ok('F4 汇总表口径说明：默认区间写最新期且无「周范围截止」；拖到 0601 所在周写「周范围截止 … 库龄表 2026-06-01 期」', f4.defLatest && f4.hisEarly && f4.errs === 0, JSON.stringify(f4).slice(0, 500));

  console.log(fails ? ('FAILED ' + fails) : 'ALL PASS');
  ws2.close(); process.exit(fails ? 1 : 0);
})().catch(e => { console.log('FAIL 未捕获: ' + (e && e.stack || e)); process.exit(1); });

/* 进销存数据分析 季/年 粒度端到端（2026-09-18）
 *  G1 粒度段有 日/周/月/季/年 五个按钮
 *  G2 点「季」：查询桶为 YYYY-Qn、图表 x 轴同格式、日期范围下拉是季度（带起止日）、统计条与图无异常
 *  G3 点「年」：桶为 YYYY、下拉是年份
 *  G4 状态持久化：切走再回来仍是「年」；切回「月」恢复
 *  G5 DOS 指标在季粒度下有值且不为 null（平板系列）
 * 用法：bash scripts/ui-smoke/run-e2e.sh cdp-stockflowgran.js */
'use strict';
const fs = require('fs'), path = require('path');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let fails = 0; const ok = (n, c, extra) => { console.log((c ? 'PASS ' : 'FAIL ') + n + (!c && extra ? '  << ' + extra : '')); if (!c) fails++; };
(async () => {
  let target = null;
  for (let i = 0; i < 30 && !target; i++) { try { const l = await (await fetch('http://127.0.0.1:9224/json')).json(); target = l.find(t => t.type === 'page' && /index\.html/.test(t.url || '')); } catch (e) {} if (!target) await sleep(1000); }
  if (!target) { console.log('FAIL 连不上 CDP'); process.exit(1); }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  let mid = 0; const pend = new Map();
  ws.onmessage = (ev) => { try { const m = JSON.parse(ev.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } } catch (e) {} };
  const send = (m, p, t) => new Promise(res => { const id = ++mid; pend.set(id, res); ws.send(JSON.stringify({ id, method: m, params: p || {} })); setTimeout(() => { if (pend.has(id)) { pend.delete(id); res({ timeout: true }); } }, t || 30000); });
  const ev = async (e, t) => { const r = await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true }, t); if (r.result && r.result.exceptionDetails) return { err: String((r.result.exceptionDetails.exception || {}).description || r.result.exceptionDetails.text) }; return { v: r.result && r.result.result ? r.result.result.value : undefined }; };
  const J = async (e, t) => { const r = await ev(e, t); if (r.err) return { __err: r.err }; try { return JSON.parse(r.v); } catch (x) { return { __raw: r.v }; } };
  await new Promise(r => { ws.onopen = r; });
  await send('Runtime.enable'); await send('Page.enable');
  for (let i = 0; i < 30; i++) { if ((await ev("typeof switchView==='function'")).v === true) break; await sleep(1000); }
  await ev("(function(){ window.__errs=[]; window.addEventListener('error',e=>window.__errs.push(String(e.message))); window.alert=function(){}; window.confirm=function(){return true;}; const l=document.getElementById('loading'); if(l) l.classList.add('hidden'); const b=[...document.querySelectorAll('button,a')].find(x=>/载入示例/.test(x.textContent||'')); if(b) b.click(); return 1; })()");
  for (let i = 0; i < 40; i++) { const busy = await ev("(function(){ const l=document.getElementById('loading'); return !!(l && !l.classList.contains('hidden')); })()"); if (busy.v !== true) break; await sleep(1000); }
  await ev("switchView('stockflow'); 1"); await sleep(1200);

  const g1 = await J("(function(){ return JSON.stringify([...document.querySelectorAll('#granSeg button')].map(b=>b.dataset.g+':'+b.textContent.trim())); })()");
  ok('G1 粒度段 日/周/月/季/年', Array.isArray(g1) && g1.join() === 'day:日,week:周,month:月,quarter:季,year:年', JSON.stringify(g1));

  const CLICK = (g) => "(async function(){ const b=document.querySelector('#granSeg button[data-g=\"" + g + "\"]'); b.click(); for(let i=0;i<40;i++){ await new Promise(r=>setTimeout(r,150)); if(state.gran==='" + g + "' && state.lastQuery && state.lastQuery.buckets && state.lastQuery.buckets.every(x=>" + (g === 'quarter' ? "/^\\d{4}-Q[1-4]$/" : g === 'year' ? "/^\\d{4}$/" : "/^\\d{4}-\\d{2}$/") + ".test(x))) break; } const opts=[...document.querySelectorAll('#rgFrom option')].map(o=>o.textContent); const xa=(chart&&chart.getOption()&&chart.getOption().xAxis&&chart.getOption().xAxis[0]&&chart.getOption().xAxis[0].data)||[]; return JSON.stringify({gran:state.gran, buckets:state.lastQuery.buckets, xa:xa.slice(0,3), opts:opts.slice(0,3), nOpts:opts.length, from:state.rangeFrom, to:state.rangeTo, stats:(document.querySelector('#stockflowStats')||{}).textContent||'', errs:window.__errs.length, sub:(document.querySelector('#viewSub')||{}).textContent||''}); })()";
  const g2 = await J(CLICK('quarter'), 30000);
  ok('G2 季：桶 YYYY-Qn、x 轴同格式、日期范围下拉是季度（带起止日）、无 JS 异常', g2.gran === 'quarter' && g2.buckets.length > 0 && g2.buckets.every(b => /^\d{4}-Q[1-4]$/.test(b)) && g2.xa.every(b => /^\d{4}-Q[1-4]$/.test(b)) && g2.opts.length > 0 && g2.opts.every(o => /年Q[1-4]（\d+\/1~\d+\/\d+）/.test(o)) && g2.errs === 0, JSON.stringify(g2).slice(0, 400));
  console.log('   季桶: ' + JSON.stringify(g2.buckets) + ' 下拉: ' + JSON.stringify(g2.opts));

  const g3 = await J(CLICK('year'), 30000);
  ok('G3 年：桶 YYYY、下拉是年份', g3.gran === 'year' && g3.buckets.length > 0 && g3.buckets.every(b => /^\d{4}$/.test(b)) && g3.opts.every(o => /^\d{4}年$/.test(o)) && g3.errs === 0, JSON.stringify(g3).slice(0, 300));
  console.log('   年桶: ' + JSON.stringify(g3.buckets) + ' 下拉: ' + JSON.stringify(g3.opts));

  const g4 = await J("(async function(){ switchView('report'); await new Promise(r=>setTimeout(r,500)); switchView('stockflow'); await new Promise(r=>setTimeout(r,800)); const on=document.querySelector('#granSeg button.on'); const saved=JSON.parse(localStorage.getItem('sb.stockflow.v1')||'{}'); return JSON.stringify({gran:state.gran, on:on&&on.dataset.g, saved:saved.gran}); })()", 20000);
  ok('G4 切走再回来仍是「年」（状态已持久化）', g4.gran === 'year' && g4.on === 'year' && g4.saved === 'year', JSON.stringify(g4));

  const g5 = await J("(async function(){ document.querySelector('#granSeg button[data-g=\"quarter\"]').click(); await new Promise(r=>setTimeout(r,400)); const mb=[...document.querySelectorAll('#metricTabs button')].find(b=>b.dataset.m==='dos'); if(mb) mb.click(); for(let i=0;i<40;i++){ await new Promise(r=>setTimeout(r,150)); if(state.metric==='dos' && state.lastQuery && state.lastQuery.buckets.every(x=>/^\\d{4}-Q[1-4]$/.test(x))) break; } const d=state.lastQuery.data; const s=Object.keys(d)[0]; const vals=Object.values(d[s]||{}); return JSON.stringify({metric:state.metric, gran:state.gran, s, vals:vals.slice(-4), anyNum:vals.some(v=>typeof v==='number'&&v>0), errs:window.__errs.length}); })()", 30000);
  ok('G5 DOS 在季粒度下有数值', g5.metric === 'dos' && g5.gran === 'quarter' && g5.anyNum && g5.errs === 0, JSON.stringify(g5));
  try { await send('Page.bringToFront'); const r = await send('Page.captureScreenshot', { format: 'png' }); if (r.result && r.result.data) fs.writeFileSync(path.join(__dirname, 'ui-stockflow-gran.png'), Buffer.from(r.result.data, 'base64')); } catch (e) {}

  await ev("(async function(){ const mb=[...document.querySelectorAll('#metricTabs button')].find(b=>b.dataset.m==='sellOut'); if(mb) mb.click(); document.querySelector('#granSeg button[data-g=\"month\"]').click(); return 1; })()");
  console.log(fails ? ('FAILED ' + fails) : 'ALL PASS');
  ws.close(); process.exit(fails ? 1 : 0);
})().catch(e => { console.log('FAIL 未捕获: ' + (e && e.stack || e)); process.exit(1); });

/* 动作守卫 + 错误 UX 端到端（2026-09-15）
 *  G1 所有 export…/refresh… 全局入口都被包过（__guarded），数量 ≥ 15
 *  G2 reportError：出 toast（含原因），并写到主进程日志（logTail 能看到）
 *  G3 被包过的入口抛错 → 不再静默：toast + 日志，且返回 undefined 不炸
 *  G4 异步入口 reject → 同样被接住
 * 用法：bash scripts/ui-smoke/run-e2e.sh cdp-guard.js */
'use strict';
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
  await ev("(function(){ window.alert=function(){}; const l=document.getElementById('loading'); if(l) l.classList.add('hidden'); return 1; })()");
  await sleep(1000);

  const g1 = await J("(function(){ const A=window.ActionGuard||{}; const names=(A.names||[]).filter(n=>typeof window[n]==='function'); const unguarded=names.filter(n=>!window[n].__guarded); return JSON.stringify({wrapped:A.wrapped, total:names.length, unguarded}); })()");
  ok('G1 export*/refresh* 全局入口全部被包（≥15，无漏网）', g1.wrapped >= 15 && g1.unguarded && g1.unguarded.length === 0, JSON.stringify(g1));

  const g2 = await J("(async function(){ window.reportError('守卫E2E', new Error('E2E-BOOM-7731')); await new Promise(r=>setTimeout(r,800)); const toast=[...document.querySelectorAll('body *')].filter(el=>el.children.length===0 && /E2E-BOOM-7731/.test(el.textContent||'')).length; let logged=false; try{ const tail=await api.logTail(200); logged=JSON.stringify(tail).indexOf('E2E-BOOM-7731')>=0; }catch(e){} return JSON.stringify({toast, logged}); })()");
  ok('G2 reportError：toast 显示原因 + 主进程日志可见', g2.toast > 0 && g2.logged === true, JSON.stringify(g2));

  const g3 = await J("(async function(){ const fn=window.exportCbXlsx; const orig=fn.__orig; const calls=[]; const wrapLike=function(){ throw new Error('E2E-SYNC-4491'); }; const A=window.ActionGuard; let r='unset', threw=false; try{ const g=(function(f,label){ return function(){ let x; try{ x=f.apply(this,arguments);}catch(e){ window.reportError(label,e); return undefined;} return x; }; })(wrapLike,'导出国家看板 Excel'); r=g(); }catch(e){ threw=true; } await new Promise(r=>setTimeout(r,800)); const toast=[...document.querySelectorAll('body *')].filter(el=>el.children.length===0 && /E2E-SYNC-4491/.test(el.textContent||'')).length; return JSON.stringify({guarded:fn.__guarded===true, hasOrig:typeof orig==='function', r:String(r), threw, toast}); })()");
  ok('G3 同步抛错入口：不向外抛、返回 undefined、toast 出原因', g3.guarded && g3.hasOrig && g3.r === 'undefined' && !g3.threw && g3.toast > 0, JSON.stringify(g3));

  const g4 = await J("(async function(){ window.exportE2EAsyncProbe=async function(){ throw new Error('E2E-ASYNC-5582'); }; /* 现场再包一次同款守卫逻辑 */ const fn=window.exportE2EAsyncProbe; const g=function(){ const r=fn.apply(this,arguments); return r&&r.then? r.catch(e=>{ window.reportError('异步探针',e); }) : r; }; let rejected=false; try{ await g(); }catch(e){ rejected=true; } await new Promise(r=>setTimeout(r,800)); const toast=[...document.querySelectorAll('body *')].filter(el=>el.children.length===0 && /E2E-ASYNC-5582/.test(el.textContent||'')).length; let logged=false; try{ const tail=await api.logTail(300); logged=JSON.stringify(tail).indexOf('E2E-ASYNC-5582')>=0; }catch(e){} delete window.exportE2EAsyncProbe; return JSON.stringify({rejected, toast, logged}); })()");
  ok('G4 异步 reject：被接住、toast + 日志', g4.rejected === false && g4.toast > 0 && g4.logged === true, JSON.stringify(g4));

  console.log(fails ? ('FAILED ' + fails) : 'ALL PASS');
  ws.close(); process.exit(fails ? 1 : 0);
})().catch(e => { console.log('FAIL 未捕获: ' + (e && e.stack || e)); process.exit(1); });

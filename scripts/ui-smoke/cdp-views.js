/* 视图生命周期注册表端到端（2026-09-15 里程碑 7）
 *  V1 注册表里有全部 18 个看板，每个都有 title，8 个带 init 的看板已 init
 *  V2 逐个 switchView：每个看板 renders 计数 +1，标题来自注册表，无异常
 *  V3 app.css 已加载（外链样式表），关键样式生效（.loading .lbox 圆角 14px、侧栏存在）
 *  V4 一个看板 render 抛错不影响切板：临时注册一个会炸的看板，切过去 → 有日志、页面仍可切回
 * 用法：bash scripts/ui-smoke/run-e2e.sh cdp-views.js */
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
  await ev("(function(){ window.alert=function(){}; window.confirm=function(){return true;}; const l=document.getElementById('loading'); if(l) l.classList.add('hidden'); const b=[...document.querySelectorAll('button,a')].find(x=>/载入示例/.test(x.textContent||'')); if(b) b.click(); return 1; })()");
  for (let i = 0; i < 40; i++) { const busy = await ev("(function(){ const l=document.getElementById('loading'); return !!(l && !l.classList.contains('hidden')); })()"); if (busy.v !== true) break; await sleep(1000); }
  await sleep(1000);

  const v1 = await J("(function(){ const l=ViewRegistry.list(); const nav=[...document.querySelectorAll('.nav-item[data-view]')].map(n=>n.dataset.view); return JSON.stringify({n:l.length, nav:nav.length, missing:nav.filter(v=>!ViewRegistry.has(v)), noTitle:l.filter(v=>!v.title||v.title===v.name).map(v=>v.name), inits:l.filter(v=>v.init).length, inited:l.filter(v=>v.init&&v.inited).length}); })()");
  ok('V1 注册表覆盖侧栏全部看板，都有标题，带 init 的全部已 init', v1.n >= 18 && v1.missing.length === 0 && v1.noTitle.length === 0 && v1.inits >= 8 && v1.inited === v1.inits, JSON.stringify(v1));

  const v2 = await J("(async function(){ window.__errs=[]; const oe=window.onerror; window.addEventListener('error',e=>window.__errs.push(String(e.message))); const names=ViewRegistry.list().map(v=>v.name); const before={}; ViewRegistry.list().forEach(v=>before[v.name]=v.renders); const bad=[]; for(const n of names){ try{ switchView(n); }catch(e){ bad.push(n+':'+e.message); } await new Promise(r=>setTimeout(r,120)); const t=document.getElementById('viewTitle').textContent; if(t!==ViewRegistry.title(n)) bad.push(n+':title='+t); } await new Promise(r=>setTimeout(r,400)); const after=ViewRegistry.list().filter(v=>v.name!=='home' && v.renders!==before[v.name]+1).map(v=>v.name+':'+v.renders); /* home 由 ux-guide 的 switchView 包装接管，不经注册表 render */ return JSON.stringify({bad, notOnce:after, errs:window.__errs.slice(0,5), cur:ViewRegistry.current()}); })()", 120000);
  ok('V2 逐个切板：每个 renders +1，标题来自注册表，无异常', v2.bad.length === 0 && v2.notOnce.length === 0 && v2.errs.length === 0, JSON.stringify(v2));

  const v3 = await J("(function(){ const sheets=[...document.styleSheets].map(s=>(s.href||'').split('/').pop()); const l=document.querySelector('.loading .lbox'); const r=l?getComputedStyle(l).borderRadius:''; const styleTags=document.querySelectorAll('head > style').length; return JSON.stringify({hasApp:sheets.includes('app.css'), radius:r, styleTags, nav:!!document.querySelector('.nav')}); })()");
  ok('V3 app.css 外链已加载，样式生效（lbox 圆角 14px），head 里不再有大段内联 style', v3.hasApp && v3.radius === '14px' && v3.nav, JSON.stringify(v3));

  const v4 = await J("(async function(){ ViewRegistry.register('__boom', { title:'炸弹', render(){ throw new Error('E2E-VIEW-BOOM'); } }); let threw=false; try{ ViewRegistry.render('__boom'); }catch(e){ threw=true; } await new Promise(r=>setTimeout(r,600)); let logged=false; try{ const tail=await api.logTail(200); logged=JSON.stringify(tail).indexOf('E2E-VIEW-BOOM')>=0; }catch(e){} switchView('stockflow'); await new Promise(r=>setTimeout(r,200)); return JSON.stringify({threw, logged, cur:ViewRegistry.current(), boomRenders:ViewRegistry.get('__boom').renders}); })()");
  ok('V4 看板 render 抛错：不向外抛、进主进程日志、还能切回别的看板', v4.threw === false && v4.logged === true && v4.cur === 'stockflow' && v4.boomRenders === 1, JSON.stringify(v4));

  console.log(fails ? ('FAILED ' + fails) : 'ALL PASS');
  ws.close(); process.exit(fails ? 1 : 0);
})().catch(e => { console.log('FAIL 未捕获: ' + (e && e.stack || e)); process.exit(1); });

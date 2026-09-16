/* 可观测性端到端（2026-09-15）
 *  D1 渲染进程错误进主进程日志：抛一个未捕获异常 + 一个 console.error → logTail 里能看到，带 view
 *  D2 reportError：toast 出原因 + 写日志；密钥字段打码
 *  D3 AI trace：写一条 trace → aiTraceTail 读回，字段齐
 *  D4 数据源看板「诊断」卡：最近错误 / 最近 AI 问答 两栏有内容
 *  D5 导出诊断包：zip 落盘，含 version.json / logs / ai-trace / data-quality
 *  D6 IPC 计时：故意慢的调用（refresh）后日志里有 ipc slow 或至少 refresh 本身可用
 * 用法：bash scripts/ui-smoke/run-e2e.sh cdp-diag.js */
'use strict';
const fs = require('fs'); const path = require('path');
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
  await ev("(function(){ window.alert=function(){}; const l=document.getElementById('loading'); if(l) l.classList.add('hidden'); const b=[...document.querySelectorAll('button,a')].find(x=>/载入示例/.test(x.textContent||'')); if(b) b.click(); return 1; })()");
  for (let i = 0; i < 40; i++) { const busy = await ev("(function(){ const l=document.getElementById('loading'); return !!(l && !l.classList.contains('hidden')); })()"); if (busy.v !== true) break; await sleep(1000); }
  await sleep(1500);

  /* D1 */
  await ev("setTimeout(function(){ throw new Error('E2E-UNCAUGHT-' + 4242); }, 0); console.error('E2E-CONSOLE-ERR', {a:1}); 1");
  await sleep(1200);
  const d1 = await J("(async function(){ const t=await api.logTail(30); return JSON.stringify({n:t.length, unc:t.find(r=>/E2E-UNCAUGHT-4242/.test(r.msg)&&r.src==='renderer'), cons:t.find(r=>/E2E-CONSOLE-ERR/.test(r.msg)&&r.src==='renderer'), srcs:[...new Set(t.map(r=>r.src))]}); })()");
  ok('D1 未捕获异常与 console.error 都进了主进程日志（带 renderer 来源与 view）', d1.unc && d1.unc.src === 'renderer' && d1.unc.data && 'view' in d1.unc.data && d1.cons && d1.cons.lvl === 'error', JSON.stringify(d1).slice(0, 300));

  /* D2 */
  const d2 = await J("(async function(){ const m=window.reportError('导出测试', new Error('磁盘满了'), {label:'导出'}); await new Promise(r=>setTimeout(r,600)); const t=await api.logTail(10); const rec=t.find(r=>/导出测试.*磁盘满了/.test(r.msg)); const toast=document.getElementById('toast'); await api.log('warn','renderer','key-mask-test',{dsKey:'sk-1234567890',ok:1}); await new Promise(r=>setTimeout(r,400)); const t2=await api.logTail(10); const km=t2.find(r=>/key-mask-test/.test(r.msg)); return JSON.stringify({m, rec:!!rec, toastTxt:toast?toast.textContent:'', masked: km && km.data && km.data.dsKey}); })()");
  ok('D2 reportError：toast 出原因 + 日志有记录；日志里的密钥字段打码', d2.rec && /导出失败：磁盘满了/.test(d2.toastTxt) && d2.masked === '***', JSON.stringify(d2));

  /* D3 */
  const d3 = await J("(async function(){ const T=window.AITrace; const rec=T.begin('E2E 问题 4242',{provider:'test',model:'m'}); T.event(rec,{type:'tool',agent:'a',tool:'report',args:{groupDim:'product'}}); T.event(rec,{type:'toolDone',tool:'report',ms:5,ok:true,result:{rows:[1]}}); T.chatCall(rec,100,{content:'x',usage:{prompt_tokens:10,completion_tokens:5}}); const done=T.end(rec,{answer:'结论 xyz',provenanceBlocked:[]}); const w=await api.aiTraceAppend(done); const tail=await api.aiTraceTail(3); const mine=tail.find(x=>x.id===rec.id); return JSON.stringify({w:w&&w.ok, mine:!!mine, tools:mine&&mine.tools.length, tok:mine&&mine.chat.promptTokens, ok:mine&&mine.ok}); })()");
  ok('D3 AI trace 写盘并能读回（工具/token/ok）', d3.w && d3.mine && d3.tools === 1 && d3.tok === 10 && d3.ok === true, JSON.stringify(d3));

  /* D4 */
  await ev("switchView('source'); 1"); await sleep(1800);
  const d4 = await J("(function(){ const h=document.getElementById('srcDiag'); if(!h) return JSON.stringify({no:1}); const t=h.textContent; return JSON.stringify({has:1, err:/E2E-UNCAUGHT-4242|磁盘满了|E2E-CONSOLE-ERR/.test(t), ai:/E2E 问题 4242/.test(t), btn:!!document.getElementById('srcDiagPack')}); })()");
  ok('D4 诊断卡：最近错误与最近 AI 问答两栏有内容，有导出按钮', d4.has && d4.err && d4.ai && d4.btn, JSON.stringify(d4));

  /* D5 */
  const d5 = await J("(async function(){ const r=await api.diagPack(); return JSON.stringify(r); })()", 60000);
  let names = [];
  try { const Z = require(path.join(__dirname, '..', '..', 'zip-store.js')); names = Z.readZip(fs.readFileSync(d5.path)).map(e => e.name); } catch (e) { names = ['ERR ' + e]; }
  ok('D5 诊断包 zip 落盘且含版本/日志/AI trace/数据质量', d5.ok && fs.existsSync(d5.path) && names.includes('version.json') && names.some(n => /^logs\/sb-.*\.log$/.test(n)) && names.some(n => /^ai-trace\/ai-.*\.jsonl$/.test(n)) && names.includes('data-quality.json') && names.includes('system.json'), JSON.stringify({ d5, names: names.slice(0, 12) }));
  try { if (d5 && d5.path) fs.unlinkSync(d5.path); } catch (e) {}

  /* D6 */
  const d6 = await J("(async function(){ const t0=Date.now(); const m=await api.meta(); return JSON.stringify({ms:Date.now()-t0, ok:!!m}); })()");
  const d6b = await J("(async function(){ const t=await api.logTail(200,['info','warn','error']); return JSON.stringify({start:!!t.find(r=>/app start/.test(r.msg)), n:t.length}); })()");
  ok('D6 主进程启动日志在；IPC 通道可用', d6.ok && d6b.start, JSON.stringify({ d6, d6b }));
  console.log(fails ? ('FAILED ' + fails) : 'ALL PASS');
  ws.close(); process.exit(fails ? 1 : 0);
})().catch(e => { console.log('FAIL 未捕获: ' + (e && e.stack || e)); process.exit(1); });

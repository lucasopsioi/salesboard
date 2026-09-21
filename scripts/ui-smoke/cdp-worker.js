/* 解析子进程端到端（2026-09-15 里程碑 6）——在真实 Electron 里验证：
 *  W1 锚定 demo-data/stockflow（冷缓存）：进度事件里有 worker:true（子进程在解析），结果 records>0
 *  W2 parseStatus：最近一次子进程解析 kind=utility（Electron utilityProcess，不是 child_process 兜底）、parsed=文件数、无错误
 *  W3 再次 refresh（全部命中缓存）：没有 worker 进度，records 与 W1 一致（口径未变）
 *  W4 空闲时 refreshCancel → idle；加载遮罩里有「取消解析」按钮
 * 用法：bash scripts/ui-smoke/run-e2e.sh cdp-worker.js */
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
  await ev("(function(){ window.alert=function(){}; window.__prog=[]; api.onProgress(d=>window.__prog.push(d)); const l=document.getElementById('loading'); if(l) l.classList.add('hidden'); return 1; })()");
  await sleep(500);

  const w1 = await J("(async function(){ window.__prog=[]; const m=await api.setFolderAndRefresh('D:/workspace/Salesboard/demo-data/stockflow'); await new Promise(r=>setTimeout(r,300)); const p=window.__prog; return JSON.stringify({records:m.records, err:m.error||null, files:(m.files||[]).length, worker:p.filter(d=>d.worker).length, done:p.filter(d=>d.phase==='done').length, parsedCount:(p.find(d=>d.phase==='done')||{}).parsedCount}); })()", 180000);
  ok('W1 冷缓存锚定：子进程进度事件 ≥1，records>0，重解数=文件数（2026-09-21 起解析+合并都在子进程，parsedCount 是子进程重解的文件数）', w1.records > 0 && w1.worker >= 1 && w1.done >= 1 && w1.parsedCount === w1.files && !w1.err, JSON.stringify(w1));

  const w2 = await J("(async function(){ const s=await api.parseStatus(); return JSON.stringify({busy:s.busy, kind:s.last&&s.last.kind, mode:s.last&&s.last.mode, parsed:s.last&&s.last.parsed, fallback:s.last&&!!s.last.fallback}); })()");
  ok('W2 子进程是 Electron utilityProcess，mode=refresh，解析数≥1，无兜底', w2.busy === false && w2.kind === 'utility' && w2.parsed >= 1 && !w2.fallback, JSON.stringify(w2));

  const w3 = await J("(async function(){ window.__prog=[]; const m=await api.refresh(); await new Promise(r=>setTimeout(r,300)); const p=window.__prog; return JSON.stringify({records:m.records, worker:p.filter(d=>d.worker).length, parsedCount:(p.find(d=>d.phase==='done')||{}).parsedCount}); })()", 120000);
  ok('W3 热缓存刷新：不重解任何文件（parsedCount=0），合并仍在子进程（有 worker 进度），records 与冷启动一致', w3.worker >= 1 && w3.records === w1.records && w3.parsedCount === 0, JSON.stringify(w3) + ' vs ' + JSON.stringify(w1));

  const w4 = await J("(async function(){ const c=await api.refreshCancel(); return JSON.stringify({idle:c.idle===true, btn:!!document.getElementById('loadingCancel')}); })()");
  ok('W4 空闲 refreshCancel 回 idle；遮罩有取消按钮', w4.idle && w4.btn, JSON.stringify(w4));

  console.log(fails ? ('FAILED ' + fails) : 'ALL PASS');
  ws.close(); process.exit(fails ? 1 : 0);
})().catch(e => { console.log('FAIL 未捕获: ' + (e && e.stack || e)); process.exit(1); });
